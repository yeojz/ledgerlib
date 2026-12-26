import type { NumberFormat } from "../amount/number-format.js";
import { brand, refuseOtherCopy } from "../one-copy.js";
import { defineService } from "../plugin/keys.js";
import { onePartOf, PartLocator } from "./journal-parts.js";
import type { JournalParts, PartLocation, PartSpan, Reading } from "./journal-parts.js";
import { NONE, textOfRow, childOfKind } from "./table-columns.js";
import type { TableColumns } from "./table-columns.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import {
  CommentBlockView,
  CommentView,
  DirectiveView,
  InvalidEntryView,
  PeriodicTransactionView,
  TransactionView,
} from "./views.js";
import type { EntryView } from "./views.js";

const none: readonly never[] = Object.freeze([]);

/**
 * Whether the line at `start` opens with `word` followed by a blank, a line ending or the end of the
 * source; a carriage return counts as a line ending wherever it is, so a lone one is caught too. The
 * one test of a ledgerlib line, which the reader, the tables and the write path share.
 */
export function opensWithWord(source: string, start: number, word: string): boolean {
  const from = start === 0 && source.startsWith("\uFEFF") ? 1 : start;
  if (!source.startsWith(word, from)) {
    return false;
  }
  const next = source.charAt(from + word.length);
  return next === "" || next === " " || next === "\t" || next === "\r" || next === "\n";
}

let readColumns: (tables: JournalTables) => TableColumns;
let readParts: (tables: JournalTables) => JournalParts;

/**
 * A parsed journal as rows and columns: its source, held once, and its tree,
 * transaction, posting, amount, directive and name tables. Plugins read it through views:
 * every entry and every transaction in file order, and the directives and comment blocks by
 * keyword and argument. The core owns the tables and plugins
 * never write them; a plugin adds data of its own as columns, with `defineColumn`.
 */
export class JournalTables {
  readonly source: string;
  readonly #columns: TableColumns;
  readonly #parts: JournalParts;
  readonly #locator: PartLocator;
  #transactions: readonly TransactionView[] | undefined;
  #entries: readonly EntryView[] | undefined;
  // Row numbers grouped by keyword and by argument, in file order, built in one pass on the
  // first request; views are built per keyword or argument when it is first asked for.
  #directiveRows: ReadonlyMap<string, readonly number[]> | undefined;
  #commentBlockRows: ReadonlyMap<string, readonly number[]> | undefined;
  readonly #directives = new Map<string, readonly DirectiveView[]>();
  readonly #commentBlocks = new Map<string, readonly CommentBlockView[]>();
  readonly #commentLines = new Map<string, readonly CommentView[]>();

  static {
    readColumns = (tables: JournalTables): TableColumns => tables.#columns;
    readParts = (tables: JournalTables): JournalParts => tables.#parts;
    // Every tables object carries this copy's brand, so another copy handed one can say so.
    brand(JournalTables.prototype);
  }

  /** `parts` defaults to one reading of the whole source with no address, as `parse(text)` reads it. */
  constructor(columns: TableColumns, parts: JournalParts = onePartOf(columns.source)) {
    this.source = columns.source;
    this.#columns = columns;
    this.#parts = parts;
    this.#locator = new PartLocator(columns.source, parts);
  }

  /**
   * The journal's number format: from its `--decimal-comma` line or its
   * `#ledgerlib config decimal-mark full-stop` line, or the default it was parsed with.
   */
  get numberFormat(): NumberFormat {
    return this.#columns.numberFormat;
  }

  /** Every reading of a part in the journal, the top part's first, in the order they were read; frozen. */
  get readings(): readonly Reading[] {
    return this.#parts.readings;
  }

  /** The parts table: every part span in source order; frozen. */
  get partSpans(): readonly PartSpan[] {
    return this.#parts.spans;
  }

  /**
   * Where an offset of `source` sits in its part: the part's address, the line and column there,
   * the include chain that reached it, its reading and its offset in the part. Throws a
   * `RangeError` for an offset outside the source.
   */
  locate(offset: number): PartLocation {
    return this.#locator.locate(offset);
  }

  /**
   * The offset of `source` where an offset of a reading's part sits, the inverse of `locate`:
   * the end of an include line answers the start of its part's span after the parts it read, and
   * a part's end its last span's end. Throws a `RangeError` outside the journal's parts.
   *
   * It and `locate` do not round-trip at a part's end when another span follows directly, since
   * that offset belongs to the next span, nor for an empty part, which has no span. A diagnostic
   * at an include line takes the start of `IncludeLine.span`, which ends before the line ending;
   * a replace takes `locate(row.start)` and clamps the row's end to its span's end; an append
   * works in offsets of its part.
   */
  splicedOffsetOf(reading: number, partOffset: number): number {
    return this.#locator.splicedOffsetOf(reading, partOffset);
  }

  /** Every transaction in file order, the same frozen array on every read. */
  get transactions(): readonly TransactionView[] {
    if (this.#transactions === undefined) {
      const columns = this.#columns;
      const views = Array.from(
        { length: columns.transactions.count },
        (_, row) => new TransactionView(this, columns, row),
      );
      this.#transactions = Object.freeze(views);
    }
    return this.#transactions;
  }

  /**
   * Every top-level entry in file order as a view, invalid entries included, the same frozen
   * array on every read. Its transactions are the views of `transactions`. A plugin that walks
   * it for an order the other lists do not keep skips invalid entries itself.
   */
  get entries(): readonly EntryView[] {
    if (this.#entries === undefined) {
      this.#entries = Object.freeze(entryViews(this, this.#columns, this.transactions));
    }
    return this.#entries;
  }

  /** The directives with this keyword in file order, the same frozen array for every call with one keyword. */
  directives(keyword: string): readonly DirectiveView[] {
    const cached = this.#directives.get(keyword);
    if (cached !== undefined) {
      return cached;
    }
    const columns = this.#columns;
    if (this.#directiveRows === undefined) {
      const lists = new Map<string, number[]>();
      for (let row = 0; row < columns.directives.count; row += 1) {
        appendTo(lists, columns.names[columns.directives.keyword[row] ?? 0] ?? "", row);
      }
      this.#directiveRows = lists;
    }
    const rows = this.#directiveRows.get(keyword);
    if (rows === undefined) {
      return none;
    }
    const views = Object.freeze(rows.map((row) => new DirectiveView(this, columns, row)));
    this.#directives.set(keyword, views);
    return views;
  }

  /** Blocks opened by `comment` or `test` with this argument, the same frozen array for every call with one argument. */
  commentBlocks(argument: string): readonly CommentBlockView[] {
    const cached = this.#commentBlocks.get(argument);
    if (cached !== undefined) {
      return cached;
    }
    const columns = this.#columns;
    if (this.#commentBlockRows === undefined) {
      const lists = new Map<string, number[]>();
      for (let block = 0; block < columns.commentBlocks.count; block += 1) {
        const row = columns.commentBlocks.row[block] ?? 0;
        appendTo(lists, argumentOfBlock(columns, row), row);
      }
      this.#commentBlockRows = lists;
    }
    const rows = this.#commentBlockRows.get(argument);
    if (rows === undefined) {
      return none;
    }
    const views = Object.freeze(rows.map((row) => new CommentBlockView(this, columns, row)));
    this.#commentBlocks.set(argument, views);
    return views;
  }

  /**
   * The top-level comment lines whose first word is `word`, ended by a blank or the end of the
   * line, in file order across every part, the same frozen array for every call with one word.
   * A byte order mark before the first line is not part of its first word.
   */
  commentLines(word: string): readonly CommentView[] {
    const cached = this.#commentLines.get(word);
    if (cached !== undefined) {
      return cached;
    }
    // Read from the journal row's children in the tree, so no other entry's view is made.
    const { tree } = this.#columns;
    const views: CommentView[] = [];
    const end = tree.next[0] ?? 0;
    for (let row = 1; row < end; row = tree.next[row] ?? end) {
      if (
        tree.kind[row] === BRANCH_KIND.comment &&
        opensWithWord(this.source, tree.start[row] ?? 0, word)
      ) {
        views.push(new CommentView(this, this.#columns, row));
      }
    }
    Object.freeze(views);
    this.#commentLines.set(word, views);
    return views;
  }
}

/**
 * One view per child branch row of the journal row, in file order. A transaction or directive
 * is a view of its table's row; the n-th of its kind among the entries is row n, because both
 * tables are filled in tree order. A comment, comment block or invalid entry has no table of
 * its own, so its view is of its tree row. Transactions reuse the views of `transactions`;
 * directives are made by row, so no keyword's list is built for them.
 */
function entryViews(
  tables: JournalTables,
  columns: TableColumns,
  transactions: readonly TransactionView[],
): EntryView[] {
  const { tree } = columns;
  const views: EntryView[] = [];
  // The journal is tree row 0; its children are its entries and the tokens between them.
  const end = tree.next[0] ?? 0;
  let transaction = 0;
  let directive = 0;
  let periodic = 0;
  for (let row = 1; row < end; row = tree.next[row] ?? end) {
    switch (tree.kind[row]) {
      case BRANCH_KIND["periodic-transaction"]:
        views.push(new PeriodicTransactionView(tables, columns, periodic));
        periodic += 1;
        break;
      case BRANCH_KIND.transaction:
        views.push(transactionAt(transactions, transaction));
        transaction += 1;
        break;
      case BRANCH_KIND.directive:
        views.push(new DirectiveView(tables, columns, directive));
        directive += 1;
        break;
      case BRANCH_KIND.comment:
        views.push(new CommentView(tables, columns, row));
        break;
      case BRANCH_KIND["comment-block"]:
        views.push(new CommentBlockView(tables, columns, row));
        break;
      case BRANCH_KIND.invalid:
        views.push(new InvalidEntryView(tables, columns, row));
        break;
      default:
        break;
    }
  }
  return views;
}

/**
 * The n-th transaction view, for the n-th transaction branch row among the journal's children.
 * `decodeTableColumns` in table-columns.ts fills transactions row n from that branch row, by
 * the same walk over the journal row's children, so a missing view means the tables disagree.
 */
function transactionAt(transactions: readonly TransactionView[], n: number): TransactionView {
  const view = transactions[n];
  if (view === undefined) {
    throw new RangeError(
      `Transaction branch row ${String(n)} has no transactions row; the tables hold ${String(transactions.length)}`,
    );
  }
  return view;
}

function argumentOfBlock(columns: TableColumns, row: number): string {
  const argument = childOfKind(columns.tree, row, TOKEN_KIND.argument);
  const newline = childOfKind(columns.tree, row, TOKEN_KIND.newline);
  // Only an argument on the opening line counts.
  return argument === NONE || (newline !== NONE && newline < argument)
    ? ""
    : textOfRow(columns, argument);
}

function appendTo<V>(lists: Map<string, V[]>, key: string, value: V): void {
  const list = lists.get(key);
  if (list === undefined) {
    lists.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** The columns of a journal's tables, for the core and for built-in plugins' hot passes. */
export function columnsOf(tables: JournalTables): TableColumns {
  if (!(tables instanceof JournalTables)) {
    refuseOtherCopy(tables, "the tables");
  }
  return readColumns(tables);
}

/** Provided by the host for every journal of a run, before the frontmatter is read. */
export const journalTablesKey = defineService<JournalTables>("core/journal-tables");

const periodicViews = new WeakMap<JournalTables, readonly PeriodicTransactionView[]>();

/**
 * The periodic transactions of a journal's tables in file order, the same frozen
 * array on every call. They are not among its transactions or directives.
 */
export function periodicTransactionsOf(tables: JournalTables): readonly PeriodicTransactionView[] {
  let views = periodicViews.get(tables);
  if (views === undefined) {
    const columns = columnsOf(tables);
    views = Object.freeze(
      Array.from(
        { length: columns.periodics.count },
        (_, row) => new PeriodicTransactionView(tables, columns, row),
      ),
    );
    periodicViews.set(tables, views);
  }
  return views;
}

/** The parts a journal's tables were read from, and whether its include lines were followed; for the core's own readers. */
export function partsOf(tables: JournalTables): JournalParts {
  return readParts(tables);
}

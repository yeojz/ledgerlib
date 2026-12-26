import type { Amount } from "../amount/amount.js";
import { numberMarksOf, type CommodityStyle } from "../amount/commodity-style.js";
import type { CalendarDate } from "../parser/date.js";
import type { ClockTime } from "../parser/clock-time.js";
import type { Metadata } from "../parser/comment.js";
import type { TransactionStatus } from "./table-columns.js";
import type { BlockOpener } from "./row-lexer.js";
import type { Span } from "../diagnostics/span.js";
import { commentFields } from "../parser/comment.js";
import type { CommentFields } from "../parser/comment.js";
import type { JournalTables } from "./journal-tables.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import { brand } from "../one-copy.js";
import {
  AMOUNT_STYLE,
  NONE,
  POSTING_FLAG,
  STATUSES,
  childOfKind,
  textOfRow,
  unpackDate,
} from "./table-columns.js";
import type { TableColumns } from "./table-columns.js";
import { amountOfRow, priceFieldsOfRow } from "./price-rows.js";

/*
 * Views: one small object per row, with the field names of today's objects, whose
 * getters read the columns on every access. A view holds no copy, so it is cheap to make, and
 * every getter that returns a view returns a new one. A view is therefore never a key: a map
 * keyed by an entry keys by row. Each view carries its tables and row, so it says which
 * journal it belongs to; a bare row number does not, so a plugin service value never holds one.
 */

const textOf = (columns: TableColumns, row: number): string => textOfRow(columns, row);

function childText(columns: TableColumns, row: number, kind: number): string | undefined {
  const child = childOfKind(columns.tree, row, kind);
  return child === NONE ? undefined : textOf(columns, child);
}

/** The direct children of tree row `row` that are comment branch rows, as views. */
function commentsOf(tables: JournalTables, columns: TableColumns, row: number): CommentView[] {
  const { tree } = columns;
  const comments: CommentView[] = [];
  const end = tree.next[row] ?? row;
  for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
    if (tree.kind[child] === BRANCH_KIND.comment) {
      comments.push(new CommentView(tables, columns, child));
    }
  }
  return comments;
}

function metadataOf(comments: readonly CommentView[]): Metadata[] {
  const metadata: Metadata[] = [];
  for (const comment of comments) {
    const found = comment.metadata;
    if (found !== undefined) {
      metadata.push(found);
    }
  }
  return metadata;
}

/** What every view has: its tables, the table it is a row of, the row, and its source span. */
export abstract class RowView {
  static {
    // Every view carries this copy's brand, so another copy handed one can say so.
    brand(RowView.prototype);
  }

  abstract readonly kind: string;
  abstract readonly table: string;

  readonly tables: JournalTables;
  readonly row: number;
  protected readonly columns: TableColumns;

  constructor(tables: JournalTables, columns: TableColumns, row: number) {
    this.tables = tables;
    this.columns = columns;
    this.row = row;
  }

  /** The tree row this view's row was decoded from. */
  protected abstract get treeRow(): number;

  get start(): number {
    return this.columns.tree.start[this.treeRow] ?? 0;
  }

  get end(): number {
    return this.columns.tree.end[this.treeRow] ?? 0;
  }

  get text(): string {
    return textOf(this.columns, this.treeRow);
  }
}

/** Whether a value is a view of this copy of the core, of any kind. */
export function isView(value: unknown): value is RowView {
  return value instanceof RowView;
}

/** A view whose row is a row of the tree, for things that have no table of their own. */
export abstract class TreeRowView extends RowView {
  readonly table = "tree";

  protected get treeRow(): number {
    return this.row;
  }
}

export class AmountView extends RowView {
  readonly kind = "amount";
  readonly table = "amount";

  protected get treeRow(): number {
    return this.columns.amounts.row[this.row] ?? 0;
  }

  get value(): Amount {
    return amountOfRow(this.columns, this.row);
  }

  get style(): CommodityStyle {
    const { amounts, names } = this.columns;
    const bits = amounts.style[this.row] ?? 0;
    return {
      commodity: names[amounts.commodity[this.row] ?? 0] ?? "",
      placement: (bits & AMOUNT_STYLE.prefix) === 0 ? "suffix" : "prefix",
      spaced: (bits & AMOUNT_STYLE.spaced) !== 0,
      ...numberMarksOf(
        (bits & AMOUNT_STYLE.decimalComma) === 0 ? "." : ",",
        (bits & AMOUNT_STYLE.grouped) !== 0,
      ),
      precision: amounts.scale[this.row] ?? 0,
    };
  }
}

export class CommentView extends TreeRowView {
  readonly kind = "comment";

  get #fields(): CommentFields {
    // A comment branch row's first child is its comment token.
    const token = this.row + 1;
    return commentFields(textOf(this.columns, token), this.columns.tree.start[token] ?? 0);
  }

  get marker(): string {
    return this.#fields.marker;
  }

  get body(): string {
    return this.#fields.body;
  }

  get metadata(): Metadata | undefined {
    return this.#fields.metadata;
  }
}

export type LotPriceView = { readonly amount: AmountView; readonly fixated: boolean };

export type LotAnnotationView = {
  readonly price?: LotPriceView;
  readonly date?: CalendarDate;
  readonly note?: string;
};

export type PostingCostView = {
  readonly kind: "unit" | "total";
  readonly amount: AmountView;
  readonly fixated: boolean;
};

/*
 * A posting of either table, the postings table's or the periodic postings table's, reads its
 * fields by these functions, so the two views share them without a base class of their own.
 */

function amountViewOf(
  tables: JournalTables,
  columns: TableColumns,
  row: number,
): AmountView | undefined {
  return row === NONE ? undefined : new AmountView(tables, columns, row);
}

function lotOf(
  tables: JournalTables,
  columns: TableColumns,
  postings: TableColumns["postings"],
  row: number,
): LotAnnotationView | undefined {
  const price = amountViewOf(tables, columns, postings.lotPrice[row] ?? NONE);
  const date = postings.lotDate[row] ?? 0;
  const note = postings.lotNote[row] ?? NONE;
  if (price === undefined && date === 0 && note === NONE) {
    return undefined;
  }
  const fixated = ((postings.flags[row] ?? 0) & POSTING_FLAG.lotFixated) !== 0;
  return {
    ...(price === undefined ? {} : { price: { amount: price, fixated } }),
    ...(date === 0 ? {} : { date: unpackDate(date) }),
    ...(note === NONE ? {} : { note: textOf(columns, note).slice(1, -1) }),
  };
}

function costOf(
  tables: JournalTables,
  columns: TableColumns,
  postings: TableColumns["postings"],
  row: number,
): PostingCostView | undefined {
  const amount = amountViewOf(tables, columns, postings.cost[row] ?? NONE);
  if (amount === undefined) {
    return undefined;
  }
  const flags = postings.flags[row] ?? 0;
  return {
    kind: (flags & POSTING_FLAG.costTotal) === 0 ? "unit" : "total",
    amount,
    fixated: (flags & POSTING_FLAG.costFixated) !== 0,
  };
}

export class PostingView extends RowView {
  readonly kind = "posting";
  readonly table = "posting";

  protected get treeRow(): number {
    return this.columns.postings.row[this.row] ?? 0;
  }

  get account(): string {
    return this.columns.names[this.columns.postings.account[this.row] ?? 0] ?? "";
  }

  get amount(): AmountView | undefined {
    return amountViewOf(this.tables, this.columns, this.columns.postings.amount[this.row] ?? NONE);
  }

  get lot(): LotAnnotationView | undefined {
    return lotOf(this.tables, this.columns, this.columns.postings, this.row);
  }

  get cost(): PostingCostView | undefined {
    return costOf(this.tables, this.columns, this.columns.postings, this.row);
  }

  get comments(): CommentView[] {
    return commentsOf(this.tables, this.columns, this.treeRow);
  }

  get metadata(): Metadata[] {
    return metadataOf(this.comments);
  }
}

/** A posting of a periodic transaction, a row of the periodic postings table, which takes no plugin columns. */
export class PeriodicPostingView extends RowView {
  readonly kind = "periodic-posting";
  readonly table = "periodic-posting";

  protected get treeRow(): number {
    return this.columns.periodicPostings.row[this.row] ?? 0;
  }

  get account(): string {
    return this.columns.names[this.columns.periodicPostings.account[this.row] ?? 0] ?? "";
  }

  get amount(): AmountView | undefined {
    return amountViewOf(
      this.tables,
      this.columns,
      this.columns.periodicPostings.amount[this.row] ?? NONE,
    );
  }

  get lot(): LotAnnotationView | undefined {
    return lotOf(this.tables, this.columns, this.columns.periodicPostings, this.row);
  }

  get cost(): PostingCostView | undefined {
    return costOf(this.tables, this.columns, this.columns.periodicPostings, this.row);
  }

  get comments(): CommentView[] {
    return commentsOf(this.tables, this.columns, this.treeRow);
  }

  get metadata(): Metadata[] {
    return metadataOf(this.comments);
  }
}

export class TransactionView extends RowView {
  readonly kind = "transaction";
  readonly table = "transaction";

  protected get treeRow(): number {
    return this.columns.transactions.row[this.row] ?? 0;
  }

  get date(): CalendarDate {
    return unpackDate(this.columns.transactions.date[this.row] ?? 0);
  }

  get status(): TransactionStatus {
    return STATUSES[this.columns.transactions.status[this.row] ?? 0] ?? "uncleared";
  }

  get code(): string | undefined {
    return childText(this.columns, this.treeRow, TOKEN_KIND.code)?.slice(1, -1);
  }

  get payee(): string {
    return childText(this.columns, this.treeRow, TOKEN_KIND.payee) ?? "";
  }

  get postings(): PostingView[] {
    const { postings } = this.columns.transactions;
    const from = postings[this.row] ?? 0;
    const to = postings[this.row + 1] ?? from;
    const views: PostingView[] = [];
    for (let row = from; row < to; row += 1) {
      views.push(new PostingView(this.tables, this.columns, row));
    }
    return views;
  }

  get comments(): CommentView[] {
    return commentsOf(this.tables, this.columns, this.treeRow);
  }

  get metadata(): Metadata[] {
    return metadataOf(this.comments);
  }
}

/** A periodic transaction: its period, as written, and its postings. It is not a transaction. */
export class PeriodicTransactionView extends RowView {
  readonly kind = "periodic-transaction";
  readonly table = "periodic-transaction";

  protected get treeRow(): number {
    return this.columns.periodics.row[this.row] ?? 0;
  }

  /** The period expression as written after the `~`, without the blanks around it; empty when none is. */
  get period(): string {
    return childText(this.columns, this.treeRow, TOKEN_KIND.period) ?? "";
  }

  get postings(): PeriodicPostingView[] {
    const { postings } = this.columns.periodics;
    const from = postings[this.row] ?? 0;
    const to = postings[this.row + 1] ?? from;
    const views: PeriodicPostingView[] = [];
    for (let row = from; row < to; row += 1) {
      views.push(new PeriodicPostingView(this.tables, this.columns, row));
    }
    return views;
  }

  get comments(): CommentView[] {
    return commentsOf(this.tables, this.columns, this.treeRow);
  }

  get metadata(): Metadata[] {
    return metadataOf(this.comments);
  }
}

export class DirectiveLineView extends TreeRowView {
  readonly kind = "directive-line";

  get keyword(): string {
    return childText(this.columns, this.row, TOKEN_KIND.keyword) ?? "";
  }

  get argument(): string {
    return childText(this.columns, this.row, TOKEN_KIND.argument) ?? "";
  }
}

export type PriceFieldsView = {
  readonly date: CalendarDate;
  readonly time?: ClockTime;
  readonly commodity: string;
  readonly price: AmountView;
};

export class DirectiveView extends RowView {
  readonly kind = "directive";
  readonly table = "directive";

  protected get treeRow(): number {
    return this.columns.directives.row[this.row] ?? 0;
  }

  get keyword(): string {
    return this.columns.names[this.columns.directives.keyword[this.row] ?? 0] ?? "";
  }

  /** The text after the keyword on the header line; for a price, from the date to the price. */
  get argument(): string {
    const { tree } = this.columns;
    const row = this.treeRow;
    const price = this.columns.directives.price[this.row] ?? NONE;
    if (price !== NONE) {
      const date = childOfKind(tree, row, TOKEN_KIND.date);
      const priceRow = this.columns.amounts.row[price] ?? 0;
      return this.columns.source.slice(tree.start[date], tree.end[priceRow]);
    }
    const end = tree.next[row] ?? row;
    for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
      const kind = tree.kind[child];
      if (kind === TOKEN_KIND.newline) {
        break;
      }
      if (kind === TOKEN_KIND.argument) {
        return textOf(this.columns, child);
      }
    }
    return "";
  }

  get comments(): CommentView[] {
    return commentsOf(this.tables, this.columns, this.treeRow);
  }

  /** The indented `keyword argument` lines under the directive. */
  get body(): DirectiveLineView[] {
    const { tree } = this.columns;
    const row = this.treeRow;
    const lines: DirectiveLineView[] = [];
    const end = tree.next[row] ?? row;
    for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
      if (tree.kind[child] === BRANCH_KIND["directive-line"]) {
        lines.push(new DirectiveLineView(this.tables, this.columns, child));
      }
    }
    return lines;
  }

  /** Set on every `P` directive. */
  get price(): PriceFieldsView | undefined {
    const fields = priceFieldsOfRow(this.columns, this.row);
    if (fields === undefined) {
      return undefined;
    }
    const { priceAmountRow, ...rest } = fields;
    return { ...rest, price: new AmountView(this.tables, this.columns, priceAmountRow) };
  }
}

export class CommentBlockView extends TreeRowView {
  readonly kind = "comment-block";

  /** The rows of the block's body tokens, between its opening and closing lines. */
  get #bodyRows(): { readonly first: number; readonly end: number; readonly openingEnd: number } {
    const { tree } = this.columns;
    const end = tree.next[this.row] ?? this.row;
    let first = this.row + 1;
    while (first < end && tree.kind[first] !== TOKEN_KIND.newline) {
      first += 1;
    }
    // Without a newline the opening line runs to the end of the file and the body is empty.
    const openingEnd = tree.end[Math.min(first, end - 1)] ?? 0;
    first = Math.min(first + 1, end);
    let last = first;
    while (last < end && tree.kind[last] !== TOKEN_KIND["block-close"]) {
      last += 1;
    }
    return { first, end: last, openingEnd };
  }

  get keyword(): BlockOpener {
    // The first child is the token that opened the block.
    return textOf(this.columns, this.row + 1) as BlockOpener;
  }

  get argument(): string {
    const { tree } = this.columns;
    const end = tree.next[this.row] ?? this.row;
    for (let child = this.row + 1; child < end; child += 1) {
      const kind = tree.kind[child];
      if (kind === TOKEN_KIND.newline) {
        break;
      }
      if (kind === TOKEN_KIND.argument) {
        return textOf(this.columns, child);
      }
    }
    return "";
  }

  get bodySpan(): Span {
    const { first, end, openingEnd } = this.#bodyRows;
    if (first === end) {
      return { start: openingEnd, end: openingEnd };
    }
    const { tree } = this.columns;
    return { start: tree.start[first] ?? 0, end: tree.end[end - 1] ?? 0 };
  }

  get body(): string {
    const span = this.bodySpan;
    return this.columns.source.slice(span.start, span.end);
  }
}

/** An invalid entry: the lines from one entry boundary to the next that the core could not read. */
export class InvalidEntryView extends TreeRowView {
  readonly kind = "invalid";
}

/** Any top-level entry of a journal, as its view. */
export type EntryView =
  | TransactionView
  | PeriodicTransactionView
  | DirectiveView
  | CommentView
  | CommentBlockView
  | InvalidEntryView;

import { parseCalendarDate, type CalendarDate } from "../parser/date.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import type { DecimalMark } from "../amount/commodity-style.js";
import type { NumberFormat } from "../amount/number-format.js";
import { decimalMarkAt, groupMarkOf, type MarkSwitch } from "./row-lexer.js";
import type { TreeTable } from "./tree-table.js";

/** A transaction's status: no mark, `!` or `*`. */
export type TransactionStatus = "uncleared" | "pending" | "cleared";

/** A column of row references holds this where there is no row. */
export const NONE = -1;

/** Bits of the postings table's `flags` column. */
export const POSTING_FLAG = { lotFixated: 1, costTotal: 2, costFixated: 4 } as const;

/** Bits of the amounts table's `style` column. */
export const AMOUNT_STYLE = { prefix: 1, spaced: 2, grouped: 4, decimalComma: 8 } as const;

/** Codes of the transactions table's `status` column, by code. */
export const STATUSES: readonly TransactionStatus[] = ["uncleared", "pending", "cleared"];

// A double holds every integer of up to 15 digits exactly; longer quantities also go to a bigint.
const MAX_EXACT_DIGITS = 15;

/**
 * A journal's tables as typed-array columns, one row per transaction, posting,
 * amount, directive and comment block, each holding the tree row it was decoded from. Names
 * of accounts, commodities and directive keywords are held once, in `names`, and columns
 * refer to them by index. This layout is the core's: built-in plugins may read it where a
 * pass is hot, and extensions read views.
 */
export type TableColumns = {
  readonly source: string;
  readonly tree: TreeTable;
  readonly names: readonly string[];
  readonly transactions: {
    readonly count: number;
    readonly row: Uint32Array;
    /** `year * 10000 + month * 100 + day`. */
    readonly date: Int32Array;
    /** An index into `STATUSES`. */
    readonly status: Uint8Array;
    /** The postings of transaction `t` are rows `postings[t]` to `postings[t + 1]`, exclusive. */
    readonly postings: Uint32Array;
  };
  readonly postings: {
    readonly count: number;
    readonly row: Uint32Array;
    readonly transaction: Uint32Array;
    /** The account, as an index into `names`. */
    readonly account: Uint32Array;
    /** Amount rows, or `NONE`. */
    readonly amount: Int32Array;
    readonly lotPrice: Int32Array;
    readonly cost: Int32Array;
    /** Bits of `POSTING_FLAG`. */
    readonly flags: Uint8Array;
    /** Packed like a transaction's date, or 0 when the lot has no date. */
    readonly lotDate: Int32Array;
    /** The tree row of the `(note)` token, or `NONE`. */
    readonly lotNote: Int32Array;
  };
  readonly amounts: {
    readonly count: number;
    readonly row: Uint32Array;
    /** The signed quantity, exact unless the row is in `exactQuantities`. */
    readonly quantity: Float64Array;
    readonly scale: Uint32Array;
    /** The commodity, as an index into `names`; the empty name when none is written. */
    readonly commodity: Uint32Array;
    /** Bits of `AMOUNT_STYLE`. */
    readonly style: Uint8Array;
  };
  /** The exact quantity of every amount row of more than 15 digits, by amount row. */
  readonly exactQuantities: ReadonlyMap<number, bigint>;
  readonly directives: {
    readonly count: number;
    readonly row: Uint32Array;
    /** The keyword, as an index into `names`. */
    readonly keyword: Uint32Array;
    /** The amount row of a `P` directive's price, or `NONE`. */
    readonly price: Int32Array;
  };
  readonly commentBlocks: {
    readonly count: number;
    readonly row: Uint32Array;
  };
  /** One row per periodic transaction, whose postings are rows of `periodicPostings`. */
  readonly periodics: {
    readonly count: number;
    readonly row: Uint32Array;
    /** The postings of periodic transaction `p` are rows `postings[p]` to `postings[p + 1]` of `periodicPostings`, exclusive. */
    readonly postings: Uint32Array;
  };
  /** The postings of periodic transactions, with the postings table's columns; `transaction` holds the periodic row. */
  readonly periodicPostings: TableColumns["postings"];
  /** The journal's number format, from its first declaration or the default it was parsed with. */
  readonly numberFormat: NumberFormat;
};

/** The decimal mark a source starts with, and the lines of it that change it. */
export type DecimalMarks = {
  readonly decimalMark: DecimalMark;
  readonly markSwitches: readonly MarkSwitch[];
};

export const packDate = (date: CalendarDate): number =>
  date.year * 10000 + date.month * 100 + date.day;

export const unpackDate = (packed: number): CalendarDate => ({
  year: Math.floor(packed / 10000),
  month: Math.floor(packed / 100) % 100,
  day: packed % 100,
});

/** The text of tree row `row`. */
export const textOfRow = (columns: TableColumns, row: number): string =>
  columns.source.slice(columns.tree.start[row], columns.tree.end[row]);

/** The first direct child of tree row `row` with this kind, or `NONE`. */
export function childOfKind(tree: TreeTable, row: number, kind: number): number {
  const end = tree.next[row] ?? row;
  for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
    if (tree.kind[child] === kind) {
      return child;
    }
  }
  return NONE;
}

/** The number of direct children of tree row `row` with this kind. */
function childCountOfKind(tree: TreeTable, row: number, kind: number): number {
  let count = 0;
  const end = tree.next[row] ?? row;
  for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
    count += tree.kind[child] === kind ? 1 : 0;
  }
  return count;
}

/** Empty posting columns for `count` rows, every row reference `NONE`. */
function postingColumns(count: number): TableColumns["postings"] {
  return {
    count,
    row: new Uint32Array(count),
    transaction: new Uint32Array(count),
    account: new Uint32Array(count),
    amount: new Int32Array(count).fill(NONE),
    lotPrice: new Int32Array(count).fill(NONE),
    cost: new Int32Array(count).fill(NONE),
    flags: new Uint8Array(count),
    lotDate: new Int32Array(count),
    lotNote: new Int32Array(count).fill(NONE),
  };
}

type Decoder = {
  readonly source: string;
  readonly tree: TreeTable;
  readonly marks: DecimalMarks;
  readonly names: string[];
  readonly ids: Map<string, number>;
  readonly exactQuantities: Map<number, bigint>;
  readonly amounts: TableColumns["amounts"] & { count: number };
};

function intern(decoder: Decoder, name: string): number {
  const known = decoder.ids.get(name);
  if (known !== undefined) {
    return known;
  }
  const id = decoder.names.length;
  decoder.names.push(name);
  decoder.ids.set(name, id);
  return id;
}

const textOf = (decoder: Decoder, row: number): string =>
  decoder.source.slice(decoder.tree.start[row], decoder.tree.end[row]);

const DIGIT_0 = 48;
const COMMA = 44;
const DOT = 46;

/** A journal's number format: its first declaration's, or the default it was parsed with. */
function numberFormatOf({ decimalMark, markSwitches }: DecimalMarks): NumberFormat {
  const [first] = markSwitches;
  const mark = first?.mark ?? decimalMark;
  return {
    decimalMark: mark,
    groupMark: groupMarkOf(mark),
    declaredBy: first?.declaredBy ?? "default",
  };
}

/** Decodes the number token at tree row `row` into amount row `amount`; returns its style bits. */
function decodeNumber(decoder: Decoder, row: number, amount: number, negative: boolean): number {
  const { source, amounts, marks } = decoder;
  const from = decoder.tree.start[row] ?? 0;
  const to = decoder.tree.end[row] ?? 0;
  const decimalComma = decimalMarkAt(marks.decimalMark, marks.markSwitches, from) === ",";
  const groupCode = decimalComma ? DOT : COMMA;
  const decimalCode = decimalComma ? COMMA : DOT;
  let quantity = 0;
  let digits = 0;
  let scale = 0;
  let afterDecimalMark = false;
  let style = decimalComma ? AMOUNT_STYLE.decimalComma : 0;
  for (let position = from; position < to; position += 1) {
    const code = source.charCodeAt(position);
    if (code === groupCode) {
      style |= AMOUNT_STYLE.grouped;
    } else if (code === decimalCode) {
      afterDecimalMark = true;
    } else {
      quantity = quantity * 10 + (code - DIGIT_0);
      digits += 1;
      scale += afterDecimalMark ? 1 : 0;
    }
  }
  if (digits > MAX_EXACT_DIGITS) {
    const exact = BigInt(source.slice(from, to).replace(/[.,]/g, ""));
    decoder.exactQuantities.set(amount, negative ? -exact : exact);
  }
  amounts.quantity[amount] = negative ? -quantity : quantity;
  amounts.scale[amount] = scale;
  return style;
}

/** Decodes the amount branch row `row` of the tree into the next amount row and returns that row. */
function decodeAmount(decoder: Decoder, row: number): number {
  const { tree, amounts } = decoder;
  const amount = amounts.count;
  amounts.count += 1;
  const end = tree.next[row] ?? row;
  let negative = false;
  let commodity = "";
  let style = 0;
  let seenNumber = false;
  // A sign always comes before the number, whether the commodity is written before or after.
  for (let child = row + 1; child < end; child += 1) {
    const kind = tree.kind[child];
    if (kind === TOKEN_KIND.sign) {
      negative = true;
    } else if (kind === TOKEN_KIND.whitespace) {
      style |= AMOUNT_STYLE.spaced;
    } else if (kind === TOKEN_KIND.commodity) {
      commodity = textOf(decoder, child);
      style |= seenNumber ? 0 : AMOUNT_STYLE.prefix;
    } else if (kind === TOKEN_KIND.number) {
      seenNumber = true;
      style |= decodeNumber(decoder, child, amount, negative);
    }
  }
  amounts.row[amount] = row;
  amounts.commodity[amount] = intern(decoder, commodity);
  amounts.style[amount] = style;
  return amount;
}

const STATUS_CODES: Readonly<Record<string, number>> = { "!": 1, "*": 2 };

function packedDateOf(text: string): number {
  const date = parseCalendarDate(text);
  return date === undefined ? 0 : packDate(date);
}

/**
 * Decodes a journal's tables from its tree, once. The tree must be one that
 * `readTreeTable` wrote for `source`.
 */
export function decodeTableColumns(
  source: string,
  tree: TreeTable,
  marks: DecimalMarks,
): TableColumns {
  // Row kinds are one byte, so a count per possible kind fits a small array.
  const counts = new Uint32Array(256);
  for (let row = 0; row < tree.count; row += 1) {
    const kind = tree.kind[row] ?? 0;
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  const countOf = (kind: number): number => counts[kind] ?? 0;
  const amountCount = countOf(BRANCH_KIND.amount);
  const decoder: Decoder = {
    source,
    tree,
    marks,
    names: [],
    ids: new Map(),
    exactQuantities: new Map(),
    amounts: {
      count: 0,
      row: new Uint32Array(amountCount),
      quantity: new Float64Array(amountCount),
      scale: new Uint32Array(amountCount),
      commodity: new Uint32Array(amountCount),
      style: new Uint8Array(amountCount),
    },
  };
  const transactionCount = countOf(BRANCH_KIND.transaction);
  const transactions = {
    count: transactionCount,
    row: new Uint32Array(transactionCount),
    date: new Int32Array(transactionCount),
    status: new Uint8Array(transactionCount),
    postings: new Uint32Array(transactionCount + 1),
  };
  const journalEnd = tree.next[0] ?? 0;
  const periodicCount = countOf(BRANCH_KIND["periodic-transaction"]);
  let periodicPostingCount = 0;
  // Most journals have no periodic transactions, so their entries are not walked twice.
  if (periodicCount > 0) {
    for (let entry = 1; entry < journalEnd; entry = tree.next[entry] ?? journalEnd) {
      if (tree.kind[entry] === BRANCH_KIND["periodic-transaction"]) {
        periodicPostingCount += childCountOfKind(tree, entry, BRANCH_KIND.posting);
      }
    }
  }
  const postings = postingColumns(countOf(BRANCH_KIND.posting) - periodicPostingCount);
  const periodicPostings = postingColumns(periodicPostingCount);
  const periodics = {
    count: periodicCount,
    row: new Uint32Array(periodicCount),
    postings: new Uint32Array(periodicCount + 1),
  };
  const directiveCount = countOf(BRANCH_KIND.directive);
  const directives = {
    count: directiveCount,
    row: new Uint32Array(directiveCount),
    keyword: new Uint32Array(directiveCount),
    price: new Int32Array(directiveCount).fill(NONE),
  };
  const blockCount = countOf(BRANCH_KIND["comment-block"]);
  const commentBlocks = { count: blockCount, row: new Uint32Array(blockCount) };

  let transaction = 0;
  let posting = 0;
  let periodic = 0;
  let periodicPosting = 0;
  let directive = 0;
  let block = 0;

  /** Decodes the posting of tree row `row` into row `posting` of `table`, owned by row `owner`. */
  const decodePostingInto = (
    table: TableColumns["postings"],
    at: number,
    owner: number,
    row: number,
  ): void => {
    table.row[at] = row;
    table.transaction[at] = owner;
    // Which field an amount fills depends on the marker before it.
    let field: "amount" | "lot" | "cost" = "amount";
    let flags = 0;
    const end = tree.next[row] ?? row;
    for (let part = row + 1; part < end; part = tree.next[part] ?? end) {
      const kind = tree.kind[part];
      if (kind === TOKEN_KIND.account) {
        table.account[at] = intern(decoder, textOf(decoder, part));
      } else if (kind === TOKEN_KIND["lot-open"]) {
        field = "lot";
      } else if (kind === TOKEN_KIND["cost-marker"]) {
        field = "cost";
        const length = (tree.end[part] ?? 0) - (tree.start[part] ?? 0);
        flags |= length === 2 ? POSTING_FLAG.costTotal : 0;
      } else if (kind === TOKEN_KIND.fixation) {
        flags |= field === "lot" ? POSTING_FLAG.lotFixated : POSTING_FLAG.costFixated;
      } else if (kind === TOKEN_KIND["lot-date"]) {
        table.lotDate[at] = packedDateOf(textOf(decoder, part).slice(1, -1));
      } else if (kind === TOKEN_KIND["lot-note"]) {
        table.lotNote[at] = part;
      } else if (kind === BRANCH_KIND.amount) {
        const amount = decodeAmount(decoder, part);
        if (field === "lot") {
          table.lotPrice[at] = amount;
        } else if (field === "cost") {
          table.cost[at] = amount;
        } else {
          table.amount[at] = amount;
        }
      }
    }
    table.flags[at] = flags;
  };

  const decodeTransaction = (row: number): void => {
    transactions.row[transaction] = row;
    transactions.postings[transaction] = posting;
    const end = tree.next[row] ?? row;
    for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
      const kind = tree.kind[child];
      if (kind === TOKEN_KIND.date) {
        transactions.date[transaction] = packedDateOf(textOf(decoder, child));
      } else if (kind === TOKEN_KIND.status) {
        transactions.status[transaction] = STATUS_CODES[textOf(decoder, child)] ?? 0;
      } else if (kind === BRANCH_KIND.posting) {
        decodePostingInto(postings, posting, transaction, child);
        posting += 1;
      }
    }
    transaction += 1;
  };

  const decodePeriodic = (row: number): void => {
    periodics.row[periodic] = row;
    periodics.postings[periodic] = periodicPosting;
    const end = tree.next[row] ?? row;
    for (let child = row + 1; child < end; child = tree.next[child] ?? end) {
      if (tree.kind[child] === BRANCH_KIND.posting) {
        decodePostingInto(periodicPostings, periodicPosting, periodic, child);
        periodicPosting += 1;
      }
    }
    periodic += 1;
  };

  const decodeDirective = (row: number): void => {
    directives.row[directive] = row;
    // A directive's first child is its keyword token.
    directives.keyword[directive] = intern(decoder, textOf(decoder, row + 1));
    const price = childOfKind(tree, row, BRANCH_KIND.amount);
    if (price !== NONE) {
      directives.price[directive] = decodeAmount(decoder, price);
    }
    directive += 1;
  };

  for (let entry = 1; entry < journalEnd; entry = tree.next[entry] ?? journalEnd) {
    const kind = tree.kind[entry];
    if (kind === BRANCH_KIND.transaction) {
      decodeTransaction(entry);
    } else if (kind === BRANCH_KIND["periodic-transaction"]) {
      decodePeriodic(entry);
    } else if (kind === BRANCH_KIND.directive) {
      decodeDirective(entry);
    } else if (kind === BRANCH_KIND["comment-block"]) {
      commentBlocks.row[block] = entry;
      block += 1;
    }
  }
  transactions.postings[transactionCount] = posting;
  periodics.postings[periodicCount] = periodicPosting;

  const { row, quantity, scale, commodity, style } = decoder.amounts;
  return {
    source,
    tree,
    names: decoder.names,
    transactions,
    postings,
    amounts: { count: amountCount, row, quantity, scale, commodity, style },
    exactQuantities: decoder.exactQuantities,
    directives,
    commentBlocks,
    periodics,
    periodicPostings,
    numberFormat: numberFormatOf(marks),
  };
}

import type { CalendarDate } from "../src/parser/date.js";
import type { TransactionStatus } from "../src/tables/table-columns.js";

/**
 * The columns of `ledger csv` (ledger 3 manual §7.2.1.1 The csv command),
 * which are the default `--csv-format` listed under §8.3.3 Report Options,
 * with one column added in front: the line where the posting's transaction
 * begins. `xact.beg_line` is the transaction-level form of the `beg_line`
 * code in §12.5.7 Data File Parsing Information; ledger 3.4.1 accepts it, and
 * the line is what lets us match ledger's rows to our transactions. Chosen
 * over `--format` because quoting keeps payees and notes from breaking the row
 * layout. Every column uses `quoted_rfc` (§11.4.1 Miscellaneous) rather than the
 * default's `quoted`: `quoted` writes an embedded quote as `\"` and leaves
 * backslashes alone, so a payee ending in a backslash reads as an escaped quote.
 */
export const ledgerCsvFormat =
  "%(quoted_rfc(xact.beg_line)),%(quoted_rfc(date)),%(quoted_rfc(code)),%(quoted_rfc(payee))," +
  "%(quoted_rfc(display_account)),%(quoted_rfc(commodity(scrub(display_amount)))),%(quoted_rfc(quantity(scrub(display_amount))))," +
  '%(quoted_rfc(cleared ? "*" : (pending ? "!" : ""))),%(quoted_rfc(join(note | xact.note)))\\n';

export type LedgerPosting = {
  readonly line: number;
  readonly date: CalendarDate;
  readonly status: TransactionStatus;
  readonly code: string;
  readonly payee: string;
  readonly account: string;
  readonly commodity: string;
  readonly quantity: bigint;
  readonly scale: number;
};

const columnCount = 9;

type CsvState = {
  readonly rows: string[][];
  row: string[];
  field: string;
  quoted: boolean;
};

function endField(state: CsvState): void {
  state.row.push(state.field);
  state.field = "";
}

function endRow(state: CsvState): void {
  endField(state);
  state.rows.push(state.row);
  state.row = [];
}

/** RFC 4180 reader, matching `quoted_rfc`: quoted fields may hold commas, newlines and doubled quotes. */
export function parseCsv(text: string): readonly (readonly string[])[] {
  const state: CsvState = { rows: [], row: [], field: "", quoted: false };
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (state.quoted) {
      if (char === '"' && text.charAt(index + 1) === '"') {
        state.field += '"';
        index += 1;
      } else if (char === '"') {
        state.quoted = false;
      } else {
        state.field += char;
      }
    } else if (char === '"') {
      state.quoted = true;
    } else if (char === ",") {
      endField(state);
    } else if (char === "\n") {
      endRow(state);
    } else {
      state.field += char;
    }
    index += 1;
  }
  if (state.quoted) {
    throw new Error("csv ends inside a quoted field");
  }
  if (state.field !== "" || state.row.length > 0) {
    endRow(state);
  }
  return state.rows;
}

export type Decimal = {
  readonly quantity: bigint;
  readonly scale: number;
};

/** The mark ledger writes quantities with: a comma for a journal holding its `--decimal-comma` line. */
export type LedgerDecimalMark = "." | ",";

/** The decimal mark ledger reads and writes `source` with, from a `--decimal-comma` line anywhere in it. */
export function ledgerDecimalMarkOf(source: string): LedgerDecimalMark {
  return /^--decimal-comma[ \t]*\r?$/m.test(source) ? "," : ".";
}

const plainDecimals: Readonly<Record<LedgerDecimalMark, RegExp>> = {
  ".": /^(-?)(\d+)(?:\.(\d+))?$/,
  ",": /^(-?)(\d+)(?:,(\d+))?$/,
};

/** Reads ledger's plain decimal notation, in the mark ledger writes it with, without going through floating point. */
export function parseDecimal(text: string, decimalMark: LedgerDecimalMark): Decimal {
  const match = plainDecimals[decimalMark].exec(text);
  if (match === null) {
    throw new Error(`not a plain decimal: ${JSON.stringify(text)}`);
  }
  const [, sign = "", whole = "", fraction = ""] = match;
  const magnitude = BigInt(whole + fraction);
  return { quantity: sign === "-" ? -magnitude : magnitude, scale: fraction.length };
}

function parseDate(text: string): CalendarDate {
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(text);
  if (match === null) {
    throw new Error(`not a ledger csv date: ${JSON.stringify(text)}`);
  }
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function parseStatus(text: string): TransactionStatus {
  if (text === "*") {
    return "cleared";
  }
  if (text === "!") {
    return "pending";
  }
  if (text === "") {
    return "uncleared";
  }
  throw new Error(`not a ledger csv status: ${JSON.stringify(text)}`);
}

export function parseLedgerCsv(
  text: string,
  decimalMark: LedgerDecimalMark,
): readonly LedgerPosting[] {
  return parseCsv(text).map((row, rowIndex) => {
    // The note column (last) is not compared: it merges transaction and posting notes and
    // metadata in a way the tree does not model.
    const [line, date, code, payee, account, commodity, amount, status] = row;
    if (
      row.length !== columnCount ||
      line === undefined ||
      date === undefined ||
      code === undefined ||
      payee === undefined ||
      account === undefined ||
      commodity === undefined ||
      amount === undefined ||
      status === undefined
    ) {
      throw new Error(`csv row ${rowIndex + 1} has ${row.length} columns, expected ${columnCount}`);
    }
    return {
      line: Number(line),
      date: parseDate(date),
      status: parseStatus(status),
      code,
      payee,
      account,
      commodity,
      ...parseDecimal(amount, decimalMark),
    };
  });
}

/** The output of `ledger accounts` or `ledger commodities`: one name per line. */
export function parseNameList(output: string): readonly string[] {
  return output.split("\n").filter((line) => line !== "");
}

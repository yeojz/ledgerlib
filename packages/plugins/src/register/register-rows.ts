import type {
  Amount,
  CommodityStyle,
  DecimalMark,
  ReportOutput,
  TransactionView,
} from "@ledgerlib/core";
import { formatDate } from "../calendar-date/format-date.js";
import { formattedAmountOf } from "../report-rows/amount-fields.js";
import type { AmountFields } from "../report-rows/amount-fields.js";
import type { RegisterPeriod, RegisterPosting } from "./register-service.js";
import { laterTotalLine, periodLines, postingLines } from "./render.js";
import type { TotalLines } from "./render.js";

/** A posting the register shows, as plain data; `uuid` is null when the transaction has none. */
export type PostingReportRow = {
  readonly kind: "posting";
  readonly date: string;
  readonly payee: string;
  readonly uuid: string | null;
  readonly account: string;
  readonly amounts: readonly AmountFields[];
  readonly total: readonly AmountFields[];
};

/** One account's sum within one interval, as plain data; `end` is the day after the interval's last day. */
export type PeriodReportRow = {
  readonly kind: "period";
  readonly begin: string;
  readonly end: string;
  readonly account: string;
  readonly amounts: readonly AmountFields[];
  readonly total: readonly AmountFields[];
};

type Formatted = { readonly texts: string[]; readonly fields: AmountFields[] };

// Each amount is formatted once: rounded to its display precision for the line, and under the decimals cap for its row.
function formatted(
  amounts: readonly Amount[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  decimalsMax: number,
): Formatted {
  const texts: string[] = [];
  const fields: AmountFields[] = [];
  for (const amount of amounts) {
    const shown = formattedAmountOf(amount, styles, decimalMark, decimalsMax);
    texts.push(shown.text);
    fields.push(shown.fields);
  }
  return { texts, fields };
}

/** A running total's amount as shown: its text, its frozen row fields, and its line when it is not the first commodity. */
type ShownTotal = {
  readonly amount: Amount;
  readonly text: string;
  readonly fields: AmountFields;
  line: string | undefined;
};

/** The running total of one row, ready for its lines and its report row. */
type FormattedTotal = { readonly lines: TotalLines; readonly fields: readonly AmountFields[] };

/**
 * A running total's row fields, frozen because the rows that show the same amount share them, so a
 * change through one row cannot reach another. Only what rows share is frozen: a row, and the
 * amounts of its own postings, belong to that row alone and are left as they are made. Under
 * valuing each row's total is valued afresh and shared by no other row, and is frozen all the
 * same, as every total passes through this one formatter.
 */
function frozenFields(fields: AmountFields): AmountFields {
  if (fields.fraction !== undefined) {
    Object.freeze(fields.fraction);
  }
  return Object.freeze(fields);
}

/**
 * Formats the running totals of a report's rows in order. A running total keeps a commodity's `Amount` while
 * no row adds to it, so an amount met again on the next row is formatted once: its text, line and row fields,
 * frozen because every row that shows the amount shares them.
 */
function totalFormatter(
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  decimalsMax: number,
): (total: readonly Amount[]) => FormattedTotal {
  const shown = new Map<string, ShownTotal>();
  return (total) => {
    const fields: AmountFields[] = [];
    let first: string | undefined;
    let later = "";
    for (const [index, amount] of total.entries()) {
      let known = shown.get(amount.commodity);
      if (known?.amount !== amount) {
        const made = formattedAmountOf(amount, styles, decimalMark, decimalsMax);
        known = { amount, text: made.text, fields: frozenFields(made.fields), line: undefined };
        shown.set(amount.commodity, known);
      }
      fields.push(known.fields);
      if (index === 0) {
        first = known.text;
      } else {
        known.line ??= laterTotalLine(known.text);
        later += known.line;
      }
    }
    return { lines: { first, later }, fields };
  };
}

/**
 * The register's text and its posting rows, rendered together. `before` is the row shown just
 * before the first, for a page: the first line is laid out as the whole register lays it out, so a
 * page that starts within a transaction leaves out its date and payee, as the whole text does.
 */
export function postingOutput(
  rows: readonly RegisterPosting[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  uuidOf: (transaction: TransactionView) => string | undefined,
  decimalsMax: number,
  before?: RegisterPosting,
): ReportOutput {
  const chunks: string[] = [];
  const reportRows: PostingReportRow[] = [];
  let previous: RegisterPosting | undefined = before;
  let uuid: string | null = before === undefined ? null : (uuidOf(before.transaction) ?? null);
  const formatTotal = totalFormatter(styles, decimalMark, decimalsMax);
  for (const row of rows) {
    const amounts = formatted(row.amounts, styles, decimalMark, decimalsMax);
    const total = formatTotal(row.total);
    chunks.push(postingLines(row, previous, amounts.texts, total.lines));
    // A transaction's postings are consecutive unless sorted apart, so its uuid is looked up once per run of them.
    // Views are made per read, so the transaction is told by its row, not by identity.
    if (previous?.transaction.row !== row.transaction.row) {
      uuid = uuidOf(row.transaction) ?? null;
    }
    reportRows.push({
      kind: "posting",
      date: formatDate(row.transaction.date),
      payee: row.transaction.payee,
      uuid,
      account: row.account,
      amounts: amounts.fields,
      total: total.fields,
    });
    previous = row;
  }
  return { text: chunks.join(""), rows: reportRows };
}

/** The register's text by interval and its period rows, rendered together; `before` is the row shown just before the first, for a page. */
export function periodOutput(
  rows: readonly RegisterPeriod[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  decimalsMax: number,
  before?: RegisterPeriod,
): ReportOutput {
  const chunks: string[] = [];
  const reportRows: PeriodReportRow[] = [];
  let previous: RegisterPeriod | undefined = before;
  const formatTotal = totalFormatter(styles, decimalMark, decimalsMax);
  for (const row of rows) {
    const amounts = formatted(row.amounts, styles, decimalMark, decimalsMax);
    const total = formatTotal(row.total);
    chunks.push(periodLines(row, previous, amounts.texts, total.lines));
    reportRows.push({
      kind: "period",
      begin: formatDate(row.begin),
      end: formatDate(row.end),
      account: row.account,
      amounts: amounts.fields,
      total: total.fields,
    });
    previous = row;
  }
  return { text: chunks.join(""), rows: reportRows };
}

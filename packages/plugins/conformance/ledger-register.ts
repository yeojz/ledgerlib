import { parseCsv, parseDecimal } from "../../core/conformance/ledger-csv.js";
import type { Decimal, LedgerDecimalMark } from "../../core/conformance/ledger-csv.js";
import { sameQuantity } from "../../core/conformance/compare.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import { readCommodityRuns } from "./ledger-commodity-runs.js";
import { sumTotalText } from "./ledger-total-text.js";
import type { LedgerAmount, LedgerCommodityRun } from "./ledger-commodity-runs.js";

export type LedgerRegisterRow = {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** Ledger's own text for an empty payee, `<Unspecified payee>`. */
  readonly payee: string;
  /** Full account name, never the width-limited form of the printed register. */
  readonly account: string;
  readonly amount: LedgerAmount;
  /** Running total after this row: one entry per commodity with a non-zero total. */
  readonly totals: readonly LedgerAmount[];
};

/**
 * One row per displayed posting. `account` is the full name where
 * `display_account` may be abbreviated to the column width (ledger 3 manual
 * §12.5 Formatting Functions and Codes). The running total is left out because
 * a total of several commodities cannot be turned into one quantity.
 */
const postingRowFormat =
  '%(quoted_rfc(format_date(date, "%Y-%m-%d"))),%(quoted_rfc(payee)),%(quoted_rfc(account)),' +
  "%(quoted_rfc(commodity(scrub(display_amount)))),%(quoted_rfc(quantity(scrub(display_amount))))\\n";

/**
 * The same rows restricted to one commodity, where the total holds that
 * commodity alone and sumTotalText reads it. Run once per commodity, see
 * readCommodityRuns.
 */
const commodityRowFormat =
  '%(quoted_rfc(format_date(date, "%Y-%m-%d"))),%(quoted_rfc(payee)),%(quoted_rfc(account)),' +
  "%(quoted_rfc(quantity(scrub(display_amount)))),%(quoted_rfc(scrub(display_total)))\\n";

type PostingColumns = {
  readonly date: string;
  readonly payee: string;
  readonly account: string;
  readonly amount: Decimal;
};

type ListedRow = PostingColumns & { readonly commodity: string };

type CommodityRow = PostingColumns & { readonly total: Decimal };

function columnsOf(row: readonly string[], count: number, label: string): readonly string[] {
  if (row.length !== count) {
    throw new Error(`${label} has ${row.length} columns, expected ${count}`);
  }
  return row;
}

function parseListedRows(output: string, decimalMark: LedgerDecimalMark): readonly ListedRow[] {
  return parseCsv(output).map((row, index) => {
    const columns = columnsOf(row, 5, `register row ${index + 1}`);
    const [date, payee, account, commodity, quantity] = columns;
    if (
      date === undefined ||
      payee === undefined ||
      account === undefined ||
      commodity === undefined ||
      quantity === undefined
    ) {
      throw new Error(`register row ${index + 1} is missing a column`);
    }
    return { date, payee, account, commodity, amount: parseDecimal(quantity, decimalMark) };
  });
}

function parseCommodityRows(
  run: LedgerCommodityRun,
  decimalMark: LedgerDecimalMark,
): readonly CommodityRow[] {
  return parseCsv(run.output).map((row, index) => {
    const columns = columnsOf(
      row,
      5,
      `register row ${index + 1} of ${JSON.stringify(run.commodity)}`,
    );
    const [date, payee, account, quantity, total] = columns;
    if (
      date === undefined ||
      payee === undefined ||
      account === undefined ||
      quantity === undefined ||
      total === undefined
    ) {
      throw new Error(
        `register row ${index + 1} of ${JSON.stringify(run.commodity)} is missing a column`,
      );
    }
    return {
      date,
      payee,
      account,
      amount: parseDecimal(quantity, decimalMark),
      total: sumTotalText(total, run.commodity, decimalMark),
    };
  });
}

function sameRow(left: PostingColumns, right: PostingColumns): boolean {
  return (
    left.date === right.date &&
    left.payee === right.payee &&
    left.account === right.account &&
    sameQuantity(left.amount, right.amount)
  );
}

function describeRow(row: PostingColumns): string {
  return `${row.date} ${JSON.stringify(row.account)} ${row.amount.quantity}e-${row.amount.scale}`;
}

function describeDifference(
  position: number,
  label: string,
  listed: ListedRow | undefined,
  actual: CommodityRow | undefined,
): string | undefined {
  if (listed !== undefined && actual === undefined) {
    return `ledger lists no row ${position + 1} for ${label}, expected ${describeRow(listed)}`;
  }
  if (listed === undefined && actual !== undefined) {
    return `ledger lists row ${position + 1} for ${label}, ${describeRow(actual)}, which the register does not have`;
  }
  if (listed !== undefined && actual !== undefined && !sameRow(listed, actual)) {
    return `row ${position + 1} of ${label} is ${describeRow(actual)}, expected ${describeRow(listed)}`;
  }
  return undefined;
}

/**
 * The total each listed row leaves in its own commodity. A commodity run must
 * hold exactly the listed rows in that commodity, in order; otherwise the
 * totals could not be attributed to rows and this throws, naming the first
 * row where the two differ.
 */
function ownCommodityTotals(
  rows: readonly ListedRow[],
  commodityRuns: readonly LedgerCommodityRun[],
  decimalMark: LedgerDecimalMark,
): ReadonlyMap<number, LedgerAmount> {
  const totalsByRow = new Map<number, LedgerAmount>();
  for (const run of commodityRuns) {
    const label = JSON.stringify(run.commodity);
    const indexes = rows.flatMap((row, index) => (row.commodity === run.commodity ? [index] : []));
    const commodityRows = parseCommodityRows(run, decimalMark);
    const count = Math.max(indexes.length, commodityRows.length);
    for (let position = 0; position < count; position += 1) {
      const index = indexes[position];
      const actual = commodityRows[position];
      const listed = index === undefined ? undefined : rows[index];
      const difference = describeDifference(position, label, listed, actual);
      if (difference !== undefined) {
        throw new Error(difference);
      }
      if (index !== undefined && actual !== undefined) {
        totalsByRow.set(index, { commodity: run.commodity, ...actual.total });
      }
    }
  }
  return totalsByRow;
}

/**
 * Pure assembly of one listing of postings and one run per commodity into rows
 * with full running totals: each commodity keeps the latest total its own run
 * gave, and a total of zero is left out.
 */
export function parseLedgerRegister(
  listing: string,
  commodityRuns: readonly LedgerCommodityRun[],
  decimalMark: LedgerDecimalMark = ".",
): readonly LedgerRegisterRow[] {
  const rows = parseListedRows(listing, decimalMark);
  const ownTotals = ownCommodityTotals(rows, commodityRuns, decimalMark);
  const latest = new Map<string, LedgerAmount>();
  return rows.map((row, index) => {
    const own = ownTotals.get(index);
    if (own === undefined) {
      throw new Error(
        `no running total for row ${index + 1}, ${describeRow(row)}, in commodity ${JSON.stringify(row.commodity)}`,
      );
    }
    latest.set(row.commodity, own);
    return {
      date: row.date,
      payee: row.payee,
      account: row.account,
      amount: { commodity: row.commodity, ...row.amount },
      totals: [...latest.values()].filter((total) => total.quantity !== 0n),
    };
  });
}

export function readLedgerRegister(
  run: CommandRunner,
  journalPath: string,
  patterns: readonly string[],
  decimalMark: LedgerDecimalMark = ".",
): readonly LedgerRegisterRow[] {
  const listing = run("ledger", [
    "-f",
    journalPath,
    "reg",
    "--register-format",
    postingRowFormat,
    ...patterns,
  ]);
  const commodityRuns = readCommodityRuns(run, journalPath, (limit) => [
    "reg",
    "--unround",
    "--limit",
    limit,
    "--register-format",
    commodityRowFormat,
    ...patterns,
  ]);
  return parseLedgerRegister(listing, commodityRuns, decimalMark);
}

export function readLedgerRegisterText(
  run: CommandRunner,
  journalPath: string,
  patterns: readonly string[],
): string {
  return run("ledger", ["-f", journalPath, "reg", "-y", "%Y-%m-%d", ...patterns]);
}

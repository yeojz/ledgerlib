import { parseCsv, parseNameList } from "../../core/conformance/ledger-csv.js";
import type { LedgerDecimalMark } from "../../core/conformance/ledger-csv.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import { addDecimals } from "../../core/conformance/compare.js";
import { readCommodityRuns } from "./ledger-commodity-runs.js";
import { sumTotalText } from "./ledger-total-text.js";
import type { LedgerAmount, LedgerCommodityRun } from "./ledger-commodity-runs.js";

export type LedgerBalance = {
  /** Full account name, never ledger's indented partial name. */
  readonly account: string;
  /** Rolled-up total including sub-accounts, one entry per commodity with a non-zero quantity. */
  readonly amounts: readonly LedgerAmount[];
};

/**
 * Lists every account the default `bal` shows, one full name per line. The
 * total line is left out with `--no-total`. `account` is the full name in a
 * balance report (ledger 3 manual §12.5 Formatting Functions and Codes);
 * `partial_account`, used by the default layout, is the indented one.
 */
const accountListFormat = "%(account)\\n";

/**
 * One row per displayed account, with the text of its total, which sumTotalText
 * reads. Run once per commodity, see readCommodityRuns.
 */
const commodityRowFormat = "%(quoted_rfc(account)),%(quoted_rfc(scrub(display_total)))\\n";

type BalanceRow = {
  readonly account: string;
  readonly quantity: bigint;
  readonly scale: number;
};

function parseCommodityRows(
  run: LedgerCommodityRun,
  decimalMark: LedgerDecimalMark,
): readonly BalanceRow[] {
  return parseCsv(run.output).map((row, rowIndex) => {
    const [account, total] = row;
    if (row.length !== 2 || account === undefined || total === undefined) {
      throw new Error(`balance row ${rowIndex + 1} has ${row.length} columns, expected 2`);
    }
    return { account, ...sumTotalText(total, run.commodity, decimalMark) };
  });
}

function depth(account: string): number {
  return account.split(":").length;
}

/**
 * A parent with a single displayed child is shown only as the child's longer
 * name, with the same total. Resolve a missing account to its shallowest
 * displayed descendant; no descendant means no amount in this commodity.
 */
function findTotal(rows: ReadonlyMap<string, BalanceRow>, account: string): BalanceRow | undefined {
  const shown = rows.get(account);
  if (shown !== undefined) {
    return shown;
  }
  const descendants = [...rows.values()].filter((row) => row.account.startsWith(`${account}:`));
  const shallowest = Math.min(...descendants.map((row) => depth(row.account)));
  const nearest = descendants.filter((row) => depth(row.account) === shallowest);
  if (nearest.length > 1) {
    throw new Error(
      `account ${JSON.stringify(account)} is hidden but has several displayed sub-accounts`,
    );
  }
  return nearest[0];
}

/**
 * Pure assembly of the outputs of one account-list run and one run per
 * commodity into rolled-up totals. Zero totals are dropped, so an account whose
 * sub-accounts cancel out has an empty `amounts`.
 */
export function parseLedgerBalances(
  accountList: string,
  commodityRuns: readonly LedgerCommodityRun[],
  decimalMark: LedgerDecimalMark = ".",
): readonly LedgerBalance[] {
  const rowsByCommodity = commodityRuns.map((run) => ({
    commodity: run.commodity,
    rows: new Map(parseCommodityRows(run, decimalMark).map((row) => [row.account, row])),
  }));
  return parseNameList(accountList).map((account) => {
    const amounts: LedgerAmount[] = [];
    for (const { commodity, rows } of rowsByCommodity) {
      const total = findTotal(rows, account);
      if (total !== undefined && total.quantity !== 0n) {
        amounts.push({ commodity, quantity: total.quantity, scale: total.scale });
      }
    }
    return { account, amounts };
  });
}

export function readLedgerBalances(
  run: CommandRunner,
  journalPath: string,
  decimalMark: LedgerDecimalMark = ".",
): readonly LedgerBalance[] {
  const accountList = run("ledger", [
    "-f",
    journalPath,
    "bal",
    "--no-total",
    "--balance-format",
    accountListFormat,
  ]);
  const commodityRuns = readCommodityRuns(run, journalPath, (limit) => [
    "bal",
    "--no-total",
    "--unround",
    "--limit",
    limit,
    "--balance-format",
    commodityRowFormat,
  ]);
  return parseLedgerBalances(accountList, commodityRuns, decimalMark);
}

/**
 * Ledger's total line: the sum of the accounts it shows that have no shown
 * ancestor. Read from the accounts because ledger prints no total line when it
 * shows a single account.
 */
export function totalOfLedgerBalances(balances: readonly LedgerBalance[]): readonly LedgerAmount[] {
  const totals = new Map<string, LedgerAmount>();
  for (const balance of balances) {
    if (balances.some((other) => balance.account.startsWith(`${other.account}:`))) {
      continue;
    }
    for (const amount of balance.amounts) {
      const sum = totals.get(amount.commodity);
      const next = {
        commodity: amount.commodity,
        ...(sum === undefined ? amount : addDecimals(sum, amount)),
      };
      totals.set(amount.commodity, next);
    }
  }
  return [...totals.values()].filter((total) => total.quantity !== 0n);
}

export function readLedgerBalanceText(
  run: CommandRunner,
  journalPath: string,
  args: readonly string[] = [],
): string {
  return run("ledger", ["-f", journalPath, "bal", ...args]);
}

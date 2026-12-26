import { formatDecimal, quote, sameQuantity } from "../../core/conformance/compare.js";
import type { LedgerAmount } from "./ledger-commodity-runs.js";

export type ComparableRegisterRow = {
  readonly date: string;
  readonly payee: string;
  readonly account: string;
  readonly amount: LedgerAmount;
  /** Running total after the row: one entry per commodity with a non-zero total. */
  readonly totals: readonly LedgerAmount[];
};

function compareTotals(
  label: string,
  ours: readonly LedgerAmount[],
  theirs: readonly LedgerAmount[],
): readonly string[] {
  const issues: string[] = [];
  for (const expected of theirs) {
    const actual = ours.find((total) => total.commodity === expected.commodity);
    if (actual === undefined) {
      issues.push(
        `${label}: no ${quote(expected.commodity)} total, ledger ${formatDecimal(expected)}`,
      );
    } else if (!sameQuantity(actual, expected)) {
      issues.push(
        `${label}: ${quote(expected.commodity)} total ${formatDecimal(actual)}, ledger ${formatDecimal(expected)}`,
      );
    }
  }
  for (const actual of ours) {
    if (!theirs.some((total) => total.commodity === actual.commodity)) {
      issues.push(
        `${label}: extra ${quote(actual.commodity)} total ${formatDecimal(actual)}, ledger has none`,
      );
    }
  }
  return issues;
}

function compareRow(
  label: string,
  ours: ComparableRegisterRow,
  theirs: ComparableRegisterRow,
): readonly string[] {
  const issues: string[] = [];
  if (ours.date !== theirs.date) {
    issues.push(`${label}: date ${ours.date}, ledger ${theirs.date}`);
  }
  if (ours.payee !== theirs.payee) {
    issues.push(`${label}: payee ${quote(ours.payee)}, ledger ${quote(theirs.payee)}`);
  }
  if (ours.account !== theirs.account) {
    issues.push(`${label}: account ${quote(ours.account)}, ledger ${quote(theirs.account)}`);
  }
  if (ours.amount.commodity !== theirs.amount.commodity) {
    issues.push(
      `${label}: commodity ${quote(ours.amount.commodity)}, ledger ${quote(theirs.amount.commodity)}`,
    );
  }
  if (!sameQuantity(ours.amount, theirs.amount)) {
    issues.push(
      `${label}: amount ${formatDecimal(ours.amount)}, ledger ${formatDecimal(theirs.amount)}`,
    );
  }
  issues.push(...compareTotals(label, ours.totals, theirs.totals));
  return issues;
}

function describeRow(row: ComparableRegisterRow): string {
  return `${row.date} ${quote(row.account)}`;
}

function rowIssues(
  ours: readonly ComparableRegisterRow[],
  theirs: readonly ComparableRegisterRow[],
): readonly (readonly string[])[] {
  return ours.map((row, index) => {
    const ledgerRow = theirs[index];
    return ledgerRow === undefined
      ? []
      : compareRow(`row ${index + 1} (${describeRow(row)})`, row, ledgerRow);
  });
}

/**
 * Compares register rows by value, in order. Running totals must hold the same
 * commodities, and quantities are compared regardless of scale. A different
 * number of rows is reported once, naming the first row where the two differ.
 */
export function compareRegisters(
  ours: readonly ComparableRegisterRow[],
  theirs: readonly ComparableRegisterRow[],
): readonly string[] {
  const issues = rowIssues(ours, theirs);
  if (ours.length === theirs.length) {
    return issues.flat();
  }
  const common = Math.min(ours.length, theirs.length);
  const mismatch = issues.slice(0, common).findIndex((rowIssue) => rowIssue.length > 0);
  const first = mismatch === -1 ? common : mismatch;
  const row = ours[first] ?? theirs[first];
  const named = row === undefined ? "" : ` (${describeRow(row)})`;
  return [
    `we show ${ours.length} rows, ledger shows ${theirs.length}; they first differ at row ${first + 1}${named}`,
  ];
}

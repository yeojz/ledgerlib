import { formatDecimal, quote, sameQuantity } from "../../core/conformance/compare.js";
import type { LedgerAmount } from "./ledger-commodity-runs.js";

export type ComparableBalance = {
  readonly account: string;
  readonly amounts: readonly LedgerAmount[];
};

function describeAmount(amount: LedgerAmount): string {
  return formatDecimal(amount);
}

function repeated(names: readonly string[]): readonly string[] {
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}

function duplicateCommodityIssues(
  account: string,
  side: string,
  amounts: readonly LedgerAmount[],
): readonly string[] {
  return repeated(amounts.map((amount) => amount.commodity)).map(
    (commodity) => `${quote(account)}: ${side} ${quote(commodity)} more than once`,
  );
}

function byCommodity(amounts: readonly LedgerAmount[]): ReadonlyMap<string, LedgerAmount> {
  return new Map(amounts.map((amount) => [amount.commodity, amount]));
}

function compareAmounts(
  account: string,
  ours: readonly LedgerAmount[],
  theirs: readonly LedgerAmount[],
): readonly string[] {
  const issues: string[] = [
    ...duplicateCommodityIssues(account, "we list", ours),
    ...duplicateCommodityIssues(account, "ledger lists", theirs),
  ];
  const ourAmounts = byCommodity(ours);
  const theirAmounts = byCommodity(theirs);
  for (const [commodity, ledgerAmount] of theirAmounts) {
    const ourAmount = ourAmounts.get(commodity);
    if (ourAmount === undefined) {
      issues.push(
        `${quote(account)}: no ${quote(commodity)} amount, ledger ${describeAmount(ledgerAmount)}`,
      );
    } else if (!sameQuantity(ourAmount, ledgerAmount)) {
      issues.push(
        `${quote(account)}: ${quote(commodity)} amount ${describeAmount(ourAmount)}, ledger ${describeAmount(ledgerAmount)}`,
      );
    }
  }
  for (const [commodity, ourAmount] of ourAmounts) {
    if (!theirAmounts.has(commodity)) {
      issues.push(
        `${quote(account)}: extra ${quote(commodity)} amount ${describeAmount(ourAmount)}, ledger has none`,
      );
    }
  }
  return issues;
}

/**
 * Compares the displayed accounts and their totals by value. The accounts must
 * be the same names in the same order; per account the commodities are matched
 * regardless of order and the quantities regardless of scale.
 */
export function compareBalances(
  ours: readonly ComparableBalance[],
  theirs: readonly ComparableBalance[],
): readonly string[] {
  const ourNames = ours.map((balance) => balance.account);
  const theirNames = theirs.map((balance) => balance.account);
  const issues: string[] = [
    ...repeated(ourNames).map((name) => `account ${quote(name)} is listed more than once`),
    ...repeated(theirNames).map(
      (name) => `account ${quote(name)} is listed more than once by ledger`,
    ),
  ];
  for (const name of theirNames) {
    if (!ourNames.includes(name)) {
      issues.push(`missing account ${quote(name)}, ledger shows it`);
    }
  }
  for (const name of ourNames) {
    if (!theirNames.includes(name)) {
      issues.push(`extra account ${quote(name)}, ledger does not show it`);
    }
  }
  if (issues.length === 0 && ourNames.join("\n") !== theirNames.join("\n")) {
    issues.push(
      `accounts are in a different order: ${ourNames.map(quote).join(", ")}; ledger ${theirNames.map(quote).join(", ")}`,
    );
  }
  for (const balance of ours) {
    const ledgerBalance = theirs.find((candidate) => candidate.account === balance.account);
    if (ledgerBalance !== undefined) {
      issues.push(...compareAmounts(balance.account, balance.amounts, ledgerBalance.amounts));
    }
  }
  return issues;
}

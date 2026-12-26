import { formatDecimal, quote } from "../../core/conformance/compare.js";
import type { Rational } from "../src/rational/rational.js";
import type { LedgerAmount } from "./ledger-commodity-runs.js";

/** Realised gains by commodity, a gain positive and a loss negative. */
export type GainsByCommodity = ReadonlyMap<string, Rational>;

function formatRational(value: Rational): string {
  return `${value.numerator}/${value.denominator}`;
}

function equalsNegated(gain: Rational, ledgerAmount: LedgerAmount): boolean {
  return (
    gain.numerator * 10n ** BigInt(ledgerAmount.scale) === -ledgerAmount.quantity * gain.denominator
  );
}

/**
 * Ledger books gains as income, so the balance of the gains account is a credit,
 * negative for a gain. The gains match when each commodity's sum equals that balance
 * negated; a commodity with no amount on one side is a gain of zero there.
 */
export function compareGains(
  ours: GainsByCommodity,
  ledgerBalance: readonly LedgerAmount[],
): readonly string[] {
  const issues: string[] = [];
  for (const [commodity, gain] of ours) {
    const ledgerAmount = ledgerBalance.find((amount) => amount.commodity === commodity);
    if (ledgerAmount === undefined) {
      if (gain.numerator !== 0n) {
        issues.push(`${quote(commodity)}: gain ${formatRational(gain)}, ledger has none`);
      }
    } else if (!equalsNegated(gain, ledgerAmount)) {
      issues.push(
        `${quote(commodity)}: gain ${formatRational(gain)}, ledger balance ${formatDecimal(ledgerAmount)} (negated)`,
      );
    }
  }
  for (const ledgerAmount of ledgerBalance) {
    if (!ours.has(ledgerAmount.commodity) && ledgerAmount.quantity !== 0n) {
      issues.push(
        `${quote(ledgerAmount.commodity)}: no gain, ledger balance ${formatDecimal(ledgerAmount)} (negated)`,
      );
    }
  }
  return issues;
}

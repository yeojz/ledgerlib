import type { Amount } from "@ledgerlib/core";

/** The integer nearest `numerator / denominator`, a half going to the even one; the denominator is not zero. */
function roundHalfEven(numerator: bigint, denominator: bigint): bigint {
  const [top, bottom] = denominator < 0n ? [-numerator, -denominator] : [numerator, denominator];
  let quotient = top / bottom;
  if (top % bottom !== 0n && top < 0n) {
    quotient -= 1n;
  }
  const twice = 2n * (top - quotient * bottom);
  if (twice > bottom || (twice === bottom && quotient % 2n !== 0n)) {
    return quotient + 1n;
  }
  return quotient;
}

/**
 * The actual amount as a percent of the budget, exact and then rounded half to even to an integer, as ledger prints
 * it. Null when there is no budget to divide by: a budget of zero, one in several commodities, or an actual in
 * another commodity or in several. An actual of zero against a budget is 0.
 */
export function budgetPercent(actual: readonly Amount[], budget: readonly Amount[]): number | null {
  const [divisor, ...more] = budget;
  if (divisor === undefined || more.length > 0 || divisor.quantity === 0n) {
    return null;
  }
  const [dividend, ...rest] = actual;
  if (dividend === undefined) {
    return 0;
  }
  if (rest.length > 0 || dividend.commodity !== divisor.commodity) {
    return null;
  }
  const numerator = 100n * dividend.quantity * 10n ** BigInt(divisor.scale);
  const denominator = divisor.quantity * 10n ** BigInt(dividend.scale);
  return Number(roundHalfEven(numerator, denominator));
}

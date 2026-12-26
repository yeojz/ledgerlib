import type { Amount } from "@ledgerlib/core";

export function negateAmount(amount: Amount): Amount {
  return { quantity: -amount.quantity, scale: amount.scale, commodity: amount.commodity };
}

function assertSameCommodity(left: Amount, right: Amount, verb: string): void {
  if (left.commodity !== right.commodity) {
    throw new RangeError(
      `Cannot ${verb} amounts of different commodities: ${left.commodity} and ${right.commodity}`,
    );
  }
}

function quantityAtScale(amount: Amount, scale: number): bigint {
  return amount.quantity * 10n ** BigInt(scale - amount.scale);
}

export function addAmounts(left: Amount, right: Amount): Amount {
  assertSameCommodity(left, right, "add");
  const scale = Math.max(left.scale, right.scale);
  return {
    quantity: quantityAtScale(left, scale) + quantityAtScale(right, scale),
    scale,
    commodity: left.commodity,
  };
}

export function compareAmounts(left: Amount, right: Amount): -1 | 0 | 1 {
  assertSameCommodity(left, right, "compare");
  const scale = Math.max(left.scale, right.scale);
  const difference = quantityAtScale(left, scale) - quantityAtScale(right, scale);
  if (difference < 0n) {
    return -1;
  }
  return difference > 0n ? 1 : 0;
}

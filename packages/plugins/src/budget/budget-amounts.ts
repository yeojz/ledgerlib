import type { Amount } from "@ledgerlib/core";
import { addAmounts } from "../amount/amount-arithmetic.js";
import { compareCodePoints } from "../collation/collation.js";

/** Two lists of amounts added per commodity, in commodity order, zeros left out. */
export function addAmountLists(
  left: readonly Amount[],
  right: readonly Amount[],
): readonly Amount[] {
  const sums = new Map<string, Amount>();
  for (const amount of [...left, ...right]) {
    const running = sums.get(amount.commodity);
    sums.set(amount.commodity, running === undefined ? amount : addAmounts(running, amount));
  }
  return [...sums.values()]
    .filter((amount) => amount.quantity !== 0n)
    .toSorted((one, other) => compareCodePoints(one.commodity, other.commodity));
}

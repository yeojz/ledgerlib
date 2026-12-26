import { formatAmount } from "../amount/format-amount.js";
import type { CommodityStyle } from "@ledgerlib/core";
import { roundedAmountOf } from "../rational/rational.js";
import type { ExactAmount } from "../rational/rational.js";

/** An exact amount rounded to its commodity's display precision; a commodity written without a symbol has no style and shows with no decimals. */
export function displayExact(
  value: ExactAmount,
  styles: ReadonlyMap<string, CommodityStyle>,
): string {
  const precision = styles.get(value.commodity)?.precision ?? 0;
  return formatAmount(roundedAmountOf(value.quantity, value.commodity, precision), styles);
}

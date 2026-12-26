import { numberMarksOf } from "@ledgerlib/core";
import type { CommodityStyle, DecimalMark } from "@ledgerlib/core";

/** `styles` plus, for each commodity in `commodities` that has none, ledger's style for a commodity seen only in prices, costs and lot prices: prefix, no space, no group mark, precision 0, in the journal's decimal mark, which shows only when a residual is given more places. */
export function withDefaultStyles(
  styles: ReadonlyMap<string, CommodityStyle>,
  commodities: Iterable<string>,
  decimalMark: DecimalMark,
): ReadonlyMap<string, CommodityStyle> {
  const completed = new Map(styles);
  for (const commodity of commodities) {
    if (commodity !== "" && !completed.has(commodity)) {
      completed.set(commodity, {
        commodity,
        placement: "prefix",
        spaced: false,
        ...numberMarksOf(decimalMark, false),
        precision: 0,
      });
    }
  }
  return completed;
}

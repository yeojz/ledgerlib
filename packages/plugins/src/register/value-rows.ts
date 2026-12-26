import type { CommodityStyle } from "@ledgerlib/core";
import { startOfDay } from "../prices/price-table.js";
import type { PriceMoment, PriceTable } from "../prices/price-table.js";
import { valueShownTotals } from "../valuation/valuation.js";
import type { ValuationMode } from "../valuation/valuation.js";
import { lastDayOf } from "./register-service.js";
import type { RegisterPeriod, RegisterPosting } from "./register-service.js";

/** Values each row's amount, and its running total of the rows shown so far, at 00:00:00 of the transaction's date. */
export function valueRegisterRows(
  rows: readonly RegisterPosting[],
  mode: ValuationMode,
  table: PriceTable,
  styles: ReadonlyMap<string, CommodityStyle>,
): readonly RegisterPosting[] {
  return rows.flatMap((row) => {
    const at: PriceMoment = { date: row.transaction.date, time: startOfDay };
    const amounts = valueShownTotals(row.measuredAmounts, mode, at, table, styles);
    if (amounts.length === 0) {
      return [];
    }
    return [
      { ...row, amounts, total: valueShownTotals(row.measuredTotal, mode, at, table, styles) },
    ];
  });
}

/** Values each period's sum, and the running total after it, at 00:00:00 of the period's last day, as ledger does. */
export function valuePeriodRows(
  rows: readonly RegisterPeriod[],
  mode: ValuationMode,
  table: PriceTable,
  styles: ReadonlyMap<string, CommodityStyle>,
): readonly RegisterPeriod[] {
  return rows.flatMap((row) => {
    const at: PriceMoment = { date: lastDayOf(row), time: startOfDay };
    const amounts = valueShownTotals(row.measuredAmounts, mode, at, table, styles);
    if (amounts.length === 0) {
      return [];
    }
    return [
      { ...row, amounts, total: valueShownTotals(row.measuredTotal, mode, at, table, styles) },
    ];
  });
}

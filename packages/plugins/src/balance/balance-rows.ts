import type { Amount, CommodityStyle } from "@ledgerlib/core";
import { rowFieldsOf } from "../report-rows/amount-fields.js";
import type { AmountFields } from "../report-rows/amount-fields.js";
import type { BalanceSummary } from "./summarise.js";

/** An account the balance report shows, as plain data: its full name, its depth in the printed tree and its total. */
export type AccountReportRow = {
  readonly kind: "account";
  readonly account: string;
  readonly depth: number;
  readonly amounts: readonly AmountFields[];
};

/** The total of every account the balance report reads; empty amounts mean zero. */
export type TotalReportRow = {
  readonly kind: "grand-total";
  readonly amounts: readonly AmountFields[];
};

export function balanceRows(
  summary: BalanceSummary,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalsMax: number,
): readonly (AccountReportRow | TotalReportRow)[] {
  const fieldsOf = (amount: Amount): AmountFields => rowFieldsOf(amount, styles, decimalsMax);
  return [
    ...summary.accounts.map((line): AccountReportRow => ({
      kind: "account",
      account: line.account,
      depth: line.depth,
      amounts: line.amounts.map(fieldsOf),
    })),
    { kind: "grand-total", amounts: summary.total.map(fieldsOf) },
  ];
}

import type { Amount, CommodityStyle } from "@ledgerlib/core";
import { negateAmount } from "../amount/amount-arithmetic.js";
import { formatDate } from "../calendar-date/format-date.js";
import { rowFieldsOf } from "../report-rows/amount-fields.js";
import type { AmountFields } from "../report-rows/amount-fields.js";
import { budgetPercent } from "./budget-percent.js";
import { addAmountLists } from "./budget-amounts.js";
import type { BudgetAmounts, BudgetSummary } from "./budget-summary.js";

/**
 * One account within one interval, or within the report period when no interval is asked for, with `end` the day
 * after the last: what was spent, what was budgeted, the actual less the budget, and the percent, rounded half to
 * even and null when the budget is zero or the commodities differ.
 */
export type BudgetAccountReportRow = {
  readonly kind: "budget-account";
  readonly account: string;
  readonly depth: number;
  readonly begin: string;
  readonly end: string;
  readonly actual: readonly AmountFields[];
  readonly budget: readonly AmountFields[];
  readonly difference: readonly AmountFields[];
  readonly percent: number | null;
};

/** The total of one interval's accounts, or of the report period's, with the columns of an account row. */
export type BudgetTotalReportRow = {
  readonly kind: "budget-total";
  readonly begin: string;
  readonly end: string;
  readonly actual: readonly AmountFields[];
  readonly budget: readonly AmountFields[];
  readonly difference: readonly AmountFields[];
  readonly percent: number | null;
};

/** The actual less the budget, per commodity, zeros left out. */
export function differenceOf({ actual, budget }: BudgetAmounts): readonly Amount[] {
  return addAmountLists(actual, budget.map(negateAmount));
}

export function budgetRows(
  summary: BudgetSummary,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalsMax: number,
): readonly (BudgetAccountReportRow | BudgetTotalReportRow)[] {
  const fieldsOf = (amounts: readonly Amount[]): readonly AmountFields[] =>
    amounts.map((amount) => rowFieldsOf(amount, styles, decimalsMax));
  return summary.blocks.flatMap((block) => {
    const dates = { begin: formatDate(block.begin), end: formatDate(block.end) };
    const columnsOf = (amounts: BudgetAmounts) => ({
      ...dates,
      actual: fieldsOf(amounts.actual),
      budget: fieldsOf(amounts.budget),
      difference: fieldsOf(differenceOf(amounts)),
      percent: budgetPercent(amounts.actual, amounts.budget),
    });
    return [
      ...block.lines.map((line): BudgetAccountReportRow => ({
        kind: "budget-account",
        account: line.account,
        depth: line.depth,
        ...columnsOf(line),
      })),
      { kind: "budget-total", ...columnsOf(block) } satisfies BudgetTotalReportRow,
    ];
  });
}

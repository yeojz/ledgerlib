import type { Amount, CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { addDays } from "../calendar-date/calendar-arithmetic.js";
import { formatDate } from "../calendar-date/format-date.js";
import { formatAmount } from "../amount/format-amount.js";
import { padStartToWidth } from "../text-width/text-width.js";
import { budgetPercent } from "./budget-percent.js";
import { differenceOf } from "./budget-rows.js";
import type { BudgetAmounts, BudgetBlock, BudgetSummary } from "./budget-summary.js";

const amountWidth = 12;
const percentWidth = 5;
const indent = "  ";
const separator = [
  "-".repeat(amountWidth),
  "-".repeat(amountWidth),
  "-".repeat(amountWidth),
  "-".repeat(percentWidth),
].join(" ");

function amountColumn(
  amounts: readonly Amount[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): readonly string[] {
  return amounts.length === 0
    ? ["0"]
    : amounts.map((amount) => formatAmount(amount, styles, decimalMark));
}

/** Ledger's percent column: `0` for nothing spent, blank where ledgerlib has no percent. */
function percentText(percent: number | null): string {
  if (percent === null) {
    return "";
  }
  return percent === 0 ? "0" : `${String(percent)}%`;
}

/**
 * The lines of one row, in ledger's default budget format: actual, budget and difference right-aligned in columns
 * of 12, a commodity a line, each column from the top; the percent and the label on the last line.
 */
function rowLines(
  amounts: BudgetAmounts,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  label: string | undefined,
): readonly string[] {
  const columns = [amounts.actual, amounts.budget, differenceOf(amounts)].map((column) =>
    amountColumn(column, styles, decimalMark),
  );
  const height = Math.max(...columns.map((column) => column.length));
  const lines: string[] = [];
  for (let line = 0; line < height; line += 1) {
    const cells = columns.map((column) => padStartToWidth(column[line] ?? "", amountWidth));
    if (line < height - 1) {
      lines.push(cells.join(" ").trimEnd());
      continue;
    }
    const percent = padStartToWidth(
      percentText(budgetPercent(amounts.actual, amounts.budget)),
      percentWidth,
    );
    lines.push(
      label === undefined
        ? `${cells.join(" ")} ${percent}`.trimEnd()
        : `${cells.join(" ")} ${percent}${indent}${label}`,
    );
  }
  return lines;
}

function blockLines(
  block: BudgetBlock,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): string[] {
  const lines = block.lines.flatMap((line) =>
    rowLines(line, styles, decimalMark, `${indent.repeat(line.depth)}${line.label}`),
  );
  // A lone account line needs no total to confirm it.
  if (block.lines.length > 1) {
    lines.push(separator, ...rowLines(block, styles, decimalMark, undefined));
  }
  return lines;
}

/**
 * Follows ledger 3's default budget format. With an interval, each interval's block is headed by its first and last
 * days and set apart by a blank line; an interval with nothing to show prints its heading alone.
 */
export function renderBudget(
  summary: BudgetSummary,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
  intervals: boolean,
): string {
  const blocks = summary.blocks.map((block) =>
    intervals
      ? [
          `${formatDate(block.begin)} - ${formatDate(addDays(block.end, -1))}`,
          ...blockLines(block, styles, decimalMark),
        ]
      : blockLines(block, styles, decimalMark),
  );
  return blocks.map((lines) => lines.map((line) => `${line}\n`).join("")).join("\n");
}

import type { Amount, CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { formatAmount } from "../amount/format-amount.js";
import { padStartToWidth } from "../text-width/text-width.js";
import type { AccountBalance, BalanceSummary } from "./summarise.js";

const amountWidth = 20;
const indent = "  ";
const separator = "-".repeat(amountWidth);

function amountColumn(
  amounts: readonly Amount[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): readonly string[] {
  if (amounts.length === 0) {
    return ["0"];
  }
  return amounts.map((amount) => formatAmount(amount, styles, decimalMark));
}

function renderLine(
  line: AccountBalance,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): string[] {
  const column = amountColumn(line.amounts, styles, decimalMark).map((text) =>
    padStartToWidth(text, amountWidth),
  );
  const last = column.length - 1;
  return column.map((text, index) =>
    index === last ? `${text}${indent}${indent.repeat(line.depth)}${line.label}` : text,
  );
}

/** Follows the default balance format of ledger 3: right-aligned amounts, label on the last amount line. */
export function renderBalance(
  summary: BalanceSummary,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): string {
  const rows = summary.accounts.flatMap((line) => renderLine(line, styles, decimalMark));
  // A lone account line needs no total to confirm it.
  if (summary.accounts.length > 1) {
    rows.push(
      separator,
      ...amountColumn(summary.total, styles, decimalMark).map((text) =>
        padStartToWidth(text, amountWidth),
      ),
    );
  }
  return rows.map((row) => `${row}\n`).join("");
}

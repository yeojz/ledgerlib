import type { CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { formatAmount } from "../amount/format-amount.js";
import { compareCodePoints } from "../collation/collation.js";
import { abbreviateAccount } from "../register/abbreviate.js";
import { addRationals, multiplyRationals, rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import { padEndToWidth, padStartToWidth } from "../text-width/text-width.js";
import type { Disposal, ExactAmount, Lot, LotUnitPrice } from "./lots-service.js";
import { formatDate } from "../calendar-date/format-date.js";
import { displayExact } from "../exact-display/exact-display.js";

export type LotsReport = {
  readonly lots: readonly Lot[];
  readonly disposals: readonly Disposal[];
};

type Styles = ReadonlyMap<string, CommodityStyle>;

const unknown = "unknown";
const noPrice = "none";
const dateWidth = 10;
const accountWidth = 20;
const quantityWidth = 12;
const moneyWidth = 14;
const lotPriceWidth = 18;
const indent = "  ";
// The disposal columns and their separators, so a total ends under the Gain column.
const disposalLineWidth = dateWidth + accountWidth + quantityWidth + dateWidth + 3 * moneyWidth + 6;

function displayOptional(value: ExactAmount | undefined, styles: Styles): string {
  return value === undefined ? unknown : displayExact(value, styles);
}

function displayLotPrice(price: LotUnitPrice | undefined, styles: Styles): string {
  if (price === undefined) {
    return noPrice;
  }
  const shown = displayExact({ commodity: price.commodity, quantity: price.perUnit }, styles);
  return price.fixated ? `${shown} fixated` : shown;
}

/** What the lot's open units cost: its quantity at its per-unit basis; undefined without a basis. */
export function costBasisOf(lot: Lot): ExactAmount | undefined {
  if (lot.basis === undefined) {
    return undefined;
  }
  return {
    commodity: lot.basis.commodity,
    quantity: multiplyRationals(rationalOfAmount(lot.quantity), lot.basis.perUnit),
  };
}

function row(cells: readonly string[]): string {
  return cells.join(" ").trimEnd();
}

function lotRow(lot: Lot, styles: Styles): string {
  return row([
    indent + padEndToWidth(formatDate(lot.date), dateWidth),
    padStartToWidth(formatAmount(lot.quantity, styles), quantityWidth),
    padStartToWidth(displayLotPrice(lot.price, styles), lotPriceWidth),
    padStartToWidth(displayOptional(costBasisOf(lot), styles), moneyWidth),
    lot.note ?? "",
  ]);
}

function lotHeader(): string {
  return row([
    indent + padEndToWidth("Lot date", dateWidth),
    padStartToWidth("Quantity", quantityWidth),
    padStartToWidth("Lot price", lotPriceWidth),
    padStartToWidth("Cost basis", moneyWidth),
    "Note",
  ]);
}

function disposalRow(disposal: Disposal, styles: Styles): string {
  return row([
    padEndToWidth(formatDate(disposal.date), dateWidth),
    padEndToWidth(abbreviateAccount(disposal.lot.account, accountWidth), accountWidth),
    padStartToWidth(formatAmount(disposal.quantity, styles), quantityWidth),
    padEndToWidth(formatDate(disposal.lot.date), dateWidth),
    padStartToWidth(displayOptional(disposal.proceeds, styles), moneyWidth),
    padStartToWidth(displayOptional(disposal.basis, styles), moneyWidth),
    padStartToWidth(displayOptional(disposal.gain, styles), moneyWidth),
  ]);
}

function disposalHeader(): string {
  return row([
    padEndToWidth("Date", dateWidth),
    padEndToWidth("Account", accountWidth),
    padStartToWidth("Quantity", quantityWidth),
    padEndToWidth("Lot date", dateWidth),
    padStartToWidth("Proceeds", moneyWidth),
    padStartToWidth("Basis", moneyWidth),
    padStartToWidth("Gain", moneyWidth),
  ]);
}

/** The gains of the disposals whose gain is known, summed per commodity in code-point order. */
export function realisedGainTotals(disposals: readonly Disposal[]): readonly ExactAmount[] {
  const totals = new Map<string, Rational>();
  for (const { gain } of disposals) {
    if (gain !== undefined) {
      const running = totals.get(gain.commodity);
      totals.set(
        gain.commodity,
        running === undefined ? gain.quantity : addRationals(running, gain.quantity),
      );
    }
  }
  return [...totals.entries()]
    .toSorted(([left], [right]) => compareCodePoints(left, right))
    .map(([commodity, quantity]) => ({ commodity, quantity }));
}

function renderGainTotals(disposals: readonly Disposal[], styles: Styles): readonly string[] {
  const totals = realisedGainTotals(disposals);
  const leftOut = disposals.filter((disposal) => disposal.gain === undefined).length;
  const lines =
    totals.length === 0
      ? [`${indent}No realised gain.`]
      : totals.map((total) => padStartToWidth(displayExact(total, styles), disposalLineWidth));
  const note =
    leftOut === 0
      ? []
      : [
          `${indent}Left out: ${leftOut} ${leftOut === 1 ? "disposal" : "disposals"} with an unknown gain.`,
        ];
  return ["Realised gain", ...lines, ...note];
}

function commoditiesOfExact(value: ExactAmount | undefined): readonly string[] {
  return value === undefined ? [] : [value.commodity];
}

function commoditiesOf(report: LotsReport): readonly string[] {
  return [
    ...report.lots.flatMap((lot) => [
      lot.commodity,
      ...(lot.price === undefined ? [] : [lot.price.commodity]),
      ...(lot.basis === undefined ? [] : [lot.basis.commodity]),
    ]),
    ...report.disposals.flatMap((disposal) => [
      disposal.quantity.commodity,
      ...commoditiesOfExact(disposal.proceeds),
      ...commoditiesOfExact(disposal.basis),
      ...commoditiesOfExact(disposal.gain),
    ]),
  ];
}

/** The styles the report is shown in: the journal's own, and a default for a commodity that has none. */
export function lotsStylesOf(report: LotsReport, styles: Styles, decimalMark: DecimalMark): Styles {
  return withDefaultStyles(styles, commoditiesOf(report), decimalMark);
}

/** How many rows a lots report gives: its open lots, its disposals, and the realised gain, always last. */
export function lotsRowCount(report: LotsReport): number {
  return report.lots.length + report.disposals.length + 1;
}

function linesOf(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}

const noOpenLots = ["Open lots", `${indent}No open lots.`];

/**
 * The text the row at `index` was rendered into, in styles `shown`: everything written since the
 * line of the row before it, so the rows' texts joined in order are the whole text. The
 * first open lot of a group carries the group's heading and column header, and the first of all
 * the section's title; the first disposal the blank line and the section's title and header; and
 * the realised gain the blank line and its section. A section with no rows goes with the next row.
 */
export function lotsRowText(report: LotsReport, shown: Styles, index: number): string {
  const { lots, disposals } = report;
  if (index < lots.length) {
    const lot = lots[index];
    if (lot === undefined) {
      return "";
    }
    const before = lots[index - 1];
    const opensGroup =
      before === undefined || before.account !== lot.account || before.commodity !== lot.commodity;
    return linesOf([
      ...(index === 0 ? ["Open lots"] : []),
      ...(opensGroup ? [`${lot.account}  ${lot.commodity}`, lotHeader()] : []),
      lotRow(lot, shown),
    ]);
  }
  const place = index - lots.length;
  const disposal = disposals[place];
  const openLots = lots.length === 0 ? linesOf(noOpenLots) : "";
  if (disposal !== undefined) {
    const line = linesOf([disposalRow(disposal, shown)]);
    return place === 0 ? `${openLots}\n${linesOf(["Disposals", disposalHeader()])}${line}` : line;
  }
  const noDisposals =
    disposals.length === 0 ? `\n${linesOf(["Disposals", `${indent}No disposals.`])}` : "";
  // The open lots' empty section goes with the first disposal when there is one, so only a report without either gives it here.
  const firstRow = disposals.length === 0 ? openLots : "";
  return `${firstRow}${noDisposals}\n${linesOf(renderGainTotals(disposals, shown))}`;
}

/** ledgerlib's own layout; ledger has no report for lots. Amounts are rounded only here, to their commodity's display precision. */
export function renderLots(report: LotsReport, styles: Styles, decimalMark: DecimalMark): string {
  const shown = lotsStylesOf(report, styles, decimalMark);
  return Array.from({ length: lotsRowCount(report) }, (_, index) =>
    lotsRowText(report, shown, index),
  ).join("");
}

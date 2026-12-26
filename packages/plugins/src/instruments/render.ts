import type { CalendarDate, CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { formatDate } from "../calendar-date/format-date.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { displayExact } from "../exact-display/exact-display.js";
import { displayWidth, padEndToWidth, padStartToWidth } from "../text-width/text-width.js";
import type { PlacementStatement } from "./instruments-service.js";

export type InstrumentsReport = {
  readonly asOf: CalendarDate;
  /** In the order to show them: by maturity date. */
  readonly statements: readonly PlacementStatement[];
};

type Styles = ReadonlyMap<string, CommodityStyle>;

type Alignment = "left" | "right";

type Column = { readonly header: string; readonly alignment: Alignment };

const columnGap = "  ";

const openColumns: readonly Column[] = [
  { header: "Matures", alignment: "left" },
  { header: "Account", alignment: "left" },
  { header: "Kind", alignment: "left" },
  { header: "Started", alignment: "left" },
  { header: "Principal", alignment: "right" },
  { header: "Accrued", alignment: "right" },
  { header: "Value", alignment: "right" },
  { header: "At maturity", alignment: "right" },
  { header: "Earned", alignment: "right" },
];

const closedColumns: readonly Column[] = [
  { header: "Closed", alignment: "left" },
  { header: "Account", alignment: "left" },
  { header: "Kind", alignment: "left" },
  { header: "Started", alignment: "left" },
  { header: "Earned", alignment: "right" },
];

function widthOfColumn(
  columns: readonly Column[],
  rows: readonly (readonly string[])[],
  at: number,
): number {
  let width = displayWidth(columns[at]?.header ?? "");
  for (const cells of rows) {
    width = Math.max(width, displayWidth(cells[at] ?? ""));
  }
  return width;
}

function formatLine(
  columns: readonly Column[],
  widths: readonly number[],
  cells: readonly string[],
): string {
  return columns
    .map((column, at) => {
      const width = widths[at] ?? 0;
      const cell = cells[at] ?? "";
      return column.alignment === "left"
        ? padEndToWidth(cell, width)
        : padStartToWidth(cell, width);
    })
    .join(columnGap)
    .trimEnd();
}

function formatTable(
  columns: readonly Column[],
  rows: readonly (readonly string[])[],
): readonly string[] {
  const widths = columns.map((_, at) => widthOfColumn(columns, rows, at));
  const header = columns.map((column) => column.header);
  return [header, ...rows].map((cells) => formatLine(columns, widths, cells));
}

function openRow(statement: PlacementStatement, styles: Styles): readonly string[] {
  const { placement } = statement;
  return [
    formatDate(placement.terms.maturity),
    placement.account,
    placement.terms.kind,
    formatDate(placement.lot.date),
    displayExact(statement.principal, styles),
    displayExact(statement.accrued, styles),
    displayExact(statement.value, styles),
    displayExact(statement.maturityValue, styles),
    displayExact(statement.earned, styles),
  ];
}

function closedRow(
  statement: PlacementStatement,
  closedOn: CalendarDate,
  styles: Styles,
): readonly string[] {
  const { placement } = statement;
  return [
    formatDate(closedOn),
    placement.account,
    placement.terms.kind,
    formatDate(placement.lot.date),
    displayExact(statement.earned, styles),
  ];
}

function renderOpen(statements: readonly PlacementStatement[], styles: Styles): readonly string[] {
  if (statements.length === 0) {
    return [];
  }
  const rows = statements.map((statement) => openRow(statement, styles));
  return ["Open", ...formatTable(openColumns, rows)];
}

function renderClosed(
  statements: readonly PlacementStatement[],
  styles: Styles,
): readonly string[] {
  const rows = statements.flatMap((statement) =>
    statement.closedOn === undefined ? [] : [closedRow(statement, statement.closedOn, styles)],
  );
  return rows.length === 0 ? [] : ["Closed", ...formatTable(closedColumns, rows)];
}

function moneyCommodities(statement: PlacementStatement): readonly string[] {
  return [
    statement.principal.commodity,
    statement.accrued.commodity,
    statement.value.commodity,
    statement.maturityValue.commodity,
    statement.earned.commodity,
  ];
}

/** The styles the report is shown in: the journal's own, and a default for a commodity that has none. */
export function instrumentsStylesOf(
  report: InstrumentsReport,
  styles: Styles,
  decimalMark: DecimalMark,
): Styles {
  return withDefaultStyles(styles, report.statements.flatMap(moneyCommodities), decimalMark);
}

/** ledgerlib's own layout; ledger has no report for instruments. Amounts are rounded only here, to their commodity's display precision. */
export function renderInstruments(
  report: InstrumentsReport,
  styles: Styles,
  decimalMark: DecimalMark,
): string {
  const shown = instrumentsStylesOf(report, styles, decimalMark);
  const heading = `Instruments as of ${formatDate(report.asOf)}`;
  const open = renderOpen(
    report.statements.filter((statement) => statement.closedOn === undefined),
    shown,
  );
  const closed = renderClosed(report.statements, shown);
  const sections = [open, closed].filter((section) => section.length > 0);
  const body = sections.length === 0 ? [["No placements to show."]] : sections;
  return [[heading], ...body]
    .map((section) => section.map((line) => `${line}\n`).join(""))
    .join("\n");
}

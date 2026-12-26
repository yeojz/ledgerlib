import type { CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { formatDate } from "../calendar-date/format-date.js";
import { exactRowFieldsOf, rowFieldsOf } from "../report-rows/amount-fields.js";
import type { AmountFields } from "../report-rows/amount-fields.js";
import { transactionOfPosting } from "../report-rows/row-uuid.js";
import type { UuidReader } from "../report-rows/row-uuid.js";
import type { InstrumentKind } from "./instrument-terms.js";
import type { PlacementStatement } from "./instruments-service.js";
import { instrumentsStylesOf } from "./render.js";
import type { InstrumentsReport } from "./render.js";

/** The date the instruments report's placements are reported at, its first row. */
export type AsOfReportRow = { readonly kind: "as-of"; readonly date: string };

/**
 * A placement as plain data: its account, its instrument's kind and maturity, its date, the date
 * it closed or null while it is open, its open units, its amounts as the report states them, and
 * the uuid of the transaction that opened it.
 */
export type PlacementReportRow = {
  readonly kind: "placement";
  readonly account: string;
  readonly instrument: InstrumentKind;
  readonly maturity: string;
  readonly date: string;
  readonly closedOn: string | null;
  readonly quantity: AmountFields;
  readonly principal: AmountFields;
  readonly accrued: AmountFields;
  readonly value: AmountFields;
  readonly maturityValue: AmountFields;
  readonly earned: AmountFields;
  readonly uuid: string | null;
};

export type InstrumentsReportRow = AsOfReportRow | PlacementReportRow;

type Styles = ReadonlyMap<string, CommodityStyle>;

function placementRow(
  statement: PlacementStatement,
  styles: Styles,
  uuidOf: UuidReader,
  decimalsMax: number,
): PlacementReportRow {
  const { placement } = statement;
  const money = (value: PlacementStatement["principal"]): AmountFields =>
    exactRowFieldsOf(value, styles, decimalsMax);
  return {
    kind: "placement",
    account: placement.account,
    instrument: placement.terms.kind,
    maturity: formatDate(placement.terms.maturity),
    date: formatDate(placement.lot.date),
    closedOn: statement.closedOn === undefined ? null : formatDate(statement.closedOn),
    quantity: rowFieldsOf(statement.openQuantity, styles, decimalsMax),
    principal: money(statement.principal),
    accrued: money(statement.accrued),
    value: money(statement.value),
    maturityValue: money(statement.maturityValue),
    earned: money(statement.earned),
    uuid: uuidOf(transactionOfPosting(placement.lot.acquiredBy)) ?? null,
  };
}

/**
 * The instruments report's rows: the date it reports at, then each placement as its
 * text shows them, the open ones by maturity, then the closed ones. Each amount is carried under
 * the decimals cap, in the styles the text uses. A placement names its transaction by uuid alone;
 * the transactions listing says where that transaction is.
 */
export function instrumentsReportRows(
  report: InstrumentsReport,
  styles: Styles,
  decimalMark: DecimalMark,
  uuidOf: UuidReader,
  decimalsMax: number,
): readonly InstrumentsReportRow[] {
  const shown = instrumentsStylesOf(report, styles, decimalMark);
  const open = report.statements.filter((statement) => statement.closedOn === undefined);
  const closed = report.statements.filter((statement) => statement.closedOn !== undefined);
  return [
    { kind: "as-of", date: formatDate(report.asOf) },
    ...[...open, ...closed].map((statement) => placementRow(statement, shown, uuidOf, decimalsMax)),
  ];
}

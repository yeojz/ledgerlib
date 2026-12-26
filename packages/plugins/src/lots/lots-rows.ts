import type { CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { formatDate } from "../calendar-date/format-date.js";
import { exactRowFieldsOf, rowFieldsOf } from "../report-rows/amount-fields.js";
import type { AmountFields } from "../report-rows/amount-fields.js";
import { transactionOfPosting } from "../report-rows/row-uuid.js";
import type { UuidReader } from "../report-rows/row-uuid.js";
import type { Disposal, ExactAmount, Lot, LotUnitPrice } from "./lots-service.js";
import { costBasisOf, lotsRowCount, lotsStylesOf, realisedGainTotals } from "./render.js";
import type { LotsReport } from "./render.js";

/** A lot price as plain data: the price written as a lot price or a cost, else the unit cost, and whether it is fixated. */
export type LotPriceFields = AmountFields & { readonly fixated: boolean };

/** The lot a row names: its date, lot price and note, with the uuid of the transaction that opened it. */
export type LotReferenceFields = {
  readonly date: string;
  readonly price: LotPriceFields | null;
  readonly note: string | null;
  readonly uuid: string | null;
};

/** An open lot, as plain data: its account, commodity, open quantity and the cost basis of the open units, with the lot it is and the uuid of the transaction that opened it. */
export type LotReportRow = {
  readonly kind: "lot";
  readonly account: string;
  readonly commodity: string;
  readonly quantity: AmountFields;
  readonly price: LotPriceFields | null;
  readonly basis: AmountFields | null;
  readonly date: string;
  readonly note: string | null;
  readonly uuid: string | null;
};

/** A disposal, as plain data, with the uuid of the transaction that closed the lot, and the lot it closed. Null stands for a value that is unknown. */
export type DisposalReportRow = {
  readonly kind: "disposal";
  readonly date: string;
  readonly account: string;
  readonly commodity: string;
  readonly quantity: AmountFields;
  readonly proceeds: AmountFields | null;
  readonly basis: AmountFields | null;
  readonly gain: AmountFields | null;
  readonly lot: LotReferenceFields;
  readonly uuid: string | null;
};

/** The known realised gains per commodity, in code-point order, and how many disposals were left out because their gain is unknown. */
export type RealisedGainReportRow = {
  readonly kind: "realised-gain";
  readonly amounts: readonly AmountFields[];
  readonly disposalsLeftOut: number;
};

export type LotsReportRow = LotReportRow | DisposalReportRow | RealisedGainReportRow;

type Styles = ReadonlyMap<string, CommodityStyle>;

type RowReading = {
  readonly styles: Styles;
  readonly uuidOf: UuidReader;
  readonly decimalsMax: number;
};

function exactFields(value: ExactAmount | undefined, reading: RowReading): AmountFields | null {
  return value === undefined ? null : exactRowFieldsOf(value, reading.styles, reading.decimalsMax);
}

function priceFields(price: LotUnitPrice | undefined, reading: RowReading): LotPriceFields | null {
  if (price === undefined) {
    return null;
  }
  const fields = exactRowFieldsOf(
    { commodity: price.commodity, quantity: price.perUnit },
    reading.styles,
    reading.decimalsMax,
  );
  return { ...fields, fixated: price.fixated };
}

function referenceOf(lot: Lot, reading: RowReading): LotReferenceFields {
  return {
    date: formatDate(lot.date),
    price: priceFields(lot.price, reading),
    note: lot.note ?? null,
    uuid: reading.uuidOf(transactionOfPosting(lot.acquiredBy)) ?? null,
  };
}

function lotRow(lot: Lot, reading: RowReading): LotReportRow {
  const { date, price, note, uuid } = referenceOf(lot, reading);
  return {
    kind: "lot",
    account: lot.account,
    commodity: lot.commodity,
    quantity: rowFieldsOf(lot.quantity, reading.styles, reading.decimalsMax),
    price,
    basis: exactFields(costBasisOf(lot), reading),
    date,
    note,
    uuid,
  };
}

function disposalRow(disposal: Disposal, reading: RowReading): DisposalReportRow {
  return {
    kind: "disposal",
    date: formatDate(disposal.date),
    account: disposal.lot.account,
    commodity: disposal.quantity.commodity,
    quantity: rowFieldsOf(disposal.quantity, reading.styles, reading.decimalsMax),
    proceeds: exactFields(disposal.proceeds, reading),
    basis: exactFields(disposal.basis, reading),
    gain: exactFields(disposal.gain, reading),
    lot: referenceOf(disposal.lot, reading),
    uuid: reading.uuidOf(transactionOfPosting(disposal.posting)) ?? null,
  };
}

function realisedGainRow(report: LotsReport, reading: RowReading): RealisedGainReportRow {
  return {
    kind: "realised-gain",
    amounts: realisedGainTotals(report.disposals).map((total) =>
      exactRowFieldsOf(total, reading.styles, reading.decimalsMax),
    ),
    disposalsLeftOut: report.disposals.filter((disposal) => disposal.gain === undefined).length,
  };
}

/**
 * The rows `start` up to and not including `end` of the lots report, in styles `shown`, which are
 * the whole report's, as `lotsStylesOf` gives them, so a page's amounts read as the whole report's
 * do.
 */
export function lotsPageRows(
  report: LotsReport,
  shown: Styles,
  uuidOf: UuidReader,
  decimalsMax: number,
  span: { readonly start: number; readonly end: number },
): readonly LotsReportRow[] {
  const reading: RowReading = { styles: shown, uuidOf, decimalsMax };
  const rows: LotsReportRow[] = [];
  const { lots, disposals } = report;
  for (let index = span.start; index < span.end; index += 1) {
    const lot = lots[index];
    const disposal = disposals[index - lots.length];
    if (lot !== undefined) {
      rows.push(lotRow(lot, reading));
    } else if (disposal !== undefined) {
      rows.push(disposalRow(disposal, reading));
    } else {
      rows.push(realisedGainRow(report, reading));
    }
  }
  return rows;
}

/**
 * The lots report's rows, from the values its text shows: the open lots in the order
 * the text lists them, the disposals in journal order, then the realised gain, always last. Each
 * amount is carried under the decimals cap, in the styles the text uses. A row names its
 * transaction by uuid alone; the transactions listing says where that transaction is.
 */
export function lotsReportRows(
  report: LotsReport,
  styles: Styles,
  decimalMark: DecimalMark,
  uuidOf: UuidReader,
  decimalsMax: number,
): readonly LotsReportRow[] {
  return lotsPageRows(report, lotsStylesOf(report, styles, decimalMark), uuidOf, decimalsMax, {
    start: 0,
    end: lotsRowCount(report),
  });
}

import type {
  AMOUNT_STYLE,
  BRANCH_KIND,
  NONE,
  POSTING_FLAG,
  TOKEN_KIND,
  amountOfRow,
  columnsOf,
  commentFieldsOfRow,
  metadataOfRow,
  packDate,
  priceFieldsOfRow,
  pricedCommodityOfRow,
  textOfRow,
  unpackDate,
  viewsOf,
} from "./columns.js";

/**
 * What `@ledgerlib/core/columns` exports at run time, as the `columns` group of the API the
 * command-line tool hands a plugin factory. A plugin that reads it names this type from that
 * unstable subpath, as in `(ledgerlib: Ledgerlib & { readonly columns: Columns })`, and an exact
 * version of the core as its peer range.
 */
export type Columns = {
  readonly AMOUNT_STYLE: typeof AMOUNT_STYLE;
  readonly BRANCH_KIND: typeof BRANCH_KIND;
  readonly NONE: typeof NONE;
  readonly POSTING_FLAG: typeof POSTING_FLAG;
  readonly TOKEN_KIND: typeof TOKEN_KIND;
  readonly amountOfRow: typeof amountOfRow;
  readonly columnsOf: typeof columnsOf;
  readonly commentFieldsOfRow: typeof commentFieldsOfRow;
  readonly metadataOfRow: typeof metadataOfRow;
  readonly packDate: typeof packDate;
  readonly priceFieldsOfRow: typeof priceFieldsOfRow;
  readonly pricedCommodityOfRow: typeof pricedCommodityOfRow;
  readonly textOfRow: typeof textOfRow;
  readonly unpackDate: typeof unpackDate;
  readonly viewsOf: typeof viewsOf;
};

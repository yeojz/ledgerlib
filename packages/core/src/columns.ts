/**
 * The layout of a journal's tables, for built-in plugins whose passes are hot. Views,
 * from `@ledgerlib/core`, are the compatible API; this layout, its row numbers, flag bits and
 * exact-quantity table, may change in any release, so a plugin that imports it pins an exact
 * version of the core. Quantities held as doubles are exact only while they are safe integers:
 * arithmetic on them checks every product, scaling and sum and redoes the transaction with
 * bigints when one is not.
 */
export { columnsOf } from "./tables/journal-tables.js";
export { commentFieldsOfRow, metadataOfRow } from "./tables/comment-rows.js";
export type { CommentRowFields } from "./tables/comment-rows.js";
export { viewsOf } from "./tables/views-of.js";
export type { TableViews } from "./tables/views-of.js";
export { amountOfRow, priceFieldsOfRow, pricedCommodityOfRow } from "./tables/price-rows.js";
export type { PriceRowFields } from "./tables/price-rows.js";
export {
  AMOUNT_STYLE,
  NONE,
  POSTING_FLAG,
  packDate,
  textOfRow,
  unpackDate,
} from "./tables/table-columns.js";
export type { TableColumns } from "./tables/table-columns.js";
export { BRANCH_KIND, TOKEN_KIND } from "./tables/row-kinds.js";
export type { BranchKind } from "./tables/row-kinds.js";
export type { TokenKind } from "./tables/row-kinds.js";
export type { TreeTable } from "./tables/tree-table.js";

export type { Columns } from "./columns-type.js";

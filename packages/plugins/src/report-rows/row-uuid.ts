import type { PostingView, TransactionView } from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";

/** The transaction a posting belongs to, whose uuid a row from that posting carries. */
export function transactionOfPosting(posting: PostingView): TransactionView {
  const row = columnsOf(posting.tables).postings.transaction[posting.row];
  if (row === undefined) {
    throw new RangeError(`Posting ${posting.row} has no transaction.`);
  }
  const views = viewsOf(posting.tables);
  return views.transaction(row);
}

/** Reads a transaction's uuid, or none when the uuid plugin is not loaded. */
export type UuidReader = (transaction: TransactionView) => string | undefined;

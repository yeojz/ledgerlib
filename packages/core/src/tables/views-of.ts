import { assertCommentRow } from "./comment-rows.js";
import { columnsOf } from "./journal-tables.js";
import type { JournalTables } from "./journal-tables.js";
import type { TableColumns } from "./table-columns.js";
import { CommentView, PostingView, TransactionView } from "./views.js";

/**
 * The views of one journal's rows, one function per kind of row. Each makes a new view
 * on every call and throws a `RangeError` for a row its table does not have. A hot pass walks a
 * table's rows and makes the view of only the rows it hands on; reading `tables.transactions`
 * instead makes and keeps a view of every transaction.
 */
export type TableViews = {
  /** The view of row `row` of the transactions table. */
  readonly transaction: (row: number) => TransactionView;
  /** The view of row `row` of the postings table, with no view of its transaction. */
  readonly posting: (row: number) => PostingView;
  /**
   * The view of tree row `row`, which must be a comment's branch row: a comment has no table of its
   * own, so a plugin that keeps a comment's row reads it back without listing its owner's comments.
   */
  readonly comment: (row: number) => CommentView;
};

const made = new WeakMap<JournalTables, TableViews>();

function assertTableRow(name: string, count: number, row: number): void {
  if (!Number.isInteger(row) || row < 0 || row >= count) {
    throw new RangeError(
      `Row ${String(row)} is not a row of the ${name} table, which has ${String(count)} ${count === 1 ? "row" : "rows"}`,
    );
  }
}

function tableViewsOf(tables: JournalTables, columns: TableColumns): TableViews {
  return Object.freeze({
    transaction: (row: number): TransactionView => {
      assertTableRow("transactions", columns.transactions.count, row);
      return new TransactionView(tables, columns, row);
    },
    posting: (row: number): PostingView => {
      assertTableRow("postings", columns.postings.count, row);
      return new PostingView(tables, columns, row);
    },
    comment: (row: number): CommentView => {
      assertCommentRow(columns, row);
      return new CommentView(tables, columns, row);
    },
  });
}

/** The views of a journal's rows, the same frozen object on every call for one journal's tables. */
export function viewsOf(tables: JournalTables): TableViews {
  let views = made.get(tables);
  if (views === undefined) {
    views = tableViewsOf(tables, columnsOf(tables));
    made.set(tables, views);
  }
  return views;
}

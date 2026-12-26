import { journalTablesKey } from "@ledgerlib/core";
import type { Report } from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { pageSpanOf } from "../report-rows/report-page.js";
import { transactionRowOf, type TransactionRow } from "./transaction-rows.js";
import { transactionUuidsKey } from "./uuid-service.js";

const noArgumentsMessage = (argument: string): string =>
  `The transactions report takes no arguments, but got "${argument}". Remove it.`;

/**
 * One line per transaction, from its row: the line it starts on, its date, payee and uuid, and what its fields cannot hold.
 * A transaction in a part other than the top part, whose address is `top`, names its part before the line.
 */
export function renderTransactionRows(rows: readonly TransactionRow[], top?: string): string {
  return rows
    .map((row) => {
      const uuid = row.uuid ?? "(no uuid)";
      const beyond =
        row.beyondFields.length === 0 ? "" : `  [also: ${row.beyondFields.join(", ")}]`;
      const part = row.address === undefined || row.address === top ? "" : `${row.address} `;
      return `${part}line ${row.line}  ${row.date}  ${row.payee}  ${uuid}${beyond}\n`;
    })
    .join("");
}

/** Lists the focus journal's transactions, or with a page the transactions of that page and how many there are in all. */
export const transactionsReport: Report = ({ args, use, page }) => {
  const [unexpected] = args;
  if (unexpected !== undefined) {
    throw new ReportArgsError(noArgumentsMessage(unexpected));
  }
  const { uuidOf, identityCommentOf } = use(transactionUuidsKey);
  const tables = use(journalTablesKey);
  const rowCount = columnsOf(tables).transactions.count;
  // Each row is made from its transaction's row, so a page makes the rows it gives and no other.
  const { start, end } =
    page === undefined ? { start: 0, end: rowCount } : pageSpanOf(rowCount, page);
  const views = viewsOf(tables);
  const rows = Array.from({ length: end - start }, (_, index) => {
    const transaction = views.transaction(start + index);
    return transactionRowOf({
      transaction,
      uuid: uuidOf(transaction),
      identity: identityCommentOf(transaction),
    });
  });
  const text = renderTransactionRows(rows, tables.readings[0]?.address);
  return page === undefined ? { text, rows } : { text, rows, rowCount };
};

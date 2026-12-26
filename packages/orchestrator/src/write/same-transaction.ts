import { parseCalendarDate, type JournalTables } from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";
import type { TransactionRow } from "@ledgerlib/plugins";
import { isUuidTag, tagsOfComment, transactionRowOf } from "@ledgerlib/plugins/internal";
import type { AmountFields, TransactionFields } from "../types.js";

/**
 * The row of the transaction whose last uuid tag holds `uuid`, read straight from the tables so that no plugin need be
 * loaded. It walks the transactions table's rows, so the tables keep no view of every transaction.
 */
export function transactionRowFor({
  tables,
  uuid,
}: {
  tables: JournalTables;
  uuid: string;
}): TransactionRow | undefined {
  const views = viewsOf(tables);
  const { count } = columnsOf(tables).transactions;
  for (let row = 0; row < count; row += 1) {
    const transaction = views.transaction(row);
    const holding = transaction.comments.filter((comment) =>
      tagsOfComment(comment).some(isUuidTag),
    );
    const identity = holding.at(-1);
    const last = identity === undefined ? undefined : tagsOfComment(identity).findLast(isUuidTag);
    if (last?.value === uuid) {
      return transactionRowOf({ transaction, uuid, identity });
    }
  }
  return undefined;
}

function scaleOf(quantity: string): number {
  return quantity.split(".")[1]?.length ?? 0;
}

function scaled(quantity: string, scale: number): bigint {
  const [whole = "", fraction = ""] = quantity.replace("-", "").split(".");
  const digits = BigInt(`${whole}${fraction.padEnd(scale, "0")}`);
  return quantity.startsWith("-") ? -digits : digits;
}

// Two quantities are the same number when one, scaled to the other's decimals, is equal: 10 and 10.00 are one amount.
function sameQuantity(a: string, b: string): boolean {
  const scale = Math.max(scaleOf(a), scaleOf(b));
  return scaled(a, scale) === scaled(b, scale);
}

function sameAmount(given: AmountFields | undefined, read: AmountFields | undefined): boolean {
  if (given === undefined || read === undefined) {
    return given === read;
  }
  return given.commodity === read.commodity && sameQuantity(given.quantity, read.quantity);
}

/**
 * Whether a transaction already in the journal is the one a write's fields describe: the same date,
 * status, code, payee and note, and the same postings in order, each with its account, amount and
 * note, quantities compared as numbers. A transaction holding more than its fields can say, such as
 * a cost or a tag, is never the same.
 */
export function isSameTransaction({
  fields,
  row,
}: {
  fields: TransactionFields;
  row: TransactionRow;
}): boolean {
  const date = parseCalendarDate(fields.date);
  const rowDate = parseCalendarDate(row.date);
  return (
    row.beyondFields.length === 0 &&
    date !== undefined &&
    rowDate !== undefined &&
    date.year === rowDate.year &&
    date.month === rowDate.month &&
    date.day === rowDate.day &&
    fields.status === row.status &&
    fields.code === row.code &&
    fields.payee === row.payee &&
    fields.note === row.note &&
    fields.postings.length === row.postings.length &&
    fields.postings.every((posting, position) => {
      const read = row.postings[position];
      return (
        read !== undefined &&
        posting.account === read.account &&
        sameAmount(posting.amount, read.amount) &&
        posting.note === read.note
      );
    })
  );
}

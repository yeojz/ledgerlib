import type { JournalTables, TransactionView } from "@ledgerlib/core";
import { NONE, columnsOf, commentFieldsOfRow, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { lineEndingOf } from "../source-text/line-ending.js";
import { tagsOfComment } from "../tags/tags.js";
import { readClientUuid } from "./transaction-rows.js";
import { isUuidTag, uuidCommentAfter } from "./uuid-comments.js";

const defaultIndent = "    ";

// A uuid tag in any form the reader finds, including one ledgerlib does not read, is for the user to fix first, so adding a line beside it would leave ledger and ledgerlib disagreeing.
// Only a comment that mentions the word can hold a uuid tag, and each such comment is decoded once from its row.
function hasUuid(columns: TableColumns, transaction: number): boolean {
  const owner = columns.transactions.row[transaction] ?? 0;
  for (
    let row = uuidCommentAfter(columns, owner, owner);
    row !== NONE;
    row = uuidCommentAfter(columns, owner, row)
  ) {
    if (tagsOfComment(commentFieldsOfRow(columns, row)).some(isUuidTag)) {
      return true;
    }
  }
  return false;
}

function indentOf(transaction: TransactionView, headerEnd: number): string {
  const firstLine = transaction.text.slice(headerEnd - transaction.start);
  const indent = /^[ \t]+/.exec(firstLine);
  return indent === null ? defaultIndent : indent[0];
}

// A header ending the file has no line ending of its own, so the journal's first one keeps the file consistent, and the note goes on a new line that ends the file.
function headerBreak(
  transaction: TransactionView,
  journalText: string,
): { readonly end: number; readonly ending: string; readonly missing: boolean } {
  const newline = transaction.text.indexOf("\n");
  if (newline === -1) {
    return { end: transaction.end, ending: lineEndingOf(journalText), missing: true };
  }
  return {
    end: transaction.start + newline + 1,
    ending: lineEndingOf(transaction.text),
    missing: false,
  };
}

// The uuids a host makes follow the rule a caller's uuid does, so a uuid that would not read back as itself is a fault in the host, refused before anything is written.
function checkedUuid(newUuid: () => string): string {
  const read = readClientUuid(newUuid());
  if (!read.ok) {
    throw new Error(`The uuid made for a transaction is refused: ${read.issue}`);
  }
  return read.uuid;
}

/** The journal's text with a uuid line added under every transaction that has no uuid tag in any form. Throws when `newUuid` gives a uuid that would not read back as itself. */
export function assignUuids(tables: JournalTables, newUuid: () => string): string {
  const text = tables.source;
  const columns = columnsOf(tables);
  const views = viewsOf(tables);
  const pieces: string[] = [];
  let copiedTo = 0;
  for (let row = 0; row < columns.transactions.count; row += 1) {
    if (hasUuid(columns, row)) {
      continue;
    }
    const transaction = views.transaction(row);
    const { end, ending, missing } = headerBreak(transaction, text);
    // Ledger's manual and its convert command write the key as UUID, and --pedantic matches a tag declaration by case.
    const note = `${indentOf(transaction, end)}; UUID: ${checkedUuid(newUuid)}`;
    pieces.push(text.slice(copiedTo, end));
    pieces.push(missing ? `${ending}${note}` : `${note}${ending}`);
    copiedTo = end;
  }
  pieces.push(text.slice(copiedTo));
  return pieces.join("");
}

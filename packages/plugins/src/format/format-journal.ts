import type { JournalTables } from "@ledgerlib/core";
import { columnsOf, BRANCH_KIND, NONE, TOKEN_KIND, textOfRow } from "@ledgerlib/core/columns";
import type { TableColumns, TreeTable } from "@ledgerlib/core/columns";
import { displayWidth } from "../text-width/text-width.js";
import type { FormatStyle } from "./format-style.js";

// Ledger ends an account at two spaces or a tab, and reads one space as part of the account's name.
const narrowestAmountGap = 2;

/** The blanks before each posting and note line of a transaction. */
export function lineIndentOf(style: FormatStyle): string {
  return " ".repeat(style.indent);
}

/** The blanks between a posting's account and its amount: `lead` is the line up to the end of the account. The amount ends at the style's column, or follows after two spaces, and never comes closer than two. */
export function amountGapOf(style: FormatStyle, lead: string, amount: string): string {
  const fill =
    style.amountColumn === undefined
      ? narrowestAmountGap
      : style.amountColumn - displayWidth(lead) - displayWidth(amount);
  return " ".repeat(Math.max(fill, narrowestAmountGap));
}

// Branch kinds are numbered after every token kind, so a row below the first of them is a token.
const firstBranchKind = BRANCH_KIND.journal;

/** The first token row after `row` and before `end`, or `end`: branch rows are skipped, so lines split on tokens only. */
function nextTokenRow(tree: TreeTable, row: number, end: number): number {
  let next = row + 1;
  while (next < end && (tree.kind[next] ?? 0) >= firstBranchKind) {
    next += 1;
  }
  return next;
}

/** The tree row of posting `posting`'s own amount branch row, or `NONE` for an elided posting. */
function amountRowOf(
  columns: TableColumns,
  postings: TableColumns["postings"],
  posting: number,
): number {
  const amount = postings.amount[posting] ?? NONE;
  return amount === NONE ? NONE : (columns.amounts.row[amount] ?? NONE);
}

const isHeaderMark = (kind: number | undefined): boolean =>
  kind === TOKEN_KIND.date || kind === TOKEN_KIND.status || kind === TOKEN_KIND.code;
const isHeaderWord = (kind: number | undefined): boolean =>
  kind === TOKEN_KIND.status || kind === TOKEN_KIND.code || kind === TOKEN_KIND.payee;

/**
 * The entry at tree row `row`, a transaction or a periodic transaction whose postings are rows
 * `firstPosting` to `lastPosting` of `postings`, laid out in the style. Its token rows are walked
 * in order, and a cursor over its postings' amount branch rows, which only increase, finds the
 * blanks before each posting's own amount: the whitespace row just before that branch row. The
 * print report lays out each transaction it prints with it.
 */
export function formatPostingEntry(
  columns: TableColumns,
  postings: TableColumns["postings"],
  firstPosting: number,
  lastPosting: number,
  row: number,
  style: FormatStyle,
): string {
  const { tree } = columns;
  const end = tree.next[row] ?? row;
  let posting = firstPosting;
  let amount = posting < lastPosting ? amountRowOf(columns, postings, posting) : NONE;
  let text = "";
  let line = "";
  let header = true;
  // The token before this one on its line, or `NONE` at a line's start.
  let previous = NONE;
  for (let token = nextTokenRow(tree, row, end); token < end;) {
    const after = nextTokenRow(tree, token, end);
    const kind = tree.kind[token];
    if (kind !== TOKEN_KIND.whitespace) {
      line += textOfRow(columns, token);
    } else if (previous === NONE) {
      // Only a posting or note line starts with blanks: a header starts with its date or `~`.
      line += lineIndentOf(style);
    } else if (after === end || tree.kind[after] === TOKEN_KIND.newline) {
      // Blanks at the end of a line carry nothing ledger reads.
    } else if (header) {
      const separatesHeaderWords =
        isHeaderMark(tree.kind[previous]) && isHeaderWord(tree.kind[after]);
      line += separatesHeaderWords ? " " : textOfRow(columns, token);
    } else {
      while ((amount === NONE || amount <= token) && posting < lastPosting) {
        posting += 1;
        amount = posting < lastPosting ? amountRowOf(columns, postings, posting) : NONE;
      }
      if (amount === token + 1) {
        line += amountGapOf(style, line, textOfRow(columns, amount));
      } else {
        line += textOfRow(columns, token);
      }
    }
    if (kind === TOKEN_KIND.newline) {
      text += line;
      line = "";
      header = false;
      previous = NONE;
    } else {
      previous = token;
    }
    token = after;
  }
  return text + line;
}

/**
 * The journal's text with its formatter style applied. Only blanks ledger does not read change: the indent of
 * posting and note lines, the gap before a posting amount, the blanks between a header's date, status, code and
 * payee, blanks ending those lines, and runs of blank lines between entries, which shrink to one. A periodic
 * transaction is laid out as a transaction, its header keeping the blanks after its `~`. Every token's text is
 * kept, and every entry other than a transaction or periodic transaction is kept byte for byte.
 */
export function formatJournal(tables: JournalTables, style: FormatStyle): string {
  const columns = columnsOf(tables);
  const { tree } = columns;
  const pieces: string[] = [];
  let blankLineWritten = false;
  // Only accepted transactions have a row in the transactions table; a rejected one is an invalid entry.
  let transaction = 0;
  let periodic = 0;
  const { transactions, periodics } = columns;
  const end = tree.next[0] ?? 0;
  for (let child = 1; child < end; child = tree.next[child] ?? end) {
    const kind = tree.kind[child];
    if (kind === TOKEN_KIND.whitespace) {
      continue;
    }
    if (kind === TOKEN_KIND.newline) {
      if (!blankLineWritten) {
        pieces.push(textOfRow(columns, child));
        blankLineWritten = true;
      }
      continue;
    }
    blankLineWritten = false;
    if (kind === BRANCH_KIND.transaction) {
      if (transactions.row[transaction] !== child) {
        throw new Error("A transaction of the tree has no row in the transactions table");
      }
      pieces.push(
        formatPostingEntry(
          columns,
          columns.postings,
          transactions.postings[transaction] ?? 0,
          transactions.postings[transaction + 1] ?? 0,
          child,
          style,
        ),
      );
      transaction += 1;
    } else if (kind === BRANCH_KIND["periodic-transaction"]) {
      pieces.push(
        formatPostingEntry(
          columns,
          columns.periodicPostings,
          periodics.postings[periodic] ?? 0,
          periodics.postings[periodic + 1] ?? 0,
          child,
          style,
        ),
      );
      periodic += 1;
    } else {
      pieces.push(textOfRow(columns, child));
    }
  }
  return pieces.join("");
}

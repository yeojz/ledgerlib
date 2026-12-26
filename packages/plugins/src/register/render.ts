import { abbreviateAccount, abbreviateResolvedAccount, truncatePayee } from "./abbreviate.js";
import { lastDayOf } from "./register-service.js";
import type { RegisterPeriod, RegisterPosting } from "./register-service.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import { padEndToWidth, padStartToWidth } from "../text-width/text-width.js";
import { formatDate } from "../calendar-date/format-date.js";

const dateWidth = 10;
const payeeWidth = 20;
const accountWidth = 22;
const amountWidth = 12;
const lineWidth = 80;
const unspecifiedPayee = "<Unspecified payee>";
const continuationPrefix = " ".repeat(dateWidth + 1 + payeeWidth + 1);
const amountIndent = " ".repeat(continuationPrefix.length + accountWidth + 1);

function payeeColumn(payee: string): string {
  const shown = payee === "" ? unspecifiedPayee : truncatePayee(payee, payeeWidth);
  return padEndToWidth(shown, payeeWidth);
}

function accountColumn(row: {
  readonly account: string;
  readonly remoteAccount: string | undefined;
  readonly remoteJournal?: string;
}): string {
  const shown =
    row.remoteAccount === undefined
      ? abbreviateAccount(row.account, accountWidth)
      : abbreviateResolvedAccount(row.account, row.remoteAccount, accountWidth, row.remoteJournal);
  return padEndToWidth(shown, accountWidth);
}

function transactionPrefix(row: RegisterPosting, previous: RegisterPosting | undefined): string {
  // Views are made per read, so the transaction is told by its row, not by identity.
  if (previous?.transaction.row === row.transaction.row) {
    return continuationPrefix;
  }
  return `${formatDate(row.transaction.date)} ${payeeColumn(row.transaction.payee)} `;
}

/** A running total as its lines show it: the first commodity's text, in the total column, and the line of each later one. */
export type TotalLines = {
  readonly first: string | undefined;
  readonly later: string;
};

function totalColumn(total: TotalLines): string {
  return padStartToWidth(total.first ?? "0", amountWidth);
}

/** The line of a running total's second or later commodity, ending at column 80. */
export function laterTotalLine(text: string): string {
  return `${padStartToWidth(text, lineWidth)}\n`;
}

/** A sum in several commodities lists one per line, and the running total starts on the last of them. */
function rowLines(head: string, amounts: readonly string[], total: TotalLines): string {
  const last = amounts.length - 1;
  let lines = "";
  for (const [index, text] of amounts.entries()) {
    const amount = padStartToWidth(text, amountWidth);
    const lead = index === 0 ? head : amountIndent;
    lines += index === last ? `${lead}${amount} ${totalColumn(total)}\n` : `${lead}${amount}\n`;
  }
  return `${lines}${total.later}`;
}

/** The lines of one posting row, from its amounts and running total as already formatted. */
export function postingLines(
  row: RegisterPosting,
  previous: RegisterPosting | undefined,
  amounts: readonly string[],
  total: TotalLines,
): string {
  return rowLines(`${transactionPrefix(row, previous)}${accountColumn(row)} `, amounts, total);
}

function periodPrefix(row: RegisterPeriod, previous: RegisterPeriod | undefined): string {
  if (previous !== undefined && compareDates(previous.begin, row.begin) === 0) {
    return continuationPrefix;
  }
  const label = `${formatDate(row.begin)} - ${formatDate(lastDayOf(row))}`;
  return padEndToWidth(label, continuationPrefix.length);
}

/** The lines of one period row, from its amounts and running total as already formatted. */
export function periodLines(
  row: RegisterPeriod,
  previous: RegisterPeriod | undefined,
  amounts: readonly string[],
  total: TotalLines,
): string {
  return rowLines(`${periodPrefix(row, previous)}${accountColumn(row)} `, amounts, total);
}

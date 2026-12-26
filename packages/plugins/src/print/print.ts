import { definePlugin, frontmatterKey, journalTablesKey } from "@ledgerlib/core";
import type { JournalTables, Plugin, ReportContext, ReportOutput } from "@ledgerlib/core";
import { columnsOf, NONE, packDate, textOfRow, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { createAccountMatcher, createPayeeMatcher } from "../account-pattern/account-pattern.js";
import type { AccountMatcher, PayeeMatcher } from "../account-pattern/account-pattern.js";
import { accountTreeKey } from "../accounts/accounts.js";
import type { AccountTree } from "../accounts/accounts.js";
import { formatPostingEntry } from "../format/format-journal.js";
import { formatPlugin } from "../format/format.js";
import { formatStyleKey } from "../format/format-style.js";
import type { FormatStyle } from "../format/format-style.js";
import { splitFilterArgs } from "../report-args/filter-args.js";
import type { DateSpan } from "../report-args/filter-args.js";
import type { Interval } from "../report-period/period-expression.js";
import { splitPayeePatterns } from "../report-args/payee-patterns.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { pageSpanOf } from "../report-rows/report-page.js";
import { createPostingNamer } from "../report-selection/report-selection.js";
import type { PostingNamer } from "../report-selection/report-selection.js";
import { lineEndingOf } from "../source-text/line-ending.js";
import { transactionRowOf } from "../uuid/transaction-rows.js";
import type { TransactionRow } from "../uuid/transaction-rows.js";
import { transactionUuidsKey } from "../uuid/uuid-service.js";
import { splitValuationArgs } from "../valuation/valuation.js";

/** What the print report prints: the transactions in the span paid to a matching payee with a posting to a matching account, laid out as written or in a style. */
type PrintQuery = {
  readonly span: DateSpan;
  readonly payees: PayeeMatcher;
  /** Undefined when no account pattern is given, so every transaction has a matching posting. */
  readonly accounts: AccountMatcher | undefined;
  readonly raw: boolean;
};

const rawFlag = "--raw";

const takenWords =
  "It takes account patterns, payee patterns written @PATTERN, -b, -e, -p and --raw.";

function refuseValuation(args: readonly string[]): void {
  const { valuationArgs } = splitValuationArgs(args, () => "");
  if (valuationArgs.length > 0) {
    throw new ReportArgsError(
      "The print report prints amounts as written, so it does not take -V, -X, -B or --now. Remove them.",
    );
  }
}

function refuseReportOptions(filterArgs: readonly string[], interval: Interval | undefined): void {
  if (interval !== undefined) {
    throw new ReportArgsError(
      "The print report has no intervals: ledger then prints one summary transaction per period instead of the transactions as written. Use the register with the interval to see totals by period.",
    );
  }
  if (filterArgs.includes("--depth")) {
    throw new ReportArgsError(
      "The print report prints whole transactions, so it does not take --depth. Remove it.",
    );
  }
  if (filterArgs.includes("-S") || filterArgs.includes("--sort")) {
    throw new ReportArgsError(
      "The print report prints transactions in journal order and does not sort them, so it does not take -S or --sort. Remove it.",
    );
  }
}

/** Reads the words before `--` as options and patterns, and every word after it as a pattern. */
function readPrintArgs(args: readonly string[]): PrintQuery {
  refuseValuation(args);
  const { filters, filterArgs, rest } = splitFilterArgs(args);
  refuseReportOptions(filterArgs, filters.interval);
  const stop = rest.indexOf("--");
  const options = stop === -1 ? rest : rest.slice(0, stop);
  const unknown = options.find((word) => word.startsWith("-") && word !== rawFlag);
  if (unknown !== undefined) {
    throw new ReportArgsError(`The print report does not take "${unknown}". ${takenWords}`);
  }
  const words = [
    ...options.filter((word) => word !== rawFlag),
    ...(stop === -1 ? [] : rest.slice(stop + 1)),
  ];
  const { accounts, payees } = splitPayeePatterns(words);
  return {
    span: filters.span,
    payees: createPayeeMatcher(payees),
    accounts: accounts.length === 0 ? undefined : createAccountMatcher(accounts),
    raw: options.includes(rawFlag),
  };
}

/**
 * The namer of every posting under the account ledger reads, as written: the print report prints
 * a journal posting as written, so a pattern never matches its resolved `Local:@:Remote` name.
 */
function namerOf(tables: JournalTables, tree: AccountTree, accounts: AccountMatcher): PostingNamer {
  return createPostingNamer(
    {
      tables,
      columns: columnsOf(tables),
      tree,
      remoteAccounts: new Map(),
      remoteJournals: new Map(),
      reportedNames: [],
    },
    accounts,
  );
}

function hasMatchingPosting(columns: TableColumns, row: number, nameOf: PostingNamer): boolean {
  const first = columns.transactions.postings[row] ?? 0;
  const last = columns.transactions.postings[row + 1] ?? first;
  for (let posting = first; posting < last; posting += 1) {
    if (nameOf(posting) !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a posting of the transaction writes an amount other than zero. An elided amount is the
 * negated sum of the written ones in each commodity, so it is zero when they all are, and ledger
 * prints no transaction whose every amount is zero, a transaction with no postings included.
 */
function hasAmountOtherThanZero(columns: TableColumns, row: number): boolean {
  const first = columns.transactions.postings[row] ?? 0;
  const last = columns.transactions.postings[row + 1] ?? first;
  for (let posting = first; posting < last; posting += 1) {
    const amount = columns.postings.amount[posting] ?? NONE;
    if (amount !== NONE && (columns.amounts.quantity[amount] ?? 0) !== 0) {
      return true;
    }
  }
  return false;
}

/** The rows of the transactions table the query selects, whole transactions in spliced file order, as ledger's print selects them. */
function selectedTransactions(
  tables: JournalTables,
  tree: AccountTree,
  query: PrintQuery,
): readonly number[] {
  const columns = columnsOf(tables);
  const { begin, end } = query.span;
  const from = begin === undefined ? -Infinity : packDate(begin);
  const to = end === undefined ? Infinity : packDate(end);
  const nameOf = query.accounts === undefined ? undefined : namerOf(tables, tree, query.accounts);
  const selected: number[] = [];
  const views = viewsOf(tables);
  for (let row = 0; row < columns.transactions.count; row += 1) {
    const packed = columns.transactions.date[row] ?? 0;
    if (packed < from || packed >= to || !hasAmountOtherThanZero(columns, row)) {
      continue;
    }
    if (nameOf !== undefined && !hasMatchingPosting(columns, row, nameOf)) {
      continue;
    }
    if (!query.payees(views.transaction(row).payee)) {
      continue;
    }
    selected.push(row);
  }
  return selected;
}

/** A transaction's text, as written or in the style, ending its last line as the journal does when its text does not. */
function printedText(
  columns: TableColumns,
  row: number,
  style: FormatStyle | undefined,
  lineEnding: string,
): string {
  const treeRow = columns.transactions.row[row] ?? 0;
  const text =
    style === undefined
      ? textOfRow(columns, treeRow)
      : formatPostingEntry(
          columns,
          columns.postings,
          columns.transactions.postings[row] ?? 0,
          columns.transactions.postings[row + 1] ?? 0,
          treeRow,
          style,
        );
  return text.endsWith("\n") ? text : `${text}${lineEnding}`;
}

const noUuid = (): undefined => undefined;

/**
 * A transaction the print report prints, as plain data: the fields of its transaction row without
 * its place, so it names its transaction by uuid alone and the transactions listing alone says
 * where a transaction is.
 */
export type PrintReportRow = Omit<TransactionRow, "kind" | "address" | "line" | "includedFrom"> & {
  readonly kind: "printed-transaction";
};

function printedRowOf({
  kind: _kind,
  address: _address,
  line: _line,
  includedFrom: _includedFrom,
  ...fields
}: TransactionRow): PrintReportRow {
  return { kind: "printed-transaction", ...fields };
}

/**
 * The focus journal's formatter style when its frontmatter declares one. A run provides a style
 * whenever the format plugin is loaded, a journal that declares none included, so the frontmatter
 * says whether the journal asked for it.
 */
function declaredStyle({
  use,
  useIfProvided,
}: Pick<ReportContext, "use" | "useIfProvided">): FormatStyle | undefined {
  const declares = Object.hasOwn(use(frontmatterKey).plugins, formatPlugin.name);
  return declares ? useIfProvided(formatStyleKey) : undefined;
}

/**
 * The focus journal's selected transactions as ledger input, one blank line apart, with their
 * printed transaction rows. Only the transactions table is read, so no directive, comment, include line or
 * frontmatter is printed, and no periodic or automated entry: a later entry kind printed beside
 * the transactions would come from an optional plugin service of its plugin, as the style does here.
 * With a page, it prints that page of the selected transactions and counts them all; a page after
 * the first opens with the blank line before its first transaction, so pages joined in order give
 * the whole text.
 */
function printReport({ use, useIfProvided, args, page }: ReportContext): ReportOutput {
  const query = readPrintArgs(args);
  const tables = use(journalTablesKey);
  const columns = columnsOf(tables);
  const style = query.raw ? undefined : declaredStyle({ use, useIfProvided });
  const uuids = useIfProvided(transactionUuidsKey);
  const uuidOf = uuids?.uuidOf ?? noUuid;
  const identityCommentOf = uuids?.identityCommentOf ?? noUuid;
  const lineEnding = lineEndingOf(tables.source);
  const selected = selectedTransactions(tables, use(accountTreeKey), query);
  const rowCount = selected.length;
  const { start, end } =
    page === undefined ? { start: 0, end: rowCount } : pageSpanOf(rowCount, page);
  const pieces: string[] = [];
  const rows: PrintReportRow[] = [];
  const views = viewsOf(tables);
  for (const row of selected.slice(start, end)) {
    pieces.push(printedText(columns, row, style, lineEnding));
    const transaction = views.transaction(row);
    rows.push(
      printedRowOf(
        transactionRowOf({
          transaction,
          uuid: uuidOf(transaction),
          identity: identityCommentOf(transaction),
        }),
      ),
    );
  }
  const parting = start > 0 && end > start ? lineEnding : "";
  const text = `${parting}${pieces.join(lineEnding)}`;
  return page === undefined ? { text, rows } : { text, rows, rowCount };
}

export const printPlugin: Plugin = definePlugin({
  name: "print",
  requires: ["accounts"],
  reports: { print: printReport },
});

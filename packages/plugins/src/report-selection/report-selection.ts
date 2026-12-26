import type { JournalTables, PostingView } from "@ledgerlib/core";
import { columnsOf, packDate, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { anyPayee } from "../account-pattern/account-pattern.js";
import type { AccountMatcher, PayeeMatcher } from "../account-pattern/account-pattern.js";
import type { AccountTree } from "../accounts/accounts.js";
import type { JournalReferences } from "../journal-references/journal-references-service.js";
import type { DateSpan } from "../report-args/filter-args.js";
import { displayedAccount } from "../resolved-account/resolved-account.js";

/** What a balance or register report reads: transactions in the span paid to a matching payee, and postings to a matching account. */
export type ReportSelection = {
  readonly span: DateSpan;
  readonly payees: PayeeMatcher;
  readonly accounts: AccountMatcher;
};

export type MatchedName = {
  /** The account as ledger reports it, or `Local:@:Remote` when the posting is resolved; also the name patterns match. */
  readonly account: string;
  readonly remoteAccount: string | undefined;
  /** The other journal's name when the remote account starts with it, for a posting with no reference of its own. */
  readonly remoteJournal?: string;
};

/**
 * What every namer of one report reads, made once per report over one journal's tables:
 * the remote account of each resolved posting, by the local posting's row, and the
 * name ledger reports for each account, by its index in the names table, which holds each
 * account once.
 */
export type PostingNames = {
  readonly tables: JournalTables;
  readonly columns: TableColumns;
  readonly tree: AccountTree;
  readonly remoteAccounts: ReadonlyMap<number, string>;
  /** The other journal's name, by local row, for the remote accounts that start with it. */
  readonly remoteJournals: ReadonlyMap<number, string>;
  readonly reportedNames: (string | undefined)[];
};

/**
 * The name a posting row of the names' journal is shown under, or undefined when the account
 * patterns exclude it.
 */
export type PostingNamer = (row: number) => MatchedName | undefined;

/** A posting a report shows, as views of the report's journal, with the name it is shown under. */
export type SelectedPosting = {
  /** The posting's row of the transactions table: a report that shows the transaction makes its view, so one that only totals makes none. */
  readonly transactionRow: number;
  readonly posting: PostingView;
  readonly name: MatchedName;
};

/**
 * The journal references' pairs are exactly the postings `counterpartOf` answers for, so each
 * report reads them once rather than asking per posting. A pair whose local posting is not a row of
 * these tables is another journal's, and is left out, as `counterpartOf` would answer it. A
 * plugin service whose pairs hold views of other tables therefore resolves nothing here
 * rather than throwing.
 */
export function createPostingNames(
  tables: JournalTables,
  tree: AccountTree,
  postings: Pick<JournalReferences, "pairs">,
): PostingNames {
  const remoteAccounts = new Map<number, string>();
  const remoteJournals = new Map<number, string>();
  for (const { local, remoteAccount, remoteJournal } of postings.pairs) {
    if (local.posting.tables === tables) {
      remoteAccounts.set(local.posting.row, remoteAccount);
      if (remoteJournal !== undefined) {
        remoteJournals.set(local.posting.row, remoteJournal);
      }
    }
  }
  return {
    tables,
    columns: columnsOf(tables),
    tree,
    remoteAccounts,
    remoteJournals,
    reportedNames: [],
  };
}

function reportedNameOf(names: PostingNames, index: number): string | undefined {
  let reported = names.reportedNames[index];
  if (reported === undefined) {
    reported = names.tree.find(names.columns.names[index] ?? "")?.reportedName;
    names.reportedNames[index] = reported;
  }
  return reported;
}

// What one namer decided for each unresolved account by name index: a name, or null when excluded.
type Decisions = (MatchedName | null | undefined)[];

function unresolvedName(
  names: PostingNames,
  matches: AccountMatcher,
  decided: Decisions,
  index: number,
): MatchedName | undefined {
  let name = decided[index];
  if (name === undefined) {
    const reported = reportedNameOf(names, index);
    name =
      reported !== undefined && matches(reported)
        ? { account: reported, remoteAccount: undefined }
        : null;
    decided[index] = name;
  }
  return name ?? undefined;
}

function resolvedName(
  names: PostingNames,
  matches: AccountMatcher,
  decided: Map<string, MatchedName | null>,
  index: number,
  remoteAccount: string,
  remoteJournal: string | undefined,
): MatchedName | undefined {
  const reported = reportedNameOf(names, index);
  if (reported === undefined) {
    throw new Error(
      `The account tree has no account "${names.columns.names[index] ?? ""}" that a posting uses.`,
    );
  }
  const account = displayedAccount(reported, remoteAccount);
  let name = decided.get(account);
  if (name === undefined) {
    name = matches(account)
      ? { account, remoteAccount, ...(remoteJournal === undefined ? {} : { remoteJournal }) }
      : null;
    decided.set(account, name);
  }
  return name ?? undefined;
}

export function createPostingNamer(names: PostingNames, matches: AccountMatcher): PostingNamer {
  const unresolved: Decisions = [];
  const resolved = new Map<string, MatchedName | null>();
  const accounts = names.columns.postings.account;
  return (row) => {
    const index = accounts[row] ?? 0;
    const remoteAccount = names.remoteAccounts.get(row);
    return remoteAccount === undefined
      ? unresolvedName(names, matches, unresolved, index)
      : resolvedName(names, matches, resolved, index, remoteAccount, names.remoteJournals.get(row));
  };
}

/** The selection's postings of one transaction row, in order, read from the date and account columns; empty when it selects none. */
export type SelectionReader = (transactionRow: number) => readonly SelectedPosting[];

const noPostings: readonly SelectedPosting[] = Object.freeze([]);

/**
 * Reads the selection one transaction at a time, so a report can walk the selected postings from
 * any transaction without holding every one. Each call makes the views of that transaction's
 * shown postings, and its view only for a payee filter.
 */
export function createSelectionReader(
  names: PostingNames,
  selection: ReportSelection,
): SelectionReader {
  const nameOf = createPostingNamer(names, selection.accounts);
  const { begin, end } = selection.span;
  const from = begin === undefined ? -Infinity : packDate(begin);
  const to = end === undefined ? Infinity : packDate(end);
  const payees = selection.payees === anyPayee ? undefined : selection.payees;
  const { tables, columns } = names;
  const { date, postings } = columns.transactions;
  const views = viewsOf(tables);
  return (row) => {
    const packed = date[row] ?? 0;
    if (packed < from || packed >= to) {
      return noPostings;
    }
    if (payees !== undefined && !payees(views.transaction(row).payee)) {
      return noPostings;
    }
    const first = postings[row] ?? 0;
    const last = postings[row + 1] ?? first;
    const selected: SelectedPosting[] = [];
    for (let posting = first; posting < last; posting += 1) {
      const name = nameOf(posting);
      if (name !== undefined) {
        selected.push({ transactionRow: row, posting: views.posting(posting), name });
      }
    }
    return selected;
  };
}

/** The selection's postings, in journal order, read from the date and account columns. */
export function selectedPostings(
  names: PostingNames,
  selection: ReportSelection,
): readonly SelectedPosting[] {
  const read = createSelectionReader(names, selection);
  const selected: SelectedPosting[] = [];
  for (let row = 0; row < names.columns.transactions.count; row += 1) {
    // One at a time: a transaction may have more postings than a call takes arguments.
    for (const posting of read(row)) {
      selected.push(posting);
    }
  }
  return selected;
}

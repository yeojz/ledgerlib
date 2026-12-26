import type {
  Amount,
  DirectiveView,
  JournalTables,
  PostingView,
  TransactionView,
} from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";
import { addAmounts } from "../amount/amount-arithmetic.js";
import type { TreeAccount, AccountTree } from "../accounts/accounts.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import type { JournalPostingSide, JournalReference } from "./journal-references-service.js";

/** A journal posting with what pairing needs to know about it. */
export type JournalPostingEntry = {
  readonly side: JournalPostingSide;
  readonly reference: JournalReference;
  readonly link: string | undefined;
  /** How many amounts the posting has once an elided one is filled; 0 when it could not be. */
  readonly amountCount: number;
  /** Undefined unless the posting has exactly one amount. */
  readonly amount: Amount | undefined;
};

export type JournalAnalysis = {
  /** In the order the postings appear in the journal. */
  readonly entries: readonly JournalPostingEntry[];
};

/** What one journal's analysis reads: its tables and the plugin services provided for it. */
export type JournalSources = {
  readonly name: string;
  readonly tables: JournalTables;
  readonly tree: AccountTree;
  readonly balanced: BalancedAmounts;
};

/** The value of the first `key` tag among a declaration's comment lines, or undefined. */
function declaredTag(declaration: DirectiveView, key: string): string | undefined {
  for (const comment of declaration.comments) {
    if (comment.metadata?.key === key) {
      return comment.metadata.value;
    }
  }
  return undefined;
}

export function declaredJournal(declaration: DirectiveView): string | undefined {
  return declaredTag(declaration, "journal");
}

/** The values of every `journal` tag among a declaration's comment lines, in order. */
export function declaredJournals(declaration: DirectiveView): readonly string[] {
  return declaration.comments.flatMap((comment) =>
    comment.metadata?.key === "journal" ? [comment.metadata.value] : [],
  );
}

/** The account a declaration aggregates from the journals its journal tags name. */
export function declaredAggregate(declaration: DirectiveView): string | undefined {
  return declaredTag(declaration, "aggregates");
}

/** The remote account a declaration names for its journal tag. */
export function declaredRemote(declaration: DirectiveView): string | undefined {
  return declaredTag(declaration, "remote");
}

/** Whether `account` is `under` or one of its sub-accounts. */
export function isUnder(account: string, under: string): boolean {
  return account === under || account.startsWith(`${under}:`);
}

/**
 * The account whose declaration with a journal tag is nearest at or above `treeAccount`: a
 * nearer declaration without the tag does not cancel one further up.
 */
export function nearestTagged(treeAccount: TreeAccount | undefined): TreeAccount | undefined {
  for (let current = treeAccount; current !== undefined; current = current.parent) {
    const declaration = current.declaration;
    if (declaration !== undefined && declaredJournal(declaration) !== undefined) {
      return current;
    }
  }
  return undefined;
}

// An aggregate's accounts give no reference, and the one above it does not reach past it.
function referenceOfAccount(treeAccount: TreeAccount | undefined): JournalReference | undefined {
  const tagged = nearestTagged(treeAccount);
  const declaration = tagged?.declaration;
  const journal = declaration === undefined ? undefined : declaredJournal(declaration);
  if (
    tagged === undefined ||
    declaration === undefined ||
    journal === undefined ||
    declaredAggregate(declaration) !== undefined
  ) {
    return undefined;
  }
  return {
    account: tagged.fullName,
    journal,
    remote: declaredRemote(declaration),
    declaration,
  };
}

function linkOf(posting: PostingView): string | undefined {
  return posting.metadata.find((metadata) => metadata.key === "link")?.value;
}

function singleAmount(amounts: readonly Amount[]): Amount | undefined {
  const [only, ...rest] = amounts;
  return rest.length === 0 ? only : undefined;
}

/**
 * A posting that a journal posting of another journal may pair with: a journal posting, or a
 * posting under a remote account another journal names, which has no reference of its own.
 */
export type TargetPosting = {
  readonly side: JournalPostingSide;
  readonly reference: JournalReference | undefined;
  readonly link: string | undefined;
  /** Undefined unless the posting has exactly one amount. */
  readonly amount: Amount | undefined;
};

/**
 * The postings of one journal whose account `choose` picks, with the reference it gives, in
 * journal order. The scan reads each posting's account from the raw column and asks `choose`
 * once per account name, and makes views only for a posting it picks, which few are.
 */
function scanPostings(
  sources: JournalSources,
  choose: (accountName: string) => { readonly reference: JournalReference | undefined } | undefined,
): readonly (TargetPosting & { readonly amounts: readonly Amount[] })[] {
  const { tables, balanced } = sources;
  const { postings, transactions, names } = columnsOf(tables);
  // Name indices belong to this journal's names table, so the memo lives for this call only.
  const chosenByName = new Map<
    number,
    { readonly reference: JournalReference | undefined } | undefined
  >();
  const found: (TargetPosting & { readonly amounts: readonly Amount[] })[] = [];
  const views = viewsOf(tables);
  // A transaction's views are made once, however many of its postings are picked.
  let cached:
    | {
        readonly at: number;
        readonly transaction: TransactionView;
        readonly postings: readonly PostingView[];
      }
    | undefined;
  for (let row = 0; row < postings.count; row += 1) {
    const name = postings.account[row] ?? 0;
    let chosen = chosenByName.get(name);
    if (chosen === undefined && !chosenByName.has(name)) {
      chosen = choose(names[name] ?? "");
      chosenByName.set(name, chosen);
    }
    if (chosen === undefined) {
      continue;
    }
    const at = postings.transaction[row] ?? 0;
    if (cached?.at !== at) {
      const transaction = views.transaction(at);
      cached = { at, transaction, postings: transaction.postings };
    }
    const { transaction } = cached;
    const posting = cached.postings[row - (transactions.postings[at] ?? 0)];
    if (posting === undefined) {
      throw new Error(`Posting row ${String(row)} has no transaction in its journal's tables`);
    }
    const amounts = balanced.amountsOf(posting);
    found.push({
      side: { journal: sources.name, transaction, posting },
      reference: chosen.reference,
      link: linkOf(posting),
      amounts,
      amount: singleAmount(amounts),
    });
  }
  return found;
}

/** The journal postings of one journal, in journal order. */
export function analyseJournal(sources: JournalSources): JournalAnalysis {
  const { tree } = sources;
  const entries: JournalPostingEntry[] = [];
  for (const { side, reference, link, amounts, amount } of scanPostings(sources, (accountName) => {
    const found = referenceOfAccount(tree.find(accountName));
    return found === undefined ? undefined : { reference: found };
  })) {
    if (reference !== undefined) {
      entries.push({ side, reference, link, amountCount: amounts.length, amount });
    }
  }
  return { entries };
}

/**
 * The postings of one journal to any of `accounts` or below them, with each one's reference when
 * it is a journal posting, in journal order: the postings remote accounts of other journals name.
 */
export function postingsUnder(
  sources: JournalSources,
  accounts: readonly string[],
): readonly TargetPosting[] {
  if (accounts.length === 0) {
    return [];
  }
  const { tree } = sources;
  return scanPostings(sources, (accountName) => {
    if (!accounts.some((account) => isUnder(accountName, account))) {
      return undefined;
    }
    // An aggregate's postings are not paired, so no remote account names them.
    const treeAccount = tree.find(accountName);
    const declaration = nearestTagged(treeAccount)?.declaration;
    return declaration !== undefined && declaredAggregate(declaration) !== undefined
      ? undefined
      : { reference: referenceOfAccount(treeAccount) };
  }).map(({ side, reference, link, amount }) => ({ side, reference, link, amount }));
}

/** Each account `account` is under, itself first: `A:B:C` gives `A:B:C`, `A:B` and `A`. */
function accountsAbove(account: string): readonly string[] {
  const segments = account.split(":");
  return segments.map((_, at) => segments.slice(0, segments.length - at).join(":"));
}

/**
 * Each commodity's balance, for each key `keysOf` gives a posting's account, over the postings of
 * one journal, with an elided amount filled: what aggregates add up at the end of the run.
 * The journal is walked once however many keys there are, and `keysOf` is asked once
 * for each account name.
 */
export function balancesBy<K>(
  sources: JournalSources,
  keysOf: (accountName: string) => readonly K[],
): ReadonlyMap<K, ReadonlyMap<string, Amount>> {
  const keysByName = new Map<string, readonly K[]>();
  const found = scanPostings(sources, (accountName) => {
    const keys = keysOf(accountName);
    keysByName.set(accountName, keys);
    return keys.length === 0 ? undefined : { reference: undefined };
  });
  const balances = new Map<K, Map<string, Amount>>();
  for (const { side, amounts } of found) {
    for (const key of keysByName.get(side.posting.account) ?? []) {
      let balance = balances.get(key);
      if (balance === undefined) {
        balance = new Map();
        balances.set(key, balance);
      }
      for (const amount of amounts) {
        const sum = balance.get(amount.commodity);
        balance.set(amount.commodity, sum === undefined ? amount : addAmounts(sum, amount));
      }
    }
  }
  return balances;
}

/**
 * The nearest of `accounts` that `accountName` is or is under, for `balancesBy`: a posting counts
 * for one aggregated account only, the nearest, as a posting of the aggregating journal counts for
 * the nearest aggregate above it.
 */
export function nearestHeldBy(
  accounts: ReadonlySet<string>,
): (accountName: string) => readonly string[] {
  return (accountName) => {
    const nearest = accountsAbove(accountName).find((account) => accounts.has(account));
    return nearest === undefined ? [] : [nearest];
  };
}

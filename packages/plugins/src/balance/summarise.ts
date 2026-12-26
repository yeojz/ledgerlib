import type { Amount, JournalTables } from "@ledgerlib/core";
import { anyPayee } from "../account-pattern/account-pattern.js";
import type { AccountMatcher } from "../account-pattern/account-pattern.js";
import type { AccountTree, TreeAccount } from "../accounts/accounts.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { compareCodePoints } from "../collation/collation.js";
import {
  addMeasuredInto,
  addTotalsInto,
  measuredAmountsOfPosting,
  nonZeroByCommodity,
} from "../commodity-totals/commodity-totals.js";
import type {
  MeasuredTotal,
  MeasuredTotals,
  PostingMeasure,
} from "../commodity-totals/commodity-totals.js";
import { createPostingNames, selectedPostings } from "../report-selection/report-selection.js";
import type { ReportSelection, SelectedPosting } from "../report-selection/report-selection.js";
import { compareAmountLists, sortByKeys } from "../report-sort/sort-keys.js";
import type { SortKey } from "../report-sort/sort-keys.js";
import { displayedAccount, reservedSegment } from "../resolved-account/resolved-account.js";
import type { ReportServices } from "../resolved-account/resolved-account.js";

export type AccountBalance = {
  /** Full name of the deepest account of a collapsed chain; a resolved line carries its displayed `Local:@:Remote` name. */
  readonly account: string;
  /** Collapsed segments joined by ":", as printed; a remote child is `@:Remote`. */
  readonly label: string;
  readonly depth: number;
  /** Rolled-up total, non-zero commodities only; empty for a shown parent whose children cancel. */
  readonly amounts: readonly Amount[];
};

export type BalanceSummary = {
  readonly accounts: readonly AccountBalance[];
  readonly total: readonly Amount[];
};

type Totals = MeasuredTotals;

/** Turns an account's exact totals into the amounts shown for it. */
export type TotalsView = (totals: Totals) => readonly Amount[];

type OwnPostings = {
  readonly totals: Totals;
  readonly count: number;
};

/** The postings of the journal, split by whether they resolve to a remote account: a balance fold, once its postings are every account's. */
export type PostingGroups = {
  /** Unresolved postings by local account: they stay on the account itself. */
  readonly own: ReadonlyMap<string, OwnPostings>;
  /** Resolved postings by local account, then by remote account. */
  readonly remote: ReadonlyMap<string, ReadonlyMap<string, Totals>>;
};

/** What one account contributes to the report once its sub-accounts are rolled in. */
type AccountRollup = {
  /** The segment as printed: a name, or `@:Remote` for a remote child. */
  readonly name: string;
  readonly account: string;
  readonly total: readonly Amount[];
  readonly ownsLine: boolean;
  /** Whether a selected posting is to the account itself, which a flat list asks of every account. */
  readonly hasOwnPostings: boolean;
  readonly shownChildren: readonly AccountRollup[];
};

function groupPostings(
  selected: readonly SelectedPosting[],
  balanced: BalancedAmounts,
  measure: PostingMeasure,
): PostingGroups {
  const own = new Map<string, { totals: Map<string, MeasuredTotal>; count: number }>();
  const remote = new Map<string, Map<string, Map<string, MeasuredTotal>>>();
  for (const { posting, name } of selected) {
    const { account } = posting;
    const { remoteAccount } = name;
    if (remoteAccount === undefined) {
      let group = own.get(account);
      if (group === undefined) {
        group = { totals: new Map(), count: 0 };
        own.set(account, group);
      }
      group.count += 1;
      addMeasuredInto(group.totals, measuredAmountsOfPosting(posting, balanced, measure));
      continue;
    }
    let byRemote = remote.get(account);
    if (byRemote === undefined) {
      byRemote = new Map();
      remote.set(account, byRemote);
    }
    let totals = byRemote.get(remoteAccount);
    if (totals === undefined) {
      totals = new Map();
      byRemote.set(remoteAccount, totals);
    }
    addMeasuredInto(totals, measuredAmountsOfPosting(posting, balanced, measure));
  }
  return { own, remote };
}

function rollupOf(
  treeAccount: TreeAccount,
  own: OwnPostings | undefined,
  totals: Totals,
  shownChildren: readonly AccountRollup[],
  view: TotalsView,
): AccountRollup {
  const total = view(totals);
  const hasOwnPostings = own !== undefined && own.count > 0;
  // Under valuation, children hidden because each rounds to zero can sum to a value that does not.
  const ownsLine = hasOwnPostings
    ? total.length > 0 || shownChildren.length > 0
    : shownChildren.length > 1 || (shownChildren.length === 0 && total.length > 0);
  return {
    name: treeAccount.name,
    account: treeAccount.fullName,
    total,
    ownsLine,
    hasOwnPostings,
    shownChildren,
  };
}

function remoteRollup(
  localAccount: string,
  remoteAccount: string,
  totals: Totals,
  view: TotalsView,
): AccountRollup {
  const total = view(totals);
  return {
    name: `${reservedSegment}:${remoteAccount}`,
    account: displayedAccount(localAccount, remoteAccount),
    total,
    ownsLine: total.length > 0,
    hasOwnPostings: true,
    shownChildren: [],
  };
}

/** An account being rolled up, waiting for the rest of its children. */
type PendingRollup = {
  readonly treeAccount: TreeAccount;
  readonly own: OwnPostings | undefined;
  readonly totals: Map<string, MeasuredTotal>;
  readonly shownChildren: AccountRollup[];
  nextChild: number;
};

function pendingRollup(treeAccount: TreeAccount, groups: PostingGroups): PendingRollup {
  const own = groups.own.get(treeAccount.fullName);
  return {
    treeAccount,
    own,
    totals: new Map(own?.totals),
    shownChildren: [],
    nextChild: 0,
  };
}

/** An account at the depth takes every posting beneath it as its own, remote ones included. */
function foldedRollup(treeAccount: TreeAccount, groups: PostingGroups): PendingRollup {
  const totals = new Map<string, MeasuredTotal>();
  let count = 0;
  const pending: TreeAccount[] = [treeAccount];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const own = groups.own.get(next.fullName);
    if (own !== undefined) {
      addTotalsInto(totals, own.totals.values());
      count += own.count;
    }
    for (const remoteTotals of groups.remote.get(next.fullName)?.values() ?? []) {
      addTotalsInto(totals, remoteTotals.values());
      count += 1;
    }
    // One push per child: spreading a wide account's children overflows the call's argument limit.
    for (const child of next.children) {
      pending.push(child);
    }
  }
  return {
    treeAccount,
    own: { totals, count },
    totals: new Map(totals),
    shownChildren: [],
    nextChild: treeAccount.children.length,
  };
}

/** The totals of each remote account cut to `segments`, the ones that cut to one name added together. */
function foldedRemotes(
  byRemote: ReadonlyMap<string, Totals>,
  segments: number | undefined,
): ReadonlyMap<string, Totals> {
  if (segments === undefined) {
    return byRemote;
  }
  const folded = new Map<string, Map<string, MeasuredTotal>>();
  for (const [remoteAccount, totals] of byRemote) {
    const name = remoteAccount.split(":").slice(0, segments).join(":");
    let sum = folded.get(name);
    if (sum === undefined) {
      sum = new Map();
      folded.set(name, sum);
    }
    addTotalsInto(sum, totals.values());
  }
  return folded;
}

/**
 * Rolls the resolved postings into the account once its sub-accounts are done, so they list after them. `remaining`
 * counts the segments the depth leaves below the account, the `@` marker taking one, as the register cuts the name:
 * with only the marker left they become the account's own postings, otherwise children cut to what is left.
 */
function withRemoteChildren(
  current: PendingRollup,
  groups: PostingGroups,
  view: TotalsView,
  remaining: number | undefined,
): PendingRollup {
  const byRemote = groups.remote.get(current.treeAccount.fullName);
  if (byRemote === undefined) {
    return current;
  }
  if (remaining === 1) {
    const own = new Map(current.own?.totals);
    for (const totals of byRemote.values()) {
      addTotalsInto(own, totals.values());
      addTotalsInto(current.totals, totals.values());
    }
    return {
      ...current,
      own: { totals: own, count: (current.own?.count ?? 0) + byRemote.size },
    };
  }
  const children = [...foldedRemotes(byRemote, remaining === undefined ? undefined : remaining - 1)]
    .toSorted(([left], [right]) => compareCodePoints(left, right))
    .map(([remoteAccount, totals]) => ({
      rollup: remoteRollup(current.treeAccount.fullName, remoteAccount, totals, view),
      totals,
    }));
  for (const child of children) {
    addTotalsInto(current.totals, child.totals.values());
    if (child.rollup.ownsLine) {
      current.shownChildren.push(child.rollup);
    }
  }
  return current;
}

/**
 * An account with postings of its own gets a line unless its total is zero and
 * nothing beneath it is shown. One without is only a longer name for its single
 * shown child, and gets a line when it has two or more, or none but a total of
 * its own that is not zero. Resolved postings are
 * children of their local account, after its sub-accounts. Walks with an
 * explicit stack because account names may nest deeper than the call stack allows.
 */
function rollUp(
  root: TreeAccount,
  groups: PostingGroups,
  view: TotalsView,
  depth: number | undefined,
): { readonly rollup: AccountRollup; readonly totals: Totals } {
  const ancestors: PendingRollup[] = [];
  let current = pendingRollup(root, groups);
  for (;;) {
    const child = current.treeAccount.children[current.nextChild];
    if (child !== undefined) {
      current.nextChild += 1;
      ancestors.push(current);
      current =
        ancestors.length === depth ? foldedRollup(child, groups) : pendingRollup(child, groups);
      continue;
    }
    if (ancestors.length !== depth) {
      current = withRemoteChildren(
        current,
        groups,
        view,
        depth === undefined ? undefined : depth - ancestors.length,
      );
    }
    const rollup = rollupOf(
      current.treeAccount,
      current.own,
      current.totals,
      current.shownChildren,
      view,
    );
    const parent = ancestors.pop();
    if (parent === undefined) {
      return { rollup, totals: current.totals };
    }
    addTotalsInto(parent.totals, current.totals.values());
    if (rollup.ownsLine || rollup.shownChildren.length > 0) {
      parent.shownChildren.push(rollup);
    }
    current = parent;
  }
}

/** A rollup waiting to be turned into lines, with the chain of unlined ancestors folded into its label. */
type PendingLines = {
  readonly rollup: AccountRollup;
  readonly depth: number;
  readonly collapsedPrefix: string;
};

function compareRollups(key: BalanceSortKey, left: AccountRollup, right: AccountRollup): number {
  return key === "total"
    ? compareAmountLists(left.total, right.total)
    : compareCodePoints(left.name, right.name);
}

function linesOf(
  roots: readonly AccountRollup[],
  sort: readonly SortKey<BalanceSortKey>[],
): readonly AccountBalance[] {
  const ordered = (rollups: readonly AccountRollup[]) => sortByKeys(rollups, sort, compareRollups);
  const lines: AccountBalance[] = [];
  const pending: PendingLines[] = ordered(roots)
    .toReversed()
    .map((rollup) => ({ rollup, depth: 0, collapsedPrefix: "" }));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { rollup, depth, collapsedPrefix } = next;
    const children = rollup.ownsLine
      ? ordered(rollup.shownChildren).map((child) => ({
          rollup: child,
          depth: depth + 1,
          collapsedPrefix: "",
        }))
      : ordered(rollup.shownChildren).map((child) => ({
          rollup: child,
          depth,
          collapsedPrefix: `${collapsedPrefix}${rollup.name}:`,
        }));
    if (rollup.ownsLine) {
      lines.push({
        account: rollup.account,
        label: `${collapsedPrefix}${rollup.name}`,
        depth,
        amounts: rollup.total,
      });
    }
    for (const child of children.toReversed()) {
      pending.push(child);
    }
  }
  return lines;
}

/**
 * Every account with selected postings of its own and a total that is not zero, by its full name at depth 0, in the
 * tree's order, as ledger's `--flat` lists them: a parent with no postings of its own is left out, whatever its total.
 * The sort orders the whole list, `account` by the full name.
 */
function flatLinesOf(
  roots: readonly AccountRollup[],
  sort: readonly SortKey<BalanceSortKey>[],
): readonly AccountBalance[] {
  const listed: AccountRollup[] = [];
  const pending = roots.toReversed();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.hasOwnPostings && next.total.length > 0) {
      listed.push(next);
    }
    for (const child of next.shownChildren.toReversed()) {
      pending.push(child);
    }
  }
  return sortByKeys(listed, sort, compareFlatRollups).map((rollup) => ({
    account: rollup.account,
    label: rollup.account,
    depth: 0,
    amounts: rollup.total,
  }));
}

function compareFlatRollups(
  key: BalanceSortKey,
  left: AccountRollup,
  right: AccountRollup,
): number {
  return key === "total"
    ? compareAmountLists(left.total, right.total)
    : compareCodePoints(left.account, right.account);
}

/**
 * The groups of the postings whose shown name `matches`. Every posting of one group is shown under
 * one name, its account's reported name or its `Local:@:Remote` name, so a group is kept or left
 * whole, and the groups kept are those a fold of the matching postings alone would make.
 */
function matchedGroups(
  groups: PostingGroups,
  tree: AccountTree,
  matches: AccountMatcher,
): PostingGroups {
  const own = new Map<string, OwnPostings>();
  for (const [account, postings] of groups.own) {
    const reported = tree.find(account)?.reportedName;
    if (reported !== undefined && matches(reported)) {
      own.set(account, postings);
    }
  }
  const remote = new Map<string, Map<string, Totals>>();
  for (const [account, byRemote] of groups.remote) {
    const reported = tree.find(account)?.reportedName ?? account;
    for (const [remoteAccount, totals] of byRemote) {
      if (matches(displayedAccount(reported, remoteAccount))) {
        let kept = remote.get(account);
        if (kept === undefined) {
          kept = new Map();
          remote.set(account, kept);
        }
        kept.set(remoteAccount, totals);
      }
    }
  }
  return { own, remote };
}

/** Matches every account, so a fold made with it holds every account of its selection. */
export const everyAccount: AccountMatcher = () => true;

/** The balance fold of `selection`: the totals of each account whose postings it selects. */
export function foldBalances(
  tables: JournalTables,
  services: ReportServices,
  selection: ReportSelection,
  measure: PostingMeasure,
): PostingGroups {
  const { tree, balanced, postings } = services;
  const selected = selectedPostings(createPostingNames(tables, tree, postings), selection);
  return groupPostings(selected, balanced, measure);
}

/** As `summariseShownBalances`, from `fold`, a balance fold of the query's period, payee patterns and measure that holds at least the accounts its patterns match. */
export function summariseFoldedBalances(
  tree: AccountTree,
  fold: PostingGroups,
  query: BalanceQuery,
  view: TotalsView,
): BalanceSummary {
  const groups = matchedGroups(fold, tree, query.selection.accounts);
  const { rollup } = rollUp(tree.root, groups, view, query.depth);
  const lines = query.flat === true ? flatLinesOf : linesOf;
  return { accounts: lines(rollup.shownChildren, query.sort), total: rollup.total };
}

export type BalanceSortKey = "total" | "account";

export type BalanceQuery = {
  readonly selection: ReportSelection;
  readonly depth: number | undefined;
  readonly sort: readonly SortKey<BalanceSortKey>[];
  readonly measure: PostingMeasure;
  /** List accounts by their full names rather than as an indented tree; a tree when absent. */
  readonly flat?: boolean;
};

/** Every account's total of each posting's amount, as a tree, with no filter, depth or sort. */
export function balanceQuery(): BalanceQuery {
  return {
    selection: {
      span: { begin: undefined, end: undefined },
      payees: anyPayee,
      accounts: () => true,
    },
    depth: undefined,
    sort: [],
    measure: "amount",
  };
}

/** Each account's total of what the query's measure takes from the postings it selects, in each commodity, with commodities whose total is zero left out; a parent is never the sum of its children's shown amounts. */
export function summariseBalances(
  tables: JournalTables,
  services: ReportServices,
  query: BalanceQuery,
): BalanceSummary {
  return summariseShownBalances(tables, services, query, nonZeroByCommodity);
}

/** As `summariseBalances`, shown through `view`, which turns the account's own exact totals into the amounts shown, such as their market value. */
export function summariseShownBalances(
  tables: JournalTables,
  services: ReportServices,
  query: BalanceQuery,
  view: TotalsView,
): BalanceSummary {
  const fold = foldBalances(tables, services, query.selection, query.measure);
  return summariseFoldedBalances(services.tree, fold, query, view);
}

import { definePlugin, journalTablesKey } from "@ledgerlib/core";
import { NONE, columnsOf, unpackDate, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { commodityStylesKey } from "../commodities/commodities.js";
import type {
  AnnotateContext,
  DirectiveView,
  JournalTables,
  Plugin,
  PostingView,
} from "@ledgerlib/core";
import { balancedAmountsKey } from "../balancing/balancing.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { createAccountMatcher } from "../account-pattern/account-pattern.js";
import { accountTreeKey } from "../accounts/accounts.js";
import type { TreeAccount, AccountTree } from "../accounts/accounts.js";
import { compareCodePoints } from "../collation/collation.js";
import { bookedPostingOf, createPairBook } from "./booking.js";
import type { PairBook } from "./booking.js";
import { lotsKey } from "./lots-service.js";
import type { BookingMethod, Disposal, Lot, Lots } from "./lots-service.js";
import { pageSpanOf } from "../report-rows/report-page.js";
import { createLotsPages, lotsPagesKey } from "./lots-pages.js";
import { lotsPageRows, lotsReportRows } from "./lots-rows.js";
import { lotsRowCount, lotsRowText, lotsStylesOf, renderLots } from "./render.js";
import type { LotsReport } from "./render.js";
import { transactionUuidsKey } from "../uuid/uuid-service.js";

export { lotsKey } from "./lots-service.js";
export type {
  BookingMethod,
  Disposal,
  ExactAmount,
  Lot,
  LotUnitPrice,
  Lots,
} from "./lots-service.js";
export { renderLots } from "./render.js";

const bookingMethods: readonly BookingMethod[] = ["fifo", "lifo", "strict"];
const defaultMethod: BookingMethod = "fifo";
const bookingTag = "booking";
const instrumentTag = "instrument";
const pairSeparator = "\n";

function isBookingMethod(value: string): value is BookingMethod {
  return bookingMethods.some((method) => method === value);
}

function declaredTag(declaration: DirectiveView, tag: string): string | undefined {
  for (const comment of declaration.comments) {
    if (comment.metadata?.key === tag) {
      return comment.metadata.value;
    }
  }
  return undefined;
}

function declaredBooking(declaration: DirectiveView): string | undefined {
  return declaredTag(declaration, bookingTag);
}

// Not inherited: the instruments plugin judges the value, so any value marks the account.
function isInstrumentAccount(treeAccount: TreeAccount | undefined): boolean {
  return (
    treeAccount?.declaration !== undefined &&
    declaredTag(treeAccount.declaration, instrumentTag) !== undefined
  );
}

// A tag with an unknown value does not count as a declaration, so the account falls through to its parent.
function declaredMethodOf(treeAccount: TreeAccount | undefined): BookingMethod | undefined {
  for (let current = treeAccount; current !== undefined; current = current.parent) {
    const value =
      current.declaration === undefined ? undefined : declaredBooking(current.declaration);
    if (value !== undefined && isBookingMethod(value)) {
      return value;
    }
  }
  return undefined;
}

function unknownBookingMessage(account: string, value: string): string {
  return `The account "${account}" declares booking "${value}", which is not a booking method. Write fifo, lifo or strict; until then the method of a parent account, or fifo, applies.`;
}

function pairKey(account: string, commodity: string): string {
  return `${account}${pairSeparator}${commodity}`;
}

// A posting carries a lot when it has a cost or any part of a lot annotation.
function carriesLot(columns: TableColumns, row: number): boolean {
  const { postings } = columns;
  return (
    postings.cost[row] !== NONE ||
    postings.lotPrice[row] !== NONE ||
    postings.lotDate[row] !== 0 ||
    postings.lotNote[row] !== NONE
  );
}

// Costs and lot annotations qualify postings independently. Booking may inherit; instrument tags do not.
// Memoize only the account part of eligibility, so a costed posting never changes that cached account answer.
function createPostingQualifier(
  tree: AccountTree,
  columns: TableColumns,
): (row: number) => boolean {
  const accountQualifies = new Map<number, boolean>();
  return (row) => {
    if (carriesLot(columns, row)) {
      return true;
    }
    const account = columns.postings.account[row] ?? 0;
    const cached = accountQualifies.get(account);
    if (cached !== undefined) {
      return cached;
    }
    const treeAccount = tree.find(columns.names[account] ?? "");
    const qualifies =
      declaredMethodOf(treeAccount) !== undefined || isInstrumentAccount(treeAccount);
    accountQualifies.set(account, qualifies);
    return qualifies;
  };
}

/**
 * One journal's postings as the booking pass walks them: by row from the columns, with a
 * transaction's views made only when one of its postings needs a view.
 */
type PostingWalk = {
  readonly tables: JournalTables;
  readonly columns: TableColumns;
  readonly balanced: BalancedAmounts;
};

// The views of one transaction's postings, made once per transaction that needs one.
type TransactionViews = { transaction: number; views: readonly PostingView[] | undefined };

function viewAt(walk: PostingWalk, cache: TransactionViews, row: number): PostingView {
  const transaction = walk.columns.postings.transaction[row] ?? 0;
  if (cache.transaction !== transaction || cache.views === undefined) {
    cache.transaction = transaction;
    const views = viewsOf(walk.tables);
    cache.views = views.transaction(transaction).postings;
  }
  const first = walk.columns.transactions.postings[transaction] ?? 0;
  const view = cache.views?.[row - first];
  if (view === undefined) {
    throw new RangeError(`The journal has no posting at row ${String(row)}`);
  }
  return view;
}

/**
 * The commodities balancing gives a posting, the one test both passes use: a written amount's
 * commodity from the columns, which is the commodity of the amount `amountsOf` returns, and
 * an elided amount's filled commodities from `amountsOf` itself.
 */
function commoditiesOfRow(
  walk: PostingWalk,
  cache: TransactionViews,
  row: number,
): readonly string[] {
  const { columns } = walk;
  const amount = columns.postings.amount[row] ?? NONE;
  if (amount !== NONE) {
    return [columns.names[columns.amounts.commodity[amount] ?? 0] ?? ""];
  }
  return walk.balanced.amountsOf(viewAt(walk, cache, row)).map(({ commodity }) => commodity);
}

// The accounts a booking pass books, by their index in `names`; undefined for every account.
// Booking is independent per account and commodity, so a pass over some accounts books them
// exactly as a pass over the whole journal does.
type AccountFilter = ((account: number) => boolean) | undefined;

// The commodities tracked in each account, by the account's index in `names`.
type TrackedPairs = ReadonlyMap<number, ReadonlySet<string>>;

// Walk the whole journal before booking so a plain posting earlier than the one that qualifies its pair is booked too.
// Elided postings take the amounts balancing fills in.
function trackedPairs(
  walk: PostingWalk,
  qualifies: (row: number) => boolean,
  accounts: AccountFilter,
): TrackedPairs {
  const tracked = new Map<number, Set<string>>();
  const cache: TransactionViews = { transaction: -1, views: undefined };
  const { postings } = walk.columns;
  for (let row = 0; row < postings.count; row += 1) {
    const account = postings.account[row] ?? 0;
    if ((accounts !== undefined && !accounts(account)) || !qualifies(row)) {
      continue;
    }
    let held = tracked.get(account);
    if (held === undefined) {
      held = new Set();
      tracked.set(account, held);
    }
    for (const commodity of commoditiesOfRow(walk, cache, row)) {
      held.add(commodity);
    }
  }
  return tracked;
}

function reportUnknownBookings(context: AnnotateContext, tree: AccountTree): void {
  for (const treeAccount of tree.walk()) {
    const value =
      treeAccount.declaration === undefined ? undefined : declaredBooking(treeAccount.declaration);
    if (treeAccount.declaration !== undefined && value !== undefined && !isBookingMethod(value)) {
      context.diagnose(
        "unknown-booking",
        treeAccount.declaration,
        unknownBookingMessage(treeAccount.fullName, value),
      );
    }
  }
}

function lotsOfBooks(books: ReadonlyMap<string, PairBook>): readonly Lot[] {
  return [...books.entries()]
    .toSorted(([left], [right]) => compareCodePoints(left, right))
    .flatMap(([, book]) => book.openLots());
}

type MethodOf = (account: string) => BookingMethod | undefined;

type Diagnose = AnnotateContext["diagnose"];

type Booked = {
  /** The pass's books, by account and commodity, kept so two passes' open lots can be merged. */
  readonly books: ReadonlyMap<string, PairBook>;
  readonly openLots: readonly Lot[];
  readonly disposals: readonly Disposal[];
  readonly acquisitions: readonly Lot[];
  /** The accounts the pass booked, in code-point order. */
  readonly accounts: readonly string[];
};

// Whether a row is a sale that writes a lot annotation, which booking reads as a choice of lots
// that may not be open. An annotation is written on an amount, so an elided posting writes none,
// and the written amount's sign says whether it sells.
function isAnnotatedSale(columns: TableColumns, row: number): boolean {
  const { postings, amounts } = columns;
  const amount = postings.amount[row] ?? NONE;
  return (
    amount !== NONE &&
    (amounts.quantity[amount] ?? 0) < 0 &&
    (postings.lotPrice[row] !== NONE ||
      postings.lotDate[row] !== 0 ||
      postings.lotNote[row] !== NONE)
  );
}

/**
 * The accounts where booking can raise a diagnostic: one booked strict, where a sale can be
 * ambiguous, and one with a sale that writes a lot annotation, which may name no open lot.
 */
function diagnosticAccounts(columns: TableColumns, methodOf: MethodOf): ReadonlySet<number> {
  const strict = new Map<number, boolean>();
  const accounts = new Set<number>();
  const { postings } = columns;
  for (let row = 0; row < postings.count; row += 1) {
    const account = postings.account[row] ?? 0;
    if (accounts.has(account)) {
      continue;
    }
    let isStrict = strict.get(account);
    if (isStrict === undefined) {
      isStrict = methodOf(columns.names[account] ?? "") === "strict";
      strict.set(account, isStrict);
    }
    if (isStrict || isAnnotatedSale(columns, row)) {
      accounts.add(account);
    }
  }
  return accounts;
}

// Books the accounts given, or every account, in journal order, reporting each booking issue
// through `diagnose` when one is given.
function bookAccounts(
  walk: PostingWalk,
  tree: AccountTree,
  methodOf: MethodOf,
  accounts: AccountFilter,
  diagnose: Diagnose | undefined,
): Booked {
  const { columns, balanced } = walk;
  const tracked = trackedPairs(walk, createPostingQualifier(tree, columns), accounts);
  const books = new Map<string, PairBook>();
  const bookedAccounts = new Set<string>();
  const disposals: Disposal[] = [];
  const acquisitions: Lot[] = [];
  const cache: TransactionViews = { transaction: -1, views: undefined };
  const { postings } = columns;
  for (let row = 0; row < postings.count; row += 1) {
    // An untracked account is skipped before its commodities are read, which for an elided
    // posting would make a view.
    const held = tracked.get(postings.account[row] ?? 0);
    if (held === undefined) {
      continue;
    }
    if (!commoditiesOfRow(walk, cache, row).some((commodity) => held.has(commodity))) {
      continue;
    }
    const view = viewAt(walk, cache, row);
    const account = view.account;
    const posting = bookedPostingOf(view);
    const date = unpackDate(columns.transactions.date[postings.transaction[row] ?? 0] ?? 0);
    for (const amount of balanced.amountsOf(view)) {
      const commodity = amount.commodity;
      const key = pairKey(account, commodity);
      if (!held.has(commodity)) {
        continue;
      }
      let book = books.get(key);
      if (book === undefined) {
        book = createPairBook(account, commodity, methodOf(account) ?? defaultMethod);
        books.set(key, book);
        bookedAccounts.add(account);
      }
      const booking = book.book(posting, amount, date);
      if (booking.opened !== undefined) {
        acquisitions.push(booking.opened);
      }
      if (diagnose !== undefined) {
        for (const issue of booking.issues) {
          diagnose(issue.rule, view, issue.message);
        }
      }
      // One posting can close very many lots, more than a spread into push can take.
      for (const disposal of booking.disposals) {
        disposals.push(disposal);
      }
    }
  }
  return {
    books,
    openLots: lotsOfBooks(books),
    disposals,
    acquisitions,
    accounts: [...bookedAccounts].toSorted(compareCodePoints),
  };
}

/** What a lots plugin tells its observer: each booking pass, when it ran and the accounts it booked, and each report it keeps for its pages, by the patterns asked. */
export type LotsObserver = {
  readonly booked: (
    pass: "checking" | "first use" | "accounts",
    accounts: readonly string[],
  ) => void;
  readonly kept?: (patterns: readonly string[]) => void;
};

// Two lists in journal order, from passes over different accounts, merged back into journal
// order. A row is one account's posting, so the items of one row all come from one pass.
function mergedByRow<Item>(
  left: readonly Item[],
  right: readonly Item[],
  rowOf: (item: Item) => number,
): readonly Item[] {
  const merged: Item[] = [];
  let at = 0;
  for (const item of right) {
    const row = rowOf(item);
    while (at < left.length && rowOf(left[at] as Item) < row) {
      merged.push(left[at] as Item);
      at += 1;
    }
    merged.push(item);
  }
  for (; at < left.length; at += 1) {
    merged.push(left[at] as Item);
  }
  return merged;
}

// The whole journal's booking from the pass over the accounts booked while it was checked and
// the pass over every other account, as one pass over the whole journal would give it.
function joined(checked: Booked, rest: Booked): Booked {
  const books = new Map([...checked.books, ...rest.books]);
  return {
    books,
    openLots: lotsOfBooks(books),
    disposals: mergedByRow(checked.disposals, rest.disposals, (disposal) => disposal.posting.row),
    acquisitions: mergedByRow(checked.acquisitions, rest.acquisitions, (lot) => lot.acquiredBy.row),
    accounts: [...new Set([...checked.accounts, ...rest.accounts])].toSorted(compareCodePoints),
  };
}

function lotsOfBooked(booked: () => Booked, forAccounts: Lots["forAccounts"]): Lots {
  return {
    openLots: () => booked().openLots,
    disposals: () => booked().disposals,
    acquisitions: () => booked().acquisitions,
    forAccounts,
  };
}

function accountOfPair(key: string): string {
  return key.slice(0, key.indexOf(pairSeparator));
}

// One account's books and lists, in journal order, as the pass that booked it gave them.
type AccountBooking = {
  readonly books: Map<string, PairBook>;
  readonly disposals: Disposal[];
  readonly acquisitions: Lot[];
};

// A pass's booking split by account, into the accounts kept between passes.
function keepByAccount(booked: Booked, kept: Map<string, AccountBooking>): void {
  const of = (account: string): AccountBooking => {
    let part = kept.get(account);
    if (part === undefined) {
      part = { books: new Map(), disposals: [], acquisitions: [] };
      kept.set(account, part);
    }
    return part;
  };
  for (const [key, book] of booked.books) {
    of(accountOfPair(key)).books.set(key, book);
  }
  for (const disposal of booked.disposals) {
    of(disposal.lot.account).disposals.push(disposal);
  }
  for (const lot of booked.acquisitions) {
    of(lot.account).acquisitions.push(lot);
  }
}

// Lists of different accounts, each in journal order, as one list in journal order. A row is one
// account's posting, so a stable sort by row keeps the items of one row in their pass's order.
function inRowOrder<Item>(
  lists: readonly (readonly Item[])[],
  rowOf: (item: Item) => number,
): readonly Item[] {
  const items: readonly Item[] = lists.flat();
  return lists.length < 2 ? items : items.toSorted((left, right) => rowOf(left) - rowOf(right));
}

// The booking of some accounts from the accounts kept, as one pass over them would give it.
function composed(parts: readonly AccountBooking[]): Booked {
  const books = new Map(parts.flatMap((part) => [...part.books]));
  return {
    books,
    openLots: lotsOfBooks(books),
    disposals: inRowOrder(
      parts.map((part) => part.disposals),
      (disposal) => disposal.posting.row,
    ),
    acquisitions: inRowOrder(
      parts.map((part) => part.acquisitions),
      (lot) => lot.acquiredBy.row,
    ),
    accounts: [...new Set([...books.keys()].map(accountOfPair))].toSorted(compareCodePoints),
  };
}

// A booking restricted to some accounts; every list keeps its order.
function restricted(booked: Booked, accounts: ReadonlySet<string>): Booked {
  return {
    books: new Map([...booked.books].filter(([key]) => accounts.has(accountOfPair(key)))),
    openLots: booked.openLots.filter((lot) => accounts.has(lot.account)),
    disposals: booked.disposals.filter((disposal) => accounts.has(disposal.lot.account)),
    acquisitions: booked.acquisitions.filter((lot) => accounts.has(lot.account)),
    accounts: booked.accounts.filter((account) => accounts.has(account)),
  };
}

/**
 * Books the accounts where a diagnostic can arise while the journal is checked, reporting every
 * diagnostic, and every other account the first time its lots are read. Each account is
 * booked at most once in a run: a set asked for through forAccounts books only the accounts no
 * earlier pass booked, and the whole journal's booking is made from the accounts already booked and
 * a pass over the rest, so what a run keeps is never more than one booking's lots.
 */
function provideLots(
  context: AnnotateContext,
  tree: AccountTree,
  balanced: BalancedAmounts,
  observer: LotsObserver | undefined,
): Lots {
  const methodOf: MethodOf = (account) => declaredMethodOf(tree.find(account));
  const tables = context.use(journalTablesKey);
  const columns = columnsOf(tables);
  const walk: PostingWalk = { tables, columns, balanced };
  // The accounts some pass has walked, by their index in `names`, and the lots of those that have any.
  const walked = new Set(diagnosticAccounts(columns, methodOf));
  const kept = new Map<string, AccountBooking>();
  if (walked.size > 0) {
    const checked = bookAccounts(
      walk,
      tree,
      methodOf,
      (account) => walked.has(account),
      (rule, view, message) => {
        context.diagnose(rule, view, message);
      },
    );
    observer?.booked("checking", checked.accounts);
    keepByAccount(checked, kept);
  }
  let whole: Booked | undefined;
  const all = (): Booked => {
    if (whole === undefined) {
      const rest = bookAccounts(
        walk,
        tree,
        methodOf,
        walked.size === 0 ? undefined : (account) => !walked.has(account),
        undefined,
      );
      observer?.booked("first use", rest.accounts);
      whole = kept.size === 0 ? rest : joined(composed([...kept.values()]), rest);
      // The whole booking holds every account's lots now, so the parts are not kept beside it.
      kept.clear();
    }
    return whole;
  };
  const bookMissing = (wanted: ReadonlySet<number>): void => {
    const missing = new Set([...wanted].filter((account) => !walked.has(account)));
    if (missing.size === 0) {
      return;
    }
    const booked = bookAccounts(walk, tree, methodOf, (account) => missing.has(account), undefined);
    observer?.booked("accounts", booked.accounts);
    keepByAccount(booked, kept);
    for (const account of missing) {
      walked.add(account);
    }
  };
  // The set asked for last, so asking for it again gives the same lists.
  let last: { readonly key: string; readonly lots: Lots } | undefined;
  let indexOfName: ReadonlyMap<string, number> | undefined;
  const forAccounts = (accounts: Iterable<string>): Lots => {
    const names = [...new Set(accounts)].toSorted(compareCodePoints);
    const key = names.join(pairSeparator);
    if (last?.key === key) {
      return last.lots;
    }
    indexOfName ??= new Map(columns.names.map((name, index) => [name, index]));
    const wanted = new Set(names.flatMap((name) => indexOfName?.get(name) ?? []));
    let booked: Booked | undefined;
    const lots = lotsOfBooked(
      () => {
        if (booked === undefined) {
          if (whole === undefined) {
            bookMissing(wanted);
          }
          booked =
            whole === undefined
              ? composed(names.flatMap((name) => kept.get(name) ?? []))
              : restricted(whole, new Set(names));
        }
        return booked;
      },
      // A narrower set within this one is asked of the journal's lots.
      (narrower) => forAccounts([...narrower].filter((name) => names.includes(name))),
    );
    last = { key, lots };
    return lots;
  };
  return lotsOfBooked(all, forAccounts);
}

// The accounts the journal's postings name, which are the accounts forAccounts can book.
function postingAccounts(tables: JournalTables): readonly string[] {
  const { postings, names } = columnsOf(tables);
  const seen = new Set<number>();
  for (let row = 0; row < postings.count; row += 1) {
    seen.add(postings.account[row] ?? 0);
  }
  return [...seen].map((account) => names[account] ?? "");
}

const noUuid = (): undefined => undefined;

/** The lots plugin; an observer, for tests, is told of each booking pass. */
export function createLotsPlugin(observer?: LotsObserver): Plugin {
  return definePlugin({
    name: "lots",
    requires: ["accounts", "balancing", "commodities"],
    rules: {
      "unknown-booking": {
        description: "An account declares a booking tag that is not fifo, lifo or strict.",
        severity: "error",
      },
      "ambiguous-sale": {
        description:
          "A sale under strict booking fits more than one lot and does not close them all.",
        severity: "error",
      },
      "no-matching-lot": {
        description:
          "A sale names a lot that is not open, or sells more units than the lots it names hold.",
        severity: "error",
      },
    },
    annotate: (context) => {
      const tree = context.use(accountTreeKey);
      reportUnknownBookings(context, tree);
      context.provide(
        lotsKey,
        provideLots(context, tree, context.use(balancedAmountsKey), observer),
      );
      context.provide(lotsPagesKey, createLotsPages(observer?.kept));
    },
    reports: {
      lots: ({ use, useIfProvided, args, decimalsMax, page }) => {
        const reportOf = (): LotsReport => {
          const matches = createAccountMatcher(args);
          // A report with account patterns books only the accounts they match.
          const lots =
            args.length === 0
              ? use(lotsKey)
              : use(lotsKey).forAccounts(postingAccounts(use(journalTablesKey)).filter(matches));
          return {
            lots: lots.openLots().filter((lot) => matches(lot.account)),
            disposals: lots.disposals().filter((disposal) => matches(disposal.lot.account)),
          };
        };
        const styles = use(commodityStylesKey);
        const { decimalMark } = use(journalTablesKey).numberFormat;
        // A uuid is read only when the uuid plugin is loaded; otherwise every row's uuid is null.
        const uuidOf = useIfProvided(transactionUuidsKey)?.uuidOf ?? noUuid;
        if (page === undefined) {
          const report = reportOf();
          return {
            text: renderLots(report, styles, decimalMark),
            rows: lotsReportRows(report, styles, decimalMark, uuidOf, decimalsMax),
          };
        }
        // A page reads the report kept for its patterns, and makes only its own rows and their text.
        const { report, shown } = use(lotsPagesKey).reportFor(args, () => {
          const made = reportOf();
          return { report: made, shown: lotsStylesOf(made, styles, decimalMark) };
        });
        const rowCount = lotsRowCount(report);
        const span = pageSpanOf(rowCount, page);
        let text = "";
        for (let index = span.start; index < span.end; index += 1) {
          text += lotsRowText(report, shown, index);
        }
        return { text, rows: lotsPageRows(report, shown, uuidOf, decimalsMax, span), rowCount };
      },
    },
  });
}

export const lotsPlugin: Plugin = createLotsPlugin();

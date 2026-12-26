import type {
  Amount,
  CalendarDate,
  JournalTables,
  PostingView,
  ServiceKey,
  TransactionView,
} from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import { viewsOf } from "@ledgerlib/core/columns";
import { anyPayee } from "../account-pattern/account-pattern.js";
import type { AccountMatcher } from "../account-pattern/account-pattern.js";
import { addDays } from "../calendar-date/calendar-arithmetic.js";
import { compareCodePoints } from "../collation/collation.js";
import {
  addTotalsInto,
  measuredAmountsOfPosting,
  measuredTotalOf,
  nonZeroByCommodity,
  nonZeroMeasuredTotals,
} from "../commodity-totals/commodity-totals.js";
import type {
  MeasuredAmount,
  MeasuredTotal,
  PostingMeasure,
} from "../commodity-totals/commodity-totals.js";
import { intervalStart, nextIntervalStart } from "../report-period/interval.js";
import type { Interval } from "../report-period/period-expression.js";
import {
  createPostingNamer,
  createPostingNames,
  createSelectionReader,
} from "../report-selection/report-selection.js";
import type {
  MatchedName,
  PostingNames,
  ReportSelection,
  SelectedPosting,
  SelectionReader,
} from "../report-selection/report-selection.js";
import { compareAmountLists, sortByKeys } from "../report-sort/sort-keys.js";
import type { SortKey } from "../report-sort/sort-keys.js";
import { remoteSeparator } from "../resolved-account/resolved-account.js";
import type { ReportServices } from "../resolved-account/resolved-account.js";

/** A posting a register lists: its transaction and posting are views of the register's journal, which name them within one run only. */
export type RegisterPosting = {
  readonly transaction: TransactionView;
  readonly posting: PostingView;
  /** The posting's account as ledger reports it, or `Local:@:Remote` when the posting is resolved, folded to the query's depth. */
  readonly account: string;
  /** The account of the other journal a resolved posting stands for; undefined when the posting is not resolved. */
  readonly remoteAccount: string | undefined;
  /** The other journal's name when the remote account starts with it, which a shortened name keeps. */
  readonly remoteJournal?: string;
  /** One amount, or with a depth the non-zero sum of the transaction's postings to the folded account, in code point order. */
  readonly amounts: readonly Amount[];
  /** The amounts with fixated amounts kept apart from the rest of their commodity, for valuing. */
  readonly measuredAmounts: readonly MeasuredTotal[];
  /** Running total after this row; empty means zero, and commodities are in code point order. */
  readonly total: readonly Amount[];
  /** The running total with fixated amounts kept apart from the rest of their commodity, for valuing. */
  readonly measuredTotal: readonly MeasuredTotal[];
};

/** One account's postings within one interval, added up. */
export type RegisterPeriod = {
  readonly begin: CalendarDate;
  /** The day after the interval's last day. */
  readonly end: CalendarDate;
  readonly account: string;
  readonly remoteAccount: string | undefined;
  /** The other journal's name when the remote account starts with it, which a shortened name keeps. */
  readonly remoteJournal?: string;
  /** Non-zero commodities only, in code point order. */
  readonly amounts: readonly Amount[];
  /** The sum with fixated amounts kept apart, for valuing. */
  readonly measuredAmounts: readonly MeasuredTotal[];
  readonly total: readonly Amount[];
  readonly measuredTotal: readonly MeasuredTotal[];
};

export type PostingSortKey = "date" | "amount" | "payee" | "account";
export type PeriodSortKey = "amount" | "account";

export type PostingQuery = {
  readonly selection: ReportSelection;
  readonly depth: number | undefined;
  readonly sort: readonly SortKey<PostingSortKey>[];
  readonly measure: PostingMeasure;
};

export type PeriodQuery = {
  readonly selection: ReportSelection;
  readonly depth: number | undefined;
  readonly sort: readonly SortKey<PeriodSortKey>[];
  readonly measure: PostingMeasure;
  readonly interval: Interval;
};

export type Register = {
  readonly postings: (query: PostingQuery) => readonly RegisterPosting[];
  readonly periods: (query: PeriodQuery) => readonly RegisterPeriod[];
};

export const registerKey: ServiceKey<Register> = defineService("register");

/** Every posting to an account `accounts` matches, each posting's amount, in journal order. */
export function postingQuery({ accounts }: { readonly accounts: AccountMatcher }): PostingQuery {
  return {
    selection: { span: { begin: undefined, end: undefined }, payees: anyPayee, accounts },
    depth: undefined,
    sort: [],
    measure: "amount",
  };
}

/** Every posting to an account `accounts` matches, each posting's amount, added up per account and per `interval`, unsorted. */
export function periodQuery({
  accounts,
  interval,
}: {
  readonly accounts: AccountMatcher;
  readonly interval: Interval;
}): PeriodQuery {
  return {
    selection: { span: { begin: undefined, end: undefined }, payees: anyPayee, accounts },
    depth: undefined,
    sort: [],
    measure: "amount",
    interval,
  };
}

/** A name cut to its first `depth` segments; a resolved name cut at or above its marker is a local name again. */
function foldedName(name: MatchedName, depth: number | undefined): MatchedName {
  if (depth === undefined) {
    return name;
  }
  const folded = name.account.split(":").slice(0, depth).join(":");
  if (folded.length === name.account.length) {
    return name;
  }
  if (name.remoteAccount === undefined) {
    return { account: folded, remoteAccount: undefined };
  }
  const marker = folded.indexOf(remoteSeparator);
  if (marker === -1) {
    return {
      account: folded.endsWith(":@") ? folded.slice(0, -2) : folded,
      remoteAccount: undefined,
    };
  }
  const remoteAccount = folded.slice(marker + remoteSeparator.length);
  const { remoteJournal } = name;
  return {
    account: folded,
    remoteAccount,
    ...(remoteJournal !== undefined &&
    (remoteAccount === remoteJournal || remoteAccount.startsWith(`${remoteJournal}:`))
      ? { remoteJournal }
      : {}),
  };
}

// Ledger lists a posting's filled amounts by commodity, whatever order they were written in.
function commodityOrder(measured: readonly MeasuredAmount[]): readonly MeasuredAmount[] {
  return measured.toSorted((left, right) =>
    compareCodePoints(left.amount.commodity, right.amount.commodity),
  );
}

/** Postings of one transaction shown on one row: a single amount, or with a depth every posting to the folded account. */
export type RowGroup = {
  readonly transaction: TransactionView;
  readonly posting: PostingView;
  readonly name: MatchedName;
  readonly amounts: readonly Amount[];
  readonly measuredAmounts: readonly MeasuredTotal[];
};

type PendingGroup = {
  readonly posting: PostingView;
  readonly name: MatchedName;
  readonly totals: Map<string, MeasuredTotal>;
};

/** Every shown amount of one transaction's selected postings as a row group of its own, in order. */
function singleGroupsOf(
  transaction: TransactionView,
  selected: readonly SelectedPosting[],
  balanced: ReportServices["balanced"],
  query: PostingQuery | PeriodQuery,
): RowGroup[] {
  const groups: RowGroup[] = [];
  for (const { posting, name } of selected) {
    const shown = foldedName(name, query.depth);
    for (const measured of commodityOrder(
      measuredAmountsOfPosting(posting, balanced, query.measure),
    )) {
      if (measured.amount.quantity !== 0n) {
        groups.push({
          transaction,
          posting,
          name: shown,
          amounts: [measured.amount],
          measuredAmounts: [measuredTotalOf(measured)],
        });
      }
    }
  }
  return groups;
}

/** Ledger merges a transaction's postings to each folded account, and lists them by where the account first appears. */
function foldedGroupsOf(
  entries: readonly RowGroup[],
  appearances: ReadonlyMap<string, number>,
): RowGroup[] {
  const transaction = entries[0]?.transaction;
  if (transaction === undefined) {
    return [];
  }
  const pending = new Map<string, PendingGroup>();
  for (const entry of entries) {
    let group = pending.get(entry.name.account);
    if (group === undefined) {
      group = { posting: entry.posting, name: entry.name, totals: new Map() };
      pending.set(entry.name.account, group);
    }
    addTotalsInto(group.totals, entry.measuredAmounts);
  }
  const ordered = [...pending.values()].toSorted(
    (left, right) =>
      (appearances.get(left.name.account) ?? 0) - (appearances.get(right.name.account) ?? 0),
  );
  const groups: RowGroup[] = [];
  for (const { posting, name, totals } of ordered) {
    // Fixated amounts whose quantities cancel can still be worth something, so only valuing may drop them.
    const measuredAmounts = nonZeroMeasuredTotals(totals);
    if (measuredAmounts.length > 0) {
      groups.push({
        transaction,
        posting,
        name,
        amounts: nonZeroByCommodity(totals),
        measuredAmounts,
      });
    }
  }
  return groups;
}

/**
 * A register's rows in the order it shows them, before its running total and before the rows that
 * show nothing are left out, read a position at a time: a transaction, a sorted row or an
 * interval. A walk can start again at any position, so a page needs no row before it.
 */
export type RegisterSource<Row> = {
  readonly positions: number;
  readonly rowsAt: (position: number) => readonly Row[];
};

/**
 * Whether a source keeps every row it reads, as a register built whole does, or only where each
 * row comes from, as one kept for its pages does, making a row again when it is read.
 */
export type SourceKeeps = "rows" | "places";

type GroupReader = {
  readonly names: PostingNames;
  readonly transactions: number;
  /** The row groups of one transaction row, in the order a register lists them unsorted. */
  readonly groupsAt: (transactionRow: number) => readonly RowGroup[];
  /** The single groups of one transaction row, before any folding, as a register by interval adds them up. */
  readonly singlesAt: (transactionRow: number) => readonly RowGroup[];
  readonly dateOf: (transactionRow: number) => number;
};

const noGroups: readonly RowGroup[] = Object.freeze([]);

function groupReader(
  tables: JournalTables,
  services: ReportServices,
  query: PostingQuery | PeriodQuery,
): GroupReader {
  const names = createPostingNames(tables, services.tree, services.postings);
  const select: SelectionReader = createSelectionReader(names, query.selection);
  const views = viewsOf(tables);
  const appearances =
    query.depth === undefined || "interval" in query
      ? undefined
      : firstAppearances(names, query.depth);
  const singlesAt = (row: number): readonly RowGroup[] => {
    const selected = select(row);
    if (selected.length === 0) {
      return noGroups;
    }
    // A transaction's postings are consecutive, so its view is made once, for its shown postings.
    return singleGroupsOf(views.transaction(row), selected, services.balanced, query);
  };
  const dates = names.columns.transactions.date;
  return {
    names,
    transactions: names.columns.transactions.count,
    singlesAt,
    groupsAt: (row) => {
      const singles = singlesAt(row);
      return appearances === undefined || singles.length === 0
        ? singles
        : foldedGroupsOf(singles, appearances);
    },
    dateOf: (row) => dates[row] ?? 0,
  };
}

/** Remembers the last transaction's rows, since a walk in any order often reads one transaction's rows in a run. */
function lastRowsOf(
  read: (row: number) => readonly RowGroup[],
): (row: number) => readonly RowGroup[] {
  let lastRow = -1;
  let last: readonly RowGroup[] = noGroups;
  return (row) => {
    if (row !== lastRow) {
      lastRow = row;
      last = read(row);
    }
    return last;
  };
}

/** Ranks texts in code point order, so rows compare by a number: equal texts share a rank. */
function rankOf(texts: ReadonlyMap<string, number>): Int32Array {
  const ranks = new Int32Array(texts.size);
  const sorted = [...texts.entries()].toSorted(([left], [right]) => compareCodePoints(left, right));
  for (const [rank, [, id]] of sorted.entries()) {
    ranks[id] = rank;
  }
  return ranks;
}

function intern(ids: Map<string, number>, text: string): number {
  let id = ids.get(text);
  if (id === undefined) {
    id = ids.size;
    ids.set(text, id);
  }
  return id;
}

/**
 * An amount as a whole number at the largest scale its commodity uses in the sort, when that number
 * is a safe integer, so two amounts of one commodity compare exactly as numbers; undefined otherwise.
 */
function scaledQuantity(quantity: number, scale: number, largest: number): number | undefined {
  const scaled = quantity * 10 ** (largest - scale);
  return Number.isSafeInteger(scaled) ? scaled : undefined;
}

/** Where each row of a sorted register comes from, in the query's order. */
type SortedOrder = {
  readonly order: Int32Array;
  readonly rowOf: Int32Array;
  readonly placeIn: Uint32Array;
  readonly kept: readonly RowGroup[];
};

/**
 * Reads every group once and orders them by the query's keys, groups that tie keeping journal
 * order. Each key is held as a number a row, so sorting holds no row's objects: a date as packed,
 * a payee and an account by their rank in code point order, and an amount by its commodity's rank
 * and its quantity at the largest scale that commodity uses, a whole number a double holds exactly.
 * A row with several amounts or none, or a quantity too large for that, is compared exactly instead.
 * The keys go when the order is made; only where each row comes from is kept.
 */
function sortedOrder(reader: GroupReader, query: PostingQuery, keeps: SourceKeeps): SortedOrder {
  const uses = new Set(query.sort.map(({ name }) => name));
  const rows: number[] = [];
  const places: number[] = [];
  const kept: RowGroup[] = [];
  const dates: number[] = [];
  const payees: number[] = [];
  const accounts: number[] = [];
  const commodities: number[] = [];
  const values: number[] = [];
  const scales: number[] = [];
  const largestScales: number[] = [];
  const payeeIds = new Map<string, number>();
  const accountIds = new Map<string, number>();
  const commodityIds = new Map<string, number>();
  // The amounts of the rows compared only exactly, held while the order is made, so a comparison never makes a row again.
  const exactlyCompared = new Map<number, readonly Amount[]>();
  const byPayee = uses.has("payee");
  const byAccount = uses.has("account");
  const byAmount = uses.has("amount");
  for (let row = 0; row < reader.transactions; row += 1) {
    const groups = reader.groupsAt(row);
    const first = groups[0];
    if (first === undefined) {
      continue;
    }
    // A transaction's payee is read once for all its groups; only the keys asked are read at all.
    const payee = byPayee ? intern(payeeIds, first.transaction.payee) : 0;
    const date = reader.dateOf(row);
    for (const [place, group] of groups.entries()) {
      rows.push(row);
      places.push(place);
      if (keeps === "rows") {
        kept.push(group);
      }
      dates.push(date);
      if (byPayee) {
        payees.push(payee);
      }
      if (byAccount) {
        accounts.push(intern(accountIds, group.name.account));
      }
      if (byAmount) {
        const [amount, more] = group.amounts;
        const quantity = amount === undefined ? Number.NaN : Number(amount.quantity);
        // -1 marks a row compared only exactly: no amount, several, or a quantity no double holds exactly.
        const exact = amount !== undefined && more === undefined && Number.isSafeInteger(quantity);
        const commodity = exact ? intern(commodityIds, amount.commodity) : -1;
        if (!exact && keeps === "places") {
          exactlyCompared.set(commodities.length, group.amounts);
        }
        commodities.push(commodity);
        values.push(exact ? quantity : 0);
        scales.push(exact ? amount.scale : 0);
        if (exact) {
          largestScales[commodity] = Math.max(largestScales[commodity] ?? 0, amount.scale);
        }
      }
    }
  }
  for (let place = 0; place < commodities.length; place += 1) {
    const commodity = commodities[place] ?? -1;
    if (commodity >= 0) {
      const scaled = scaledQuantity(
        values[place] ?? 0,
        scales[place] ?? 0,
        largestScales[commodity] ?? 0,
      );
      if (scaled === undefined) {
        commodities[place] = -1;
      } else {
        values[place] = scaled;
      }
    }
  }
  const rowOf = Int32Array.from(rows);
  const placeIn = Uint32Array.from(places);
  const order = sortRows(query, {
    dates: Int32Array.from(dates),
    payees: payeeIds.size === 0 ? new Int32Array() : remap(payees, rankOf(payeeIds)),
    accounts: accountIds.size === 0 ? new Int32Array() : remap(accounts, rankOf(accountIds)),
    commodities:
      commodityIds.size === 0
        ? Int32Array.from(commodities)
        : remapKeepingMarks(commodities, rankOf(commodityIds)),
    values: Float64Array.from(values),
    exactAmounts: (place) => {
      if (keeps === "rows") {
        return kept[place]?.amounts ?? [];
      }
      let amounts = exactlyCompared.get(place);
      if (amounts === undefined) {
        // A quantity too large once scaled is rare: its row is made again once and its amounts held.
        amounts = reader.groupsAt(rowOf[place] ?? 0)[placeIn[place] ?? 0]?.amounts ?? [];
        exactlyCompared.set(place, amounts);
      }
      return amounts;
    },
  });
  return { order, rowOf, placeIn, kept };
}

function remap(ids: readonly number[], ranks: Int32Array): Int32Array {
  return Int32Array.from(ids, (id) => ranks[id] ?? 0);
}

function remapKeepingMarks(ids: readonly number[], ranks: Int32Array): Int32Array {
  return Int32Array.from(ids, (id) => (id < 0 ? id : (ranks[id] ?? 0)));
}

type SortKeys = {
  readonly dates: Int32Array;
  readonly payees: Int32Array;
  readonly accounts: Int32Array;
  /** The rank of a row's one commodity, or -1 for a row compared only exactly. */
  readonly commodities: Int32Array;
  /** A row's quantity as a whole number at the largest scale its commodity uses, exact as a double. */
  readonly values: Float64Array;
  /** A row's amounts for an exact comparison: kept with the row, or held while the order is made. */
  readonly exactAmounts: (place: number) => readonly Amount[];
};

function compareAmountKeys(keys: SortKeys, left: number, right: number): number {
  const leftCommodity = keys.commodities[left] ?? -1;
  const rightCommodity = keys.commodities[right] ?? -1;
  if (leftCommodity >= 0 && rightCommodity >= 0) {
    // Ranks follow code point order, and within one commodity the scaled quantities are exact.
    return leftCommodity === rightCommodity
      ? (keys.values[left] ?? 0) - (keys.values[right] ?? 0)
      : leftCommodity - rightCommodity;
  }
  return compareAmountLists(keys.exactAmounts(left), keys.exactAmounts(right));
}

function compareSortKey(key: PostingSortKey, keys: SortKeys, left: number, right: number): number {
  switch (key) {
    case "date":
      return (keys.dates[left] ?? 0) - (keys.dates[right] ?? 0);
    case "amount":
      return compareAmountKeys(keys, left, right);
    case "payee":
      return (keys.payees[left] ?? 0) - (keys.payees[right] ?? 0);
    case "account":
      return (keys.accounts[left] ?? 0) - (keys.accounts[right] ?? 0);
  }
}

function sortRows(query: PostingQuery, keys: SortKeys): Int32Array {
  const places = Array.from({ length: keys.dates.length }, (_, place) => place);
  return Int32Array.from(
    sortByKeys(places, query.sort, (key, left, right) => compareSortKey(key, keys, left, right)),
  );
}

/**
 * A posting register's rows in the query's order. Unsorted, a position is a transaction row and
 * gives that transaction's groups. Sorted, a position is a row: the groups are read once to sort
 * them by the query's keys, groups that tie keeping journal order, and then either kept, or each
 * kept as its transaction row and its place among that transaction's groups.
 */
export function postingSource(
  tables: JournalTables,
  services: ReportServices,
  query: PostingQuery,
  keeps: SourceKeeps,
): RegisterSource<RowGroup> {
  const reader = groupReader(tables, services, query);
  if (query.sort.length === 0) {
    return { positions: reader.transactions, rowsAt: reader.groupsAt };
  }
  const { order, rowOf, placeIn, kept } = sortedOrder(reader, query, keeps);
  if (keeps === "rows") {
    return {
      positions: order.length,
      rowsAt: (position) => {
        const group = kept[order[position] ?? 0];
        return group === undefined ? noGroups : [group];
      },
    };
  }
  const groupsAt = lastRowsOf(reader.groupsAt);
  return {
    positions: order.length,
    rowsAt: (position) => {
      const at = order[position] ?? 0;
      const group = groupsAt(rowOf[at] ?? 0)[placeIn[at] ?? 0];
      return group === undefined ? noGroups : [group];
    },
  };
}

type PeriodAccount = {
  readonly name: MatchedName;
  readonly totals: Map<string, MeasuredTotal>;
};

/** A period row before its running total: one account's sum within one interval. */
export type PeriodGroup = {
  readonly begin: CalendarDate;
  readonly end: CalendarDate;
  readonly account: string;
  readonly remoteAccount: string | undefined;
  readonly remoteJournal?: string;
  readonly amounts: readonly Amount[];
  readonly measuredAmounts: readonly MeasuredTotal[];
};

type PeriodAccountRow = {
  readonly name: MatchedName;
  readonly amounts: readonly Amount[];
  readonly measuredAmounts: readonly MeasuredTotal[];
};

function compareAccountRows(key: PeriodSortKey, left: PeriodAccountRow, right: PeriodAccountRow) {
  return key === "amount"
    ? compareAmountLists(left.amounts, right.amounts)
    : compareCodePoints(left.name.account, right.name.account);
}

function packedDay({ year, month, day }: CalendarDate): number {
  return year * 10_000 + month * 100 + day;
}

/** Adds a single group into its account's sum within an interval. */
function addToAccount(
  accounts: Map<string, PeriodAccount>,
  { name, measuredAmounts }: RowGroup,
): void {
  let account = accounts.get(name.account);
  if (account === undefined) {
    account = { name, totals: new Map() };
    accounts.set(name.account, account);
  }
  addTotalsInto(account.totals, measuredAmounts);
}

/** One interval's rows from its accounts' sums, added up in journal order: each account's sum, in the query's order. */
function periodRowsOf(
  begin: CalendarDate,
  accounts: ReadonlyMap<string, PeriodAccount>,
  query: PeriodQuery,
  appearances: ReadonlyMap<string, number> | undefined,
): readonly PeriodGroup[] {
  const unsortedOrder = (left: PeriodAccountRow, right: PeriodAccountRow): number =>
    appearances === undefined
      ? compareCodePoints(left.name.account, right.name.account)
      : (appearances.get(left.name.account) ?? 0) - (appearances.get(right.name.account) ?? 0);
  const end = nextIntervalStart(begin, query.interval);
  const shown = [...accounts.values()]
    .map(({ name, totals: sums }) => ({
      name,
      amounts: nonZeroByCommodity(sums),
      measuredAmounts: nonZeroMeasuredTotals(sums),
    }))
    .filter((row) => row.measuredAmounts.length > 0)
    .toSorted(unsortedOrder);
  return sortByKeys(shown, query.sort, compareAccountRows).map((row) => ({
    begin,
    end,
    account: row.name.account,
    remoteAccount: row.name.remoteAccount,
    ...(row.name.remoteJournal === undefined ? {} : { remoteJournal: row.name.remoteJournal }),
    amounts: row.amounts,
    measuredAmounts: row.measuredAmounts,
  }));
}

/**
 * A register by interval's rows, a position an interval in date order. Read whole, each interval's
 * sums are added up as its single groups are read; for pages, each single group is kept as its
 * transaction row and place in interval order, journal order within each, and made again when its
 * interval is read.
 */
export function periodSource(
  tables: JournalTables,
  services: ReportServices,
  query: PeriodQuery,
  keeps: SourceKeeps,
): RegisterSource<PeriodGroup> {
  const reader = groupReader(tables, services, query);
  const appearances =
    query.depth === undefined ? undefined : firstAppearances(reader.names, query.depth);
  if (keeps === "rows") {
    // Read whole, each interval's sums are added up in one pass, as nothing reads its entries again.
    const intervals = intervalSumsOf(reader, query);
    return {
      positions: intervals.length,
      rowsAt: (position) => {
        const interval = intervals[position];
        return interval === undefined
          ? []
          : periodRowsOf(interval.begin, interval.accounts, query, appearances);
      },
    };
  }
  const { order, rowOf, placeIn, starts, begins } = periodOrder(reader, query);
  const singlesAt = lastRowsOf(reader.singlesAt);
  return {
    positions: begins.length,
    rowsAt: (position) => {
      const begin = begins[position];
      if (begin === undefined) {
        return [];
      }
      const accounts = new Map<string, PeriodAccount>();
      const to = starts[position + 1] ?? 0;
      for (let place = starts[position] ?? 0; place < to; place += 1) {
        const at = order[place] ?? 0;
        const entry = singlesAt(rowOf[at] ?? 0)[placeIn[at] ?? 0];
        if (entry !== undefined) {
          addToAccount(accounts, entry);
        }
      }
      return periodRowsOf(begin, accounts, query, appearances);
    },
  };
}

type IntervalSums = {
  readonly begin: CalendarDate;
  readonly accounts: Map<string, PeriodAccount>;
};

/** Each interval's sums by account, added up in journal order, the intervals in date order. */
function intervalSumsOf(reader: GroupReader, query: PeriodQuery): readonly IntervalSums[] {
  const byDay = new Map<number, IntervalSums>();
  for (let row = 0; row < reader.transactions; row += 1) {
    const singles = reader.singlesAt(row);
    const first = singles[0];
    if (first === undefined) {
      continue;
    }
    const begin = intervalStart(first.transaction.date, query.interval);
    const day = packedDay(begin);
    let interval = byDay.get(day);
    if (interval === undefined) {
      interval = { begin, accounts: new Map() };
      byDay.set(day, interval);
    }
    for (const single of singles) {
      addToAccount(interval.accounts, single);
    }
  }
  return [...byDay.keys()]
    .toSorted((left, right) => left - right)
    .flatMap((day) => {
      const interval = byDay.get(day);
      return interval === undefined ? [] : [interval];
    });
}

/** Where each single group of a register by interval comes from, in interval order, and where each interval starts. */
type PeriodOrder = {
  readonly order: Int32Array;
  readonly rowOf: Int32Array;
  readonly placeIn: Uint32Array;
  /** The first place of each interval in `order`, and one past the last place. */
  readonly starts: Int32Array;
  readonly begins: readonly CalendarDate[];
};

function periodOrder(reader: GroupReader, query: PeriodQuery): PeriodOrder {
  const rows: number[] = [];
  const places: number[] = [];
  const dayOf: number[] = [];
  const beginOf = new Map<number, CalendarDate>();
  for (let row = 0; row < reader.transactions; row += 1) {
    const singles = reader.singlesAt(row);
    const first = singles[0];
    if (first === undefined) {
      continue;
    }
    // A transaction's entries are consecutive, so its date is read once for them all.
    const begin = intervalStart(first.transaction.date, query.interval);
    const day = packedDay(begin);
    beginOf.set(day, begin);
    for (let place = 0; place < singles.length; place += 1) {
      rows.push(row);
      places.push(place);
      dayOf.push(day);
    }
  }
  // Intervals are few beside the entries, so the entries are put in interval order by counting, in
  // journal order within each, rather than sorted one against another.
  const days = [...beginOf.keys()].toSorted((left, right) => left - right);
  const slotOf = new Map(days.map((day, slot) => [day, slot]));
  const slots = new Int32Array(dayOf.length);
  const starts = new Int32Array(days.length + 1);
  for (let place = 0; place < dayOf.length; place += 1) {
    const slot = slotOf.get(dayOf[place] ?? 0) ?? 0;
    slots[place] = slot;
    starts[slot + 1] = (starts[slot + 1] ?? 0) + 1;
  }
  for (let slot = 0; slot < days.length; slot += 1) {
    starts[slot + 1] = (starts[slot + 1] ?? 0) + (starts[slot] ?? 0);
  }
  const next = starts.slice(0, days.length);
  const order = new Int32Array(dayOf.length);
  for (let place = 0; place < slots.length; place += 1) {
    const slot = slots[place] ?? 0;
    const at = next[slot] ?? 0;
    order[at] = place;
    next[slot] = at + 1;
  }
  const begins = days.flatMap((day) => {
    const begin = beginOf.get(day);
    return begin === undefined ? [] : [begin];
  });
  return {
    order,
    rowOf: Int32Array.from(rows),
    placeIn: Uint32Array.from(places),
    starts,
    begins,
  };
}

type Declared = { readonly treeRow: number; readonly account: string };

/** Each declared account, as ledger reports its name, by where its first declaration stands in the journal. */
function declarationsInOrder(names: PostingNames): readonly Declared[] {
  const directiveRows = names.columns.directives.row;
  return names.tree
    .walk()
    .flatMap(({ declaration, reportedName }) =>
      declaration === undefined
        ? []
        : [{ treeRow: directiveRows[declaration.row] ?? 0, account: reportedName }],
    )
    .toSorted((left, right) => left.treeRow - right.treeRow);
}

/**
 * Where each folded account first appears among the account declarations and postings of the journal, which orders
 * ledger's folded rows: a declaration counts where it stands, as ledger adds the account to its tree there.
 */
function firstAppearances(names: PostingNames, depth: number): ReadonlyMap<string, number> {
  const nameOf = createPostingNamer(names, () => true);
  const order = new Map<string, number>();
  const appear = (name: MatchedName): void => {
    const folded = foldedName(name, depth).account;
    if (!order.has(folded)) {
      order.set(folded, order.size);
    }
  };
  const declarations = declarationsInOrder(names);
  const { transactions } = names.columns;
  let next = 0;
  for (let transaction = 0; transaction < transactions.count; transaction += 1) {
    const treeRow = transactions.row[transaction] ?? 0;
    for (
      let declared = declarations[next];
      declared !== undefined && declared.treeRow < treeRow;
      declared = declarations[next]
    ) {
      appear({ account: declared.account, remoteAccount: undefined });
      next += 1;
    }
    const first = transactions.postings[transaction] ?? 0;
    const last = transactions.postings[transaction + 1] ?? first;
    for (let posting = first; posting < last; posting += 1) {
      const name = nameOf(posting);
      if (name !== undefined) {
        appear(name);
      }
    }
  }
  return order;
}

/** Walks every row of a source from its first position, adding each to the running total and giving it with the total so far. */
export function walkWhole<Row extends { readonly measuredAmounts: readonly MeasuredTotal[] }>(
  source: RegisterSource<Row>,
  visit: (row: Row, totals: ReadonlyMap<string, MeasuredTotal>) => void,
): void {
  const totals = new Map<string, MeasuredTotal>();
  for (let position = 0; position < source.positions; position += 1) {
    for (const row of source.rowsAt(position)) {
      addTotalsInto(totals, row.measuredAmounts);
      visit(row, totals);
    }
  }
}

/** A posting row with its running total, the total with fixated amounts kept apart only when `measured`. */
export function withPostingTotal(
  { transaction, posting, name, amounts, measuredAmounts }: RowGroup,
  totals: ReadonlyMap<string, MeasuredTotal>,
  measured: boolean,
): RegisterPosting {
  return {
    transaction,
    posting,
    account: name.account,
    remoteAccount: name.remoteAccount,
    ...(name.remoteJournal === undefined ? {} : { remoteJournal: name.remoteJournal }),
    amounts,
    measuredAmounts,
    total: nonZeroByCommodity(totals),
    measuredTotal: measured ? nonZeroMeasuredTotals(totals) : noMeasuredTotal,
  };
}

/** A period row with its running total. */
export function withPeriodTotal(
  row: PeriodGroup,
  totals: ReadonlyMap<string, MeasuredTotal>,
): RegisterPeriod {
  return {
    ...row,
    total: nonZeroByCommodity(totals),
    measuredTotal: nonZeroMeasuredTotals(totals),
  };
}

export function listRegister(
  tables: JournalTables,
  services: ReportServices,
  query: PostingQuery,
): readonly RegisterPosting[] {
  return registerRows(tables, services, query, true);
}

/**
 * The rows `listRegister` gives, each with an empty `measuredTotal`: only valuing reads the running total with
 * fixated amounts kept apart, so a report that does not value is spared one array of the whole total a row.
 */
export function listUnvaluedRegister(
  tables: JournalTables,
  services: ReportServices,
  query: PostingQuery,
): readonly RegisterPosting[] {
  return registerRows(tables, services, query, false);
}

const noMeasuredTotal: readonly MeasuredTotal[] = Object.freeze([]);

function registerRows(
  tables: JournalTables,
  services: ReportServices,
  query: PostingQuery,
  measured: boolean,
): readonly RegisterPosting[] {
  const rows: RegisterPosting[] = [];
  walkWhole(postingSource(tables, services, query, "rows"), (group, totals) => {
    rows.push(withPostingTotal(group, totals, measured));
  });
  return rows;
}

export function listPeriods(
  tables: JournalTables,
  services: ReportServices,
  query: PeriodQuery,
): readonly RegisterPeriod[] {
  const rows: RegisterPeriod[] = [];
  walkWhole(periodSource(tables, services, query, "rows"), (row, totals) => {
    rows.push(withPeriodTotal(row, totals));
  });
  return rows;
}

/** Without valuation a row whose amounts cancel to nothing is not shown; with it, valuing decides. */
export function withAmounts<Row extends { readonly amounts: readonly Amount[] }>(
  rows: readonly Row[],
): readonly Row[] {
  return rows.filter((row) => row.amounts.length > 0);
}

/** The last day an interval reads, which its label prints and its sums are valued at. */
export function lastDayOf(row: { readonly end: CalendarDate }): CalendarDate {
  return addDays(row.end, -1);
}

export function createRegister(tables: JournalTables, services: ReportServices): Register {
  return {
    postings: (query) => listRegister(tables, services, query),
    periods: (query) => listPeriods(tables, services, query),
  };
}

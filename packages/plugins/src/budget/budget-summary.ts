import type { Amount, CalendarDate, JournalTables } from "@ledgerlib/core";
import { columnsOf, unpackDate } from "@ledgerlib/core/columns";
import { anyPayee } from "../account-pattern/account-pattern.js";
import type { AccountMatcher } from "../account-pattern/account-pattern.js";
import { addAmounts } from "../amount/amount-arithmetic.js";
import { compareCodePoints } from "../collation/collation.js";
import { addDays, daysBetween } from "../calendar-date/calendar-arithmetic.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import type { DateSpan } from "../report-args/filter-args.js";
import { intervalStart, nextIntervalStart } from "../report-period/interval.js";
import type { Interval } from "../report-period/period-expression.js";
import { createPostingNames, selectedPostings } from "../report-selection/report-selection.js";
import type { JournalReferences } from "../journal-references/journal-references-service.js";
import type { ReportServices } from "../resolved-account/resolved-account.js";
import { remoteSeparator } from "../resolved-account/resolved-account.js";
import { ReportTooLongError } from "../report-args/report-too-long-error.js";
import { alignedRange, budgetEntriesOf, instanceDates } from "./budget-instances.js";
import type { BudgetEntry, DateRange } from "./budget-instances.js";

/** What the report does with accounts no budget names, nor any of their ancestors: as ledger, without its flags, with `--add-budget` and with `--unbudgeted`. */
export type BudgetUnbudgeted = "hide" | "add" | "only";

/** What the budget report reads, as its arguments give it. */
export type BudgetQuery = {
  /** The period asked for; an absent bound is the journal's own, as the report works it out. */
  readonly span: DateSpan;
  /** A block per interval when given, one block for the whole report period when not. */
  readonly interval: Interval | undefined;
  /** Extends the report to the interval holding this date when no end is asked for. */
  readonly now: CalendarDate | undefined;
  readonly accounts: AccountMatcher;
  readonly depth: number | undefined;
  readonly flat: boolean;
  readonly unbudgeted: BudgetUnbudgeted;
};

/** One line of a block: the account's full name, its label as printed, its depth in the printed tree, and its actual and budget amounts, one per commodity, zeros left out. */
export type BudgetLine = {
  readonly account: string;
  readonly label: string;
  readonly depth: number;
  readonly actual: readonly Amount[];
  readonly budget: readonly Amount[];
};

/** The lines of one interval, or of the whole report period, and their total; `end` is the day after the last. */
export type BudgetBlock = {
  readonly begin: CalendarDate;
  readonly end: CalendarDate;
  readonly lines: readonly BudgetLine[];
  readonly actual: readonly Amount[];
  readonly budget: readonly Amount[];
};

/** What a line and a block both carry. */
export type BudgetAmounts = Pick<BudgetLine, "actual" | "budget">;

export type BudgetSummary = { readonly blocks: readonly BudgetBlock[] };

/** What the report reads beside the tables: the journal's resolved postings only when journal-references is loaded. */
export type BudgetServices = Omit<ReportServices, "postings"> & {
  readonly postings: Pick<JournalReferences, "pairs">;
};

type Sums = Map<string, Amount>;

type Cell = { readonly actual: Sums; readonly budget: Sums };

function addInto(sums: Sums, amounts: Iterable<Amount>): void {
  for (const amount of amounts) {
    const running = sums.get(amount.commodity);
    sums.set(amount.commodity, running === undefined ? amount : addAmounts(running, amount));
  }
}

function nonZero(sums: Sums): readonly Amount[] {
  return [...sums.values()]
    .filter((amount) => amount.quantity !== 0n)
    .toSorted((left, right) => compareCodePoints(left.commodity, right.commodity));
}

function times(amount: Amount, count: number): Amount {
  return { ...amount, quantity: amount.quantity * BigInt(count) };
}

/** The dates of the focus journal's first and last transactions, or undefined when it has none. */
function transactionDates(tables: JournalTables): DateRange | undefined {
  const { date, count } = columnsOf(tables).transactions;
  let first: number | undefined;
  let last: number | undefined;
  for (let row = 0; row < count; row += 1) {
    const packed = date[row] ?? 0;
    first = first === undefined || packed < first ? packed : first;
    last = last === undefined || packed > last ? packed : last;
  }
  return first === undefined || last === undefined
    ? undefined
    : { begin: unpackDate(first), end: unpackDate(last) };
}

function earliest(dates: readonly CalendarDate[]): CalendarDate | undefined {
  return dates.reduce<CalendarDate | undefined>(
    (found, date) => (found === undefined || compareDates(date, found) < 0 ? date : found),
    undefined,
  );
}

function latest(dates: readonly CalendarDate[]): CalendarDate | undefined {
  return dates.reduce<CalendarDate | undefined>(
    (found, date) => (found === undefined || compareDates(date, found) > 0 ? date : found),
    undefined,
  );
}

/**
 * The days each entry budgets over: the period asked for, its absent bounds taken from the first and last
 * transactions, or `now` when later, aligned to the entry's own interval. Undefined for an entry the report has no
 * dates for.
 */
function entryRange(
  entry: BudgetEntry,
  query: BudgetQuery,
  journal: DateRange | undefined,
): DateRange | undefined {
  const { begin, end } = query.span;
  if (begin !== undefined && end !== undefined) {
    return { begin, end };
  }
  const first = journal?.begin ?? query.now;
  const last = latest([journal?.end, query.now].filter((date) => date !== undefined));
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const aligned = alignedRange(entry.interval, first, last);
  const range = { begin: begin ?? aligned.begin, end: end ?? aligned.end };
  return compareDates(range.begin, range.end) < 0 ? range : undefined;
}

/**
 * The days a report with no budget covers when it shows unbudgeted accounts: the period asked for, its absent bounds
 * taken from the first transaction and the day after the last, or after `now` when later. Undefined when the
 * report has no dates.
 */
function unbudgetedRange(
  query: BudgetQuery,
  journal: DateRange | undefined,
): DateRange | undefined {
  const { begin, end } = query.span;
  const first = begin ?? journal?.begin ?? query.now;
  const last = latest([journal?.end, query.now].filter((date) => date !== undefined));
  const until = end ?? (last === undefined ? undefined : addDays(last, 1));
  if (first === undefined || until === undefined) {
    return undefined;
  }
  // A begin on or after the end selects no posting, so the report then gives no rows.
  return { begin: first, end: until };
}

/**
 * The most rows a budget report builds in one answer. A report is refused before it builds a block when the
 * bound `rowBound` gives passes it, because the rows, the text and an MCP server's copies of them grow together: the
 * worst report at the cap peaks well under a gigabyte of heap on the orchestrator path and in each of the MCP server's threads.
 */
export const maxBudgetRows = 250_000;

/**
 * At most the rows a report of `blocks` gives, when its blocks hold `amounts` budgets and postings over `accounts`
 * accounts: each block gives a total row, and the accounts a block holds amounts for give at most two lines each, their
 * own and at most one for a parent with two or more children shown.
 */
export function rowBound(blocks: number, amounts: number, accounts: number): number {
  return blocks + 2 * Math.min(amounts, blocks * accounts);
}

/**
 * At most the budgets an entry dates within `range`: one in each of its own intervals over the days both cover, the
 * first on its begin when that falls within an interval.
 */
export function instanceBound(entry: Omit<BudgetEntry, "postings">, range: DateRange): number {
  const from =
    entry.begin === undefined || compareDates(range.begin, entry.begin) >= 0
      ? range.begin
      : entry.begin;
  const until =
    entry.end === undefined || compareDates(range.end, entry.end) <= 0 ? range.end : entry.end;
  return compareDates(from, until) < 0
    ? blockCount({ begin: from, end: until }, entry.interval)
    : 0;
}

/**
 * At most the amounts the blocks hold, an account's in one block counted once: each periodic posting once in each
 * block it budgets in, at most once per budget, unless the report shows unbudgeted accounts alone, and each posting the
 * report reads.
 */
export function amountBound(
  blocks: number,
  entries: readonly { readonly instances: number; readonly postings: number }[],
  unbudgeted: BudgetUnbudgeted,
  postings: number,
): number {
  const budgets =
    unbudgeted === "only"
      ? 0
      : entries.reduce((sum, entry) => sum + Math.min(entry.instances, blocks) * entry.postings, 0);
  return budgets + postings;
}

/** A count written with a comma between each group of three digits. */
function grouped(count: number): string {
  return String(count).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

/** How many blocks of `interval` the period spans, worked out without listing them. */
export function blockCount(period: DateRange, interval: Interval | undefined): number {
  if (interval === undefined) {
    return 1;
  }
  const begin = intervalStart(period.begin, interval);
  if (interval === "day" || interval === "week") {
    return Math.ceil(daysBetween(begin, period.end) / (interval === "day" ? 1 : 7));
  }
  const { end } = period;
  const months = (end.year - begin.year) * 12 + (end.month - begin.month) + (end.day > 1 ? 1 : 0);
  return Math.ceil(months / monthsIn[interval]);
}

const monthsIn: Readonly<Record<"month" | "quarter" | "year", number>> = {
  month: 1,
  quarter: 3,
  year: 12,
};

/** The blocks of the report: one per interval over the report period when one is asked for, else the period itself. */
function blocksOf(period: DateRange, interval: Interval | undefined): readonly DateRange[] {
  if (interval === undefined) {
    return [period];
  }
  const blocks: DateRange[] = [];
  for (
    let begin = intervalStart(period.begin, interval);
    compareDates(begin, period.end) < 0;
    begin = nextIntervalStart(begin, interval)
  ) {
    blocks.push({ begin, end: nextIntervalStart(begin, interval) });
  }
  return blocks;
}

/** The index of the block holding `date`, or -1; the blocks are in order and do not overlap. */
function blockOf(blocks: readonly DateRange[], date: CalendarDate): number {
  let low = 0;
  let high = blocks.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const block = blocks[middle];
    if (block === undefined) {
      return -1;
    }
    if (compareDates(date, block.begin) < 0) {
      high = middle - 1;
    } else if (compareDates(date, block.end) >= 0) {
      low = middle + 1;
    } else {
      return middle;
    }
  }
  return -1;
}

function cellOf(cells: Map<string, Cell>, account: string): Cell {
  let cell = cells.get(account);
  if (cell === undefined) {
    cell = { actual: new Map(), budget: new Map() };
    cells.set(account, cell);
  }
  return cell;
}

/** The accounts the periodic transactions name, whatever their spans. */
function namedAccountsOf(entries: readonly BudgetEntry[]): ReadonlySet<string> {
  return new Set(entries.flatMap(({ postings }) => postings.map(({ account }) => account)));
}

/** The account and its ancestors, nearest first, a resolved name's remote account left out. */
function* selfAndAncestors(account: string): Generator<string> {
  const remote = account.indexOf(remoteSeparator);
  let name = remote === -1 ? account : account.slice(0, remote);
  for (;;) {
    yield name;
    const colon = name.lastIndexOf(":");
    if (colon === -1) {
      return;
    }
    name = name.slice(0, colon);
  }
}

/**
 * The account a posting's amount counts against: the nearest of the account and its ancestors that a periodic
 * transaction names, whatever that transaction's span, which sets only the budget each block shows. A posting with no
 * named account at or above it is unbudgeted.
 */
function budgetedAncestor(account: string, named: ReadonlySet<string>): string | undefined {
  for (const name of selfAndAncestors(account)) {
    if (named.has(name)) {
      return name;
    }
  }
  return undefined;
}

/** An account's segments: a resolved name's remote account stays one segment, `@:Remote`, as the balance prints it. */
function segmentsOf(account: string): readonly string[] {
  const remote = account.indexOf(remoteSeparator);
  if (remote === -1) {
    return account.split(":");
  }
  return [...account.slice(0, remote).split(":"), account.slice(remote + 1)];
}

type Node = {
  readonly name: string;
  readonly account: string;
  readonly children: Map<string, Node>;
  own: Cell | undefined;
};

function treeOf(cells: ReadonlyMap<string, Cell>, depth: number | undefined): Node {
  const root: Node = { name: "", account: "", children: new Map(), own: undefined };
  for (const [account, cell] of cells) {
    const segments = segmentsOf(account);
    const kept = depth === undefined ? segments : segments.slice(0, depth);
    let node = root;
    for (const segment of kept) {
      let child = node.children.get(segment);
      if (child === undefined) {
        const name = node === root ? segment : `${node.account}:${segment}`;
        child = { name: segment, account: name, children: new Map(), own: undefined };
        node.children.set(segment, child);
      }
      node = child;
    }
    const own = node.own ?? { actual: new Map(), budget: new Map() };
    addInto(own.actual, cell.actual.values());
    addInto(own.budget, cell.budget.values());
    node.own = own;
  }
  return root;
}

/** An account rolled up: its total, and whether it prints a line of its own. */
type Rollup = {
  readonly name: string;
  readonly account: string;
  readonly total: BudgetAmounts;
  readonly ownsLine: boolean;
  readonly hasOwn: boolean;
  readonly shown: readonly Rollup[];
};

function isZero(total: BudgetAmounts): boolean {
  return total.actual.length === 0 && total.budget.length === 0;
}

/**
 * Rolls each account's own amounts up into its ancestors, as the balance report does: an account with amounts of
 * its own gets a line unless its total is zero and nothing beneath it is shown, and one without gets a line when two
 * or more of its children are shown, or none and its total is not zero. Walks with an explicit stack because account
 * names may nest deeper than the call stack allows.
 */
function rollUp(root: Node): { readonly rollup: Rollup; readonly sums: Cell } {
  type Pending = {
    readonly node: Node;
    readonly children: readonly Node[];
    readonly sums: Cell;
    readonly shown: Rollup[];
    next: number;
  };
  const pendingOf = (node: Node): Pending => {
    const sums: Cell = { actual: new Map(node.own?.actual), budget: new Map(node.own?.budget) };
    const children = [...node.children.values()].toSorted((left, right) =>
      compareCodePoints(left.name, right.name),
    );
    return { node, children, sums, shown: [], next: 0 };
  };
  const ancestors: Pending[] = [];
  let current = pendingOf(root);
  for (;;) {
    const child = current.children[current.next];
    if (child !== undefined) {
      current.next += 1;
      ancestors.push(current);
      current = pendingOf(child);
      continue;
    }
    const total = { actual: nonZero(current.sums.actual), budget: nonZero(current.sums.budget) };
    const hasOwn = current.node.own !== undefined;
    const ownsLine = hasOwn
      ? !isZero(total) || current.shown.length > 0
      : current.shown.length > 1 || (current.shown.length === 0 && !isZero(total));
    const rollup: Rollup = {
      name: current.node.name,
      account: current.node.account,
      total,
      ownsLine,
      hasOwn,
      shown: current.shown,
    };
    const parent = ancestors.pop();
    if (parent === undefined) {
      return { rollup, sums: current.sums };
    }
    addInto(parent.sums.actual, current.sums.actual.values());
    addInto(parent.sums.budget, current.sums.budget.values());
    if (rollup.ownsLine || rollup.shown.length > 0) {
      parent.shown.push(rollup);
    }
    current = parent;
  }
}

function treeLines(roots: readonly Rollup[]): readonly BudgetLine[] {
  const lines: BudgetLine[] = [];
  type Pending = { readonly rollup: Rollup; readonly depth: number; readonly prefix: string };
  const pending: Pending[] = roots.toReversed().map((rollup) => ({ rollup, depth: 0, prefix: "" }));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { rollup, depth, prefix } = next;
    if (rollup.ownsLine) {
      lines.push({
        account: rollup.account,
        label: `${prefix}${rollup.name}`,
        depth,
        ...rollup.total,
      });
    }
    const children = rollup.shown.map((child) =>
      rollup.ownsLine
        ? { rollup: child, depth: depth + 1, prefix: "" }
        : { rollup: child, depth, prefix: `${prefix}${rollup.name}:` },
    );
    for (const child of children.toReversed()) {
      pending.push(child);
    }
  }
  return lines;
}

/** Each account with amounts of its own and a total that is not zero, by its full name, in the tree's order. */
function flatLines(roots: readonly Rollup[]): readonly BudgetLine[] {
  const lines: BudgetLine[] = [];
  const pending = roots.toReversed();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (next.hasOwn && !isZero(next.total)) {
      lines.push({ account: next.account, label: next.account, depth: 0, ...next.total });
    }
    for (const child of next.shown.toReversed()) {
      pending.push(child);
    }
  }
  return lines;
}

/**
 * The budget report: for each block, each account's actual amounts beside its budget. An account is budgeted when any
 * periodic transaction names it, whatever the account patterns select; a posting counts against its account
 * or its nearest budgeted ancestor, and shows only when the patterns select a periodic posting of that account. A
 * posting with neither is unbudgeted, which `unbudgeted` hides, adds or shows alone.
 */
export function summariseBudget(
  tables: JournalTables,
  services: BudgetServices,
  query: BudgetQuery,
): BudgetSummary {
  const every = budgetEntriesOf(tables, services.balanced);
  const budgeted = namedAccountsOf(every);
  // A periodic transaction none of whose postings the patterns select budgets nothing and sets no period.
  const entries = every
    .map((entry) => ({
      ...entry,
      postings: entry.postings.filter((posting) => query.accounts(posting.account)),
    }))
    .filter((entry) => entry.postings.length > 0);
  // With nothing budgeted, every account is unbudgeted: hidden, there is nothing to show.
  if (entries.length === 0 && query.unbudgeted === "hide") {
    return { blocks: [] };
  }
  const named = namedAccountsOf(entries);
  const journal = transactionDates(tables);
  const ranged = entries.flatMap((entry) => {
    const range = entryRange(entry, query, journal);
    return range === undefined ? [] : [{ entry, range }];
  });
  const spans =
    entries.length === 0
      ? [unbudgetedRange(query, journal)].filter((range) => range !== undefined)
      : ranged.map(({ range }) => range);
  const begin = earliest(spans.map((range) => range.begin));
  const end = latest(spans.map((range) => range.end));
  if (begin === undefined || end === undefined) {
    return { blocks: [] };
  }
  // Every transaction falls within the period: its bounds fall on interval starts or come from the transactions.
  const selected = selectedPostings(createPostingNames(tables, services.tree, services.postings), {
    span: { begin, end },
    payees: anyPayee,
    accounts: query.accounts,
  });
  // Each selected posting under the account it counts against, or none when it is not shown.
  const counted = selected.flatMap((found) => {
    const ancestor = budgetedAncestor(found.name.account, budgeted);
    if (ancestor === undefined) {
      return query.unbudgeted === "hide" ? [] : [{ ...found, account: found.name.account }];
    }
    return query.unbudgeted === "only" || !named.has(ancestor)
      ? []
      : [{ ...found, account: ancestor }];
  });
  // With nothing budgeted and nothing to show, no block has a line.
  if (entries.length === 0 && counted.length === 0) {
    return { blocks: [] };
  }
  const blockTotal = blockCount({ begin, end }, query.interval);
  const amounts = amountBound(
    blockTotal,
    ranged.map(({ entry, range }) => ({
      instances: instanceBound(entry, range),
      postings: entry.postings.length,
    })),
    query.unbudgeted,
    selected.length,
  );
  const accounts = new Set([...named, ...selected.map(({ name }) => name.account)]);
  const bound = rowBound(blockTotal, amounts, accounts.size);
  if (bound > maxBudgetRows) {
    throw new ReportTooLongError(
      `The budget report could give up to ${grouped(bound)} rows, more than the ${grouped(maxBudgetRows)} it builds in one answer, so it builds none. Ask for fewer rows, with account patterns, a shorter period or a longer interval.`,
    );
  }
  const blocks = blocksOf({ begin, end }, query.interval);
  const cells = blocks.map(() => new Map<string, Cell>());
  if (query.unbudgeted !== "only") {
    for (const { entry, range } of ranged) {
      const counts = new Map<number, number>();
      for (const date of instanceDates(entry, range)) {
        const block = blockOf(blocks, date);
        counts.set(block, (counts.get(block) ?? 0) + 1);
      }
      for (const [block, count] of counts) {
        const blockCells = cells[block];
        if (blockCells === undefined) {
          continue;
        }
        for (const posting of entry.postings) {
          addInto(
            cellOf(blockCells, posting.account).budget,
            posting.amounts.map((amount) => times(amount, count)),
          );
        }
      }
    }
  }
  const columns = columnsOf(tables);
  for (const { posting, account, transactionRow } of counted) {
    const index = blockOf(blocks, unpackDate(columns.transactions.date[transactionRow] ?? 0));
    const blockCells = cells[index];
    if (blockCells !== undefined) {
      addInto(cellOf(blockCells, account).actual, services.balanced.amountsOf(posting));
    }
  }
  return {
    blocks: blocks.map((range, index) => {
      const { rollup, sums } = rollUp(treeOf(cells[index] ?? new Map(), query.depth));
      return {
        ...range,
        lines: query.flat ? flatLines(rollup.shown) : treeLines(rollup.shown),
        actual: nonZero(sums.actual),
        budget: nonZero(sums.budget),
      };
    }),
  };
}

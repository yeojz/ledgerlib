import type { Amount, JournalTables, PostingView } from "@ledgerlib/core";
import { NONE, POSTING_FLAG, columnsOf, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { addAmounts } from "../amount/amount-arithmetic.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { compareCodePoints } from "../collation/collation.js";
import { fixationOf } from "../posting-weight/posting-weight.js";
import type { UnitPrice } from "../posting-weight/posting-weight.js";
import { addRationals, multiplyRationals, rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";

/** An amount a report adds up for a posting, with the fixated price that values it, if any. */
export type MeasuredAmount = { readonly amount: Amount; readonly fixation: UnitPrice | undefined };

/** What fixated amounts of one commodity are worth together: the exact sum of each quantity at its own fixed price. */
export type FixedValue = { readonly commodity: string; readonly value: Rational };

/** The measured amounts of one commodity, added up; `fixedValue` is set when they are fixated, which keeps them apart from the unfixed rest. */
export type MeasuredTotal = {
  readonly amount: Amount;
  readonly fixedValue: FixedValue | undefined;
};

/** Measured totals keyed by commodity and fixation commodity, so a fixated amount stays apart from the rest of its commodity however many prices it was fixated at. */
export type MeasuredTotals = ReadonlyMap<string, MeasuredTotal>;

/** What a report adds up for each posting: the amount written or filled, or the weight it adds to its transaction. */
export type PostingMeasure = "amount" | "basis";

export function measuredAmountsOf(
  amounts: readonly Amount[],
  fixation: UnitPrice | undefined,
): readonly MeasuredAmount[] {
  return amounts.map((amount) => ({ amount, fixation }));
}

/** One measured amount as a total of its own. */
export function measuredTotalOf({ amount, fixation }: MeasuredAmount): MeasuredTotal {
  return {
    amount,
    fixedValue:
      fixation === undefined
        ? undefined
        : {
            commodity: fixation.commodity,
            value: multiplyRationals(rationalOfAmount(amount), fixation.perUnit),
          },
  };
}

function totalKey({ amount, fixedValue }: MeasuredTotal): string {
  return fixedValue === undefined
    ? amount.commodity
    : `${amount.commodity}\u0000${fixedValue.commodity}`;
}

function sumOfFixedValues(
  left: FixedValue | undefined,
  right: FixedValue | undefined,
): FixedValue | undefined {
  if (left === undefined || right === undefined) {
    return right;
  }
  return { commodity: right.commodity, value: addRationals(left.value, right.value) };
}

/**
 * A weight carries no fixation: only an amount is valued at the price fixed on its posting.
 */
export function measuredAmountsOfPosting(
  posting: PostingView,
  balanced: BalancedAmounts,
  measure: PostingMeasure,
): readonly MeasuredAmount[] {
  return measure === "basis"
    ? measuredAmountsOf(balanced.weightsOf(posting), undefined)
    : measuredAmountsOf(balanced.amountsOf(posting), fixationOf(posting));
}

export function addTotalsInto(
  totals: Map<string, MeasuredTotal>,
  added: Iterable<MeasuredTotal>,
): void {
  for (const total of added) {
    const key = totalKey(total);
    const running = totals.get(key);
    totals.set(
      key,
      running === undefined
        ? total
        : {
            amount: addAmounts(running.amount, total.amount),
            fixedValue: sumOfFixedValues(running.fixedValue, total.fixedValue),
          },
    );
  }
}

export function addMeasuredInto(
  totals: Map<string, MeasuredTotal>,
  measured: Iterable<MeasuredAmount>,
): void {
  addTotalsInto(totals, Array.from(measured, measuredTotalOf));
}

export function nonZeroMeasuredTotals(totals: MeasuredTotals): readonly MeasuredTotal[] {
  return [...totals.values()].filter(
    ({ amount, fixedValue }) =>
      amount.quantity !== 0n || (fixedValue !== undefined && fixedValue.value.numerator !== 0n),
  );
}

/** Totals per commodity, fixated or not, for reports that do not value; zero totals are left out. */
export function nonZeroByCommodity(totals: MeasuredTotals): readonly Amount[] {
  const merged = new Map<string, Amount>();
  for (const { amount } of totals.values()) {
    const running = merged.get(amount.commodity);
    merged.set(amount.commodity, running === undefined ? amount : addAmounts(running, amount));
  }
  return [...merged.values()]
    .filter((amount) => amount.quantity !== 0n)
    .toSorted((left, right) => compareCodePoints(left.commodity, right.commodity));
}

/**
 * One journal's posting rows as the measuring pass walks them: names from the columns, with the
 * views of a transaction's postings made only when one of its postings is elided.
 */
type MeasureWalk = {
  readonly tables: JournalTables;
  readonly columns: TableColumns;
  readonly balanced: BalancedAmounts;
  readonly basis: boolean;
  // Name indices already added, so a written commodity is looked up in `names` once. It is only a
  // shortcut: the set alone keeps each commodity once, in the order first met.
  readonly seen: Uint8Array;
  readonly commodities: Set<string>;
  // The views of the transaction last asked for, made once per transaction with an elided posting.
  viewsOf: number;
  views: readonly PostingView[] | undefined;
};

// `seen` saves a lookup and a set insertion per written posting; the answer does not depend on it.
function addName(walk: MeasureWalk, name: number): void {
  if (walk.seen[name] === 0) {
    walk.seen[name] = 1;
    walk.commodities.add(walk.columns.names[name] ?? "");
  }
}

function commodityOfAmount(columns: TableColumns, amount: number): number {
  return columns.amounts.commodity[amount] ?? 0;
}

// A zero written with more than 15 digits is in `exactQuantities` as `0n`, and its double is 0 too.
function isZeroQuantity(columns: TableColumns, amount: number): boolean {
  const exact = columns.exactQuantities.get(amount);
  return exact === undefined ? columns.amounts.quantity[amount] === 0 : exact === 0n;
}

function elidedView(walk: MeasureWalk, row: number): PostingView {
  const transaction = walk.columns.postings.transaction[row] ?? 0;
  if (walk.viewsOf !== transaction || walk.views === undefined) {
    walk.viewsOf = transaction;
    const views = viewsOf(walk.tables);
    walk.views = views.transaction(transaction).postings;
  }
  const view = walk.views?.[row - (walk.columns.transactions.postings[transaction] ?? 0)];
  if (view === undefined) {
    throw new RangeError(`The journal has no posting at row ${String(row)}`);
  }
  return view;
}

/**
 * The commodities `measuredAmountsOfPosting` gives one written posting, by name index: under
 * `amount`, the amount's and its fixation's, which a lot price decides alone when there is one,
 * and a fixated cost otherwise, on a quantity that is not zero, as `fixationOf` reads them; under
 * `basis`, the commodity of the weight, as `weightOf` chooses it.
 */
function addWrittenPosting(walk: MeasureWalk, row: number, amount: number): void {
  const { columns } = walk;
  const lotPrice = columns.postings.lotPrice[row] ?? NONE;
  const cost = columns.postings.cost[row] ?? NONE;
  const flags = columns.postings.flags[row] ?? 0;
  if (walk.basis) {
    if (
      lotPrice !== NONE &&
      (cost === NONE || commodityOfAmount(columns, cost) === commodityOfAmount(columns, lotPrice))
    ) {
      addName(walk, commodityOfAmount(columns, lotPrice));
    } else {
      addName(walk, commodityOfAmount(columns, cost === NONE ? amount : cost));
    }
    return;
  }
  addName(walk, commodityOfAmount(columns, amount));
  if (lotPrice !== NONE) {
    if ((flags & POSTING_FLAG.lotFixated) !== 0) {
      addName(walk, commodityOfAmount(columns, lotPrice));
    }
  } else if (
    cost !== NONE &&
    (flags & POSTING_FLAG.costFixated) !== 0 &&
    !isZeroQuantity(columns, amount)
  ) {
    addName(walk, commodityOfAmount(columns, cost));
  }
}

function addPostings(walk: MeasureWalk): void {
  const { columns, balanced } = walk;
  for (let row = 0; row < columns.postings.count; row += 1) {
    const amount = columns.postings.amount[row] ?? NONE;
    if (amount !== NONE) {
      addWrittenPosting(walk, row, amount);
      continue;
    }
    // An elided posting gives its filled amounts under either measure, whatever they are.
    const view = elidedView(walk, row);
    for (const filled of walk.basis ? balanced.weightsOf(view) : balanced.amountsOf(view)) {
      walk.commodities.add(filled.commodity);
    }
  }
}

/**
 * The commodities a report adds up or values into for the postings of a journal, in the order
 * first met: those of the measured amounts and of their fixated prices. `balanced` may be any
 * journal's plugin service of the run, since a posting's filled amounts are its own.
 */
export function measuredCommodities(
  tables: JournalTables,
  balanced: BalancedAmounts,
  measure: PostingMeasure,
): ReadonlySet<string> {
  const columns = columnsOf(tables);
  const walk: MeasureWalk = {
    tables,
    columns,
    balanced,
    basis: measure === "basis",
    seen: new Uint8Array(columns.names.length),
    commodities: new Set(),
    viewsOf: NONE,
    views: undefined,
  };
  addPostings(walk);
  return walk.commodities;
}

import type { Amount, JournalTables } from "@ledgerlib/core";
import { periodicTransactionsOf } from "@ledgerlib/core";
import { NONE, POSTING_FLAG, columnsOf, viewsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { addAmounts } from "../amount/amount-arithmetic.js";
import { checkedProduct, checkedScale, checkedSum } from "../amount/checked-arithmetic.js";
import { weightOf } from "../posting-weight/posting-weight.js";
import type { WeighedPosting } from "../posting-weight/posting-weight.js";

/**
 * What balancing decides from one transaction: the sums of its postings' weights per
 * commodity and where its elided postings are. The pass reads the raw columns and
 * sums in doubles, checking every product, scaling and sum; when an amount has more than 15
 * digits or a check fails, it redoes the transaction with bigints over its views.
 */
export type TransactionBalance = {
  /** Which arithmetic gave the sums: doubles on the columns, or bigints on the views. */
  readonly path: "double" | "bigint";
  /**
   * Weight sums per commodity in the order each commodity first appears, zero sums kept, at
   * the larger scale of the weights summed, as `addAmounts` gives them. Empty when every
   * amount is written and every sum is zero, the common case, so it allocates nothing.
   */
  readonly sums: readonly Amount[];
  /** Whether some written posting weighs zero. */
  readonly anyZeroWeight: boolean;
  /** The places, among the transaction's postings, of those that leave out their amount. */
  readonly elided: readonly number[];
  /** Whether a written posting has a lot price and no cost. */
  readonly lotWithoutCost: boolean;
  /**
   * Whether a written posting has a cost, `@` or `@@`, which keeps ledger from inferring one. Kept
   * only for a transaction whose sums are not all zero: one that balances reads false here.
   */
  readonly anyCost: boolean;
};

const noPlaces: readonly number[] = Object.freeze([]);
const noSums: readonly Amount[] = Object.freeze([]);
const balancedInDoubles: TransactionBalance = Object.freeze({
  path: "double",
  sums: noSums,
  anyZeroWeight: false,
  elided: noPlaces,
  lotWithoutCost: false,
  anyCost: false,
});

/**
 * Running sums of one transaction, keyed by the commodity's index into the names table and
 * reset per transaction. Kept between calls only to avoid allocating; hooks are synchronous,
 * so one transaction is summed at a time.
 */
const scratch = {
  names: new Int32Array(8),
  quantities: new Float64Array(8),
  scales: new Int32Array(8),
  count: 0,
  anyZeroWeight: false,
};

function grow(): void {
  const length = scratch.names.length * 2;
  const names = new Int32Array(length);
  const quantities = new Float64Array(length);
  const scales = new Int32Array(length);
  names.set(scratch.names);
  quantities.set(scratch.quantities);
  scales.set(scratch.scales);
  Object.assign(scratch, { names, quantities, scales });
}

/** Adds one weight to the running sums; false when a quantity would stop being exact. */
function addToScratch(name: number, quantity: number, scale: number): boolean {
  scratch.anyZeroWeight ||= quantity === 0;
  for (let index = 0; index < scratch.count; index += 1) {
    if (scratch.names[index] !== name) {
      continue;
    }
    const runningScale = scratch.scales[index] ?? 0;
    const target = Math.max(runningScale, scale);
    const left = checkedScale(scratch.quantities[index] ?? 0, target - runningScale);
    const right = checkedScale(quantity, target - scale);
    const sum = left === undefined || right === undefined ? undefined : checkedSum(left, right);
    if (sum === undefined) {
      return false;
    }
    scratch.quantities[index] = sum;
    scratch.scales[index] = target;
    return true;
  }
  if (!Number.isSafeInteger(quantity)) {
    return false;
  }
  if (scratch.count === scratch.names.length) {
    grow();
  }
  scratch.names[scratch.count] = name;
  scratch.quantities[scratch.count] = quantity;
  scratch.scales[scratch.count] = scale;
  scratch.count += 1;
  return true;
}

/** Adds a written posting's weight, as `weightOf` defines it, to the running sums in doubles. */
function addWeight(
  columns: TableColumns,
  postings: TableColumns["postings"],
  posting: number,
  amount: number,
): boolean {
  const { amounts, exactQuantities } = columns;
  const lotPrice = postings.lotPrice[posting] ?? NONE;
  const cost = postings.cost[posting] ?? NONE;
  if (exactQuantities.has(amount) || exactQuantities.has(lotPrice) || exactQuantities.has(cost)) {
    return false;
  }
  const quantity = amounts.quantity[amount] ?? 0;
  const scale = amounts.scale[amount] ?? 0;
  let price = NONE;
  if (
    lotPrice !== NONE &&
    (cost === NONE || amounts.commodity[cost] === amounts.commodity[lotPrice])
  ) {
    price = lotPrice;
  } else if (cost !== NONE && ((postings.flags[posting] ?? 0) & POSTING_FLAG.costTotal) === 0) {
    price = cost;
  } else if (cost !== NONE) {
    // A total cost weighs its own amount, signed like the posting's quantity.
    const total = amounts.quantity[cost] ?? 0;
    return addToScratch(
      amounts.commodity[cost] ?? 0,
      quantity < 0 ? -total : total,
      amounts.scale[cost] ?? 0,
    );
  }
  if (price === NONE) {
    return addToScratch(amounts.commodity[amount] ?? 0, quantity, scale);
  }
  const product = checkedProduct(quantity, amounts.quantity[price] ?? 0);
  return (
    product !== undefined &&
    addToScratch(amounts.commodity[price] ?? 0, product, scale + (amounts.scale[price] ?? 0))
  );
}

/** The sums the double pass kept, as bigint amounts. */
function sumsFromScratch(columns: TableColumns): Amount[] {
  const sums: Amount[] = [];
  for (let index = 0; index < scratch.count; index += 1) {
    sums.push({
      quantity: BigInt(scratch.quantities[index] ?? 0),
      scale: scratch.scales[index] ?? 0,
      commodity: columns.names[scratch.names[index] ?? 0] ?? "",
    });
  }
  return sums;
}

/** The bigint redo: today's arithmetic over the same transaction's views, made for it alone. */
function sumsFromViews(postings: readonly WeighedPosting[]): {
  readonly sums: Amount[];
  readonly anyZeroWeight: boolean;
} {
  const sums = new Map<string, Amount>();
  let anyZeroWeight = false;
  for (const posting of postings) {
    const weight = weightOf(posting);
    if (weight === undefined) {
      continue;
    }
    anyZeroWeight ||= weight.quantity === 0n;
    const running = sums.get(weight.commodity);
    sums.set(weight.commodity, running === undefined ? weight : addAmounts(running, weight));
  }
  return { sums: [...sums.values()], anyZeroWeight };
}

/** Sums the weights of row `row` of the transactions table and finds its elided postings. */
export function balanceOf(tables: JournalTables, row: number): TransactionBalance {
  const columns = columnsOf(tables);
  const from = columns.transactions.postings[row] ?? 0;
  const to = columns.transactions.postings[row + 1] ?? from;
  return balanceOfPostings(columns, columns.postings, from, to, () => {
    const views = viewsOf(tables);
    return views.transaction(row).postings;
  });
}

/** Sums the weights of row `row` of the periodic transactions table, as `balanceOf` does a transaction's. */
export function periodicBalanceOf(tables: JournalTables, row: number): TransactionBalance {
  const columns = columnsOf(tables);
  const from = columns.periodics.postings[row] ?? 0;
  const to = columns.periodics.postings[row + 1] ?? from;
  return balanceOfPostings(
    columns,
    columns.periodicPostings,
    from,
    to,
    () => periodicTransactionsOf(tables)[row]?.postings ?? [],
  );
}

/** Sums the weights of rows `from` to `to` of `postings`, one entry's, redoing them over `postingViewsOf` in bigints when doubles fail. */
function balanceOfPostings(
  columns: TableColumns,
  postings: TableColumns["postings"],
  from: number,
  to: number,
  postingViewsOf: () => readonly WeighedPosting[],
): TransactionBalance {
  scratch.count = 0;
  scratch.anyZeroWeight = false;
  let exact = true;
  let lotWithoutCost = false;
  let anyCost = false;
  let elided: number[] | undefined;
  for (let posting = from; posting < to; posting += 1) {
    const amount = postings.amount[posting] ?? NONE;
    if (amount === NONE) {
      elided ??= [];
      elided.push(posting - from);
      continue;
    }
    lotWithoutCost ||= postings.lotPrice[posting] !== NONE && postings.cost[posting] === NONE;
    anyCost ||= postings.cost[posting] !== NONE;
    exact &&= addWeight(columns, postings, posting, amount);
  }
  if (!exact) {
    return {
      path: "bigint",
      ...sumsFromViews(postingViewsOf()),
      elided: elided ?? noPlaces,
      lotWithoutCost,
      anyCost,
    };
  }
  if (elided === undefined && !lotWithoutCost && !scratch.anyZeroWeight && allZero()) {
    return balancedInDoubles;
  }
  return {
    path: "double",
    sums: sumsFromScratch(columns),
    anyZeroWeight: scratch.anyZeroWeight,
    elided: elided ?? noPlaces,
    lotWithoutCost,
    anyCost,
  };
}

function allZero(): boolean {
  for (let index = 0; index < scratch.count; index += 1) {
    if (scratch.quantities[index] !== 0) {
      return false;
    }
  }
  return true;
}

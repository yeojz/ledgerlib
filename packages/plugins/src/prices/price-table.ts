import type { CalendarDate, ClockTime, ServiceKey } from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import { compareCodePoints } from "../collation/collation.js";
import { divideRationals, multiplyRationals } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import type { UnitPrice } from "../posting-weight/posting-weight.js";

/** A price with no time of day holds from 00:00:00 of its date. */
export type PriceMoment = { readonly date: CalendarDate; readonly time: ClockTime };

export const startOfDay: ClockTime = { hour: 0, minute: 0, second: 0 };

/** One unit of `commodity` is worth `price` from `moment` on, as a `P` directive or a posting cost records it; a price recorded by a total cost need not terminate as a decimal. */
export type Price = {
  readonly commodity: string;
  readonly moment: PriceMoment;
  readonly price: UnitPrice;
};

export type PriceTable = {
  /**
   * Every commodity named on either side of a price, in first-appearance order among the input prices,
   * visiting the priced commodity before the price commodity for each price.
   */
  readonly commodities: ReadonlySet<string>;
  /**
   * Every commodity some price is written in, on any date, including prices recorded by costs,
   * in first-appearance order among the input prices.
   */
  readonly priceCommodities: ReadonlySet<string>;
  /**
   * The newest price of `commodity` at or before `at`, whatever commodity it is in. Of prices at that
   * moment in different commodities, the commodity whose first line for `commodity` comes first wins,
   * and within it the later line.
   */
  readonly latest: (commodity: string, at: PriceMoment) => Price | undefined;
  /** `quantity` units of `from` in `to` at `at`, through direct and inverse prices; undefined when no chain of prices joins them. */
  readonly convert: (
    quantity: Rational,
    from: string,
    to: string,
    at: PriceMoment,
  ) => Rational | undefined;
};

export const priceTableKey: ServiceKey<PriceTable> = defineService("price-table");

/** A price and the position of its line among all the lines the table was built from. */
type Line = { readonly price: Price; readonly order: number };

type Step = {
  readonly to: string;
  readonly moment: PriceMoment;
  readonly rate: Rational;
  readonly order: number;
};

/** The newest price of each pair of commodities at one moment, as steps in both directions. */
type Graph = {
  readonly steps: ReadonlyMap<string, readonly Step[]>;
  /** One entry per pair, newest first. */
  readonly pairs: readonly {
    readonly left: string;
    readonly right: string;
    readonly moment: PriceMoment;
  }[];
};

const zero: Rational = { numerator: 0n, denominator: 1n };
const one: Rational = { numerator: 1n, denominator: 1n };
const noSteps: readonly Step[] = [];

export function compareMoments(left: PriceMoment, right: PriceMoment): number {
  return (
    left.date.year - right.date.year ||
    left.date.month - right.date.month ||
    left.date.day - right.date.day ||
    left.time.hour - right.time.hour ||
    left.time.minute - right.time.minute ||
    left.time.second - right.time.second
  );
}

function momentKey({ date, time }: PriceMoment): string {
  return JSON.stringify([date.year, date.month, date.day, time.hour, time.minute, time.second]);
}

function pairKey(left: string, right: string): string {
  const [first, second] = compareCodePoints(left, right) <= 0 ? [left, right] : [right, left];
  return JSON.stringify([first, second]);
}

function appendTo<Key, Item>(groups: Map<Key, Item[]>, key: Key, item: Item): void {
  const group = groups.get(key);
  if (group === undefined) {
    groups.set(key, [item]);
  } else {
    group.push(item);
  }
}

/** The index of the last line at or before `at` in lines sorted by moment, or -1. */
function lastAtOrBefore(lines: readonly Line[], at: PriceMoment): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const line = lines[middle];
    if (line !== undefined && compareMoments(line.price.moment, at) <= 0) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

function byMomentThenOrder<Kept extends Line>(lines: readonly Kept[]): readonly Kept[] {
  return lines.toSorted(
    (left, right) =>
      compareMoments(left.price.moment, right.price.moment) || left.order - right.order,
  );
}

/** A line with the position of the first line of the same commodity in the same price commodity. */
type HistoryLine = Line & { readonly firstOrder: number };

// `lines` are in the order they were written, so the first time a price commodity shows up is its first line.
function historyOf(lines: readonly Line[]): readonly HistoryLine[] {
  const firstOrderIn = new Map<string, number>();
  const withFirstOrder = lines.map((line) => {
    const commodity = line.price.price.commodity;
    const firstOrder = firstOrderIn.get(commodity) ?? line.order;
    firstOrderIn.set(commodity, firstOrder);
    return { ...line, firstOrder };
  });
  return byMomentThenOrder(withFirstOrder);
}

function latestOf(history: readonly HistoryLine[], at: PriceMoment): Price | undefined {
  const end = lastAtOrBefore(history, at);
  const newest = history[end];
  if (newest === undefined) {
    return undefined;
  }
  let winner = newest;
  for (let index = end - 1; index >= 0; index -= 1) {
    const line = history[index];
    if (line === undefined || compareMoments(line.price.moment, newest.price.moment) !== 0) {
      break;
    }
    if (line.firstOrder < winner.firstOrder) {
      winner = line;
    }
  }
  return winner.price;
}

function inverseOf(rate: Rational): Rational {
  return rate.numerator === 0n ? zero : divideRationals(one, rate);
}

// Only the newest price between two commodities counts, in whichever direction it is written.
function graphAt(pairHistories: readonly (readonly Line[])[], at: PriceMoment): Graph {
  const steps = new Map<string, Step[]>();
  const pairs: { left: string; right: string; moment: PriceMoment }[] = [];
  for (const lines of pairHistories) {
    const newest = lines[lastAtOrBefore(lines, at)];
    if (newest === undefined) {
      continue;
    }
    const { commodity, moment, price } = newest.price;
    const { order } = newest;
    const rate = price.perUnit;
    appendTo(steps, commodity, { to: price.commodity, moment, rate, order });
    appendTo(steps, price.commodity, { to: commodity, moment, rate: inverseOf(rate), order });
    pairs.push({ left: commodity, right: price.commodity, moment });
  }
  for (const group of steps.values()) {
    group.sort((left, right) => left.order - right.order);
  }
  pairs.sort((left, right) => compareMoments(right.moment, left.moment));
  return { steps, pairs };
}

function findRoot(parents: Map<string, string>, commodity: string): string {
  const path: string[] = [];
  let root = commodity;
  for (let parent = parents.get(root); parent !== undefined; parent = parents.get(root)) {
    path.push(root);
    root = parent;
  }
  for (const visited of path) {
    parents.set(visited, root);
  }
  return root;
}

// Observed on ledger 3.4.1: the chain whose oldest price is newest wins. Adding prices newest
// first, the price that first joins the two commodities is the oldest of that best chain.
function oldestPriceOfBestChain(graph: Graph, from: string, to: string): PriceMoment | undefined {
  const parents = new Map<string, string>();
  for (const { left, right, moment } of graph.pairs) {
    const leftRoot = findRoot(parents, left);
    const rightRoot = findRoot(parents, right);
    if (leftRoot !== rightRoot) {
      parents.set(leftRoot, rightRoot);
    }
    if (findRoot(parents, from) === findRoot(parents, to)) {
      return moment;
    }
  }
  return undefined;
}

function chainOf(
  arrivedBy: ReadonlyMap<string, { readonly previous: string; readonly step: Step }>,
  from: string,
  to: string,
): readonly Step[] {
  const chain: Step[] = [];
  for (let commodity = to; commodity !== from;) {
    const arrival = arrivedBy.get(commodity);
    if (arrival === undefined) {
      throw new RangeError(`No step reaches ${commodity}`);
    }
    chain.unshift(arrival.step);
    commodity = arrival.previous;
  }
  return chain;
}

// Of equally short chains, the one reached first when each commodity tries its steps in the order of
// their lines. This is deterministic, not ledger's rule, which differs on some ties.
function fewestSteps(
  graph: Graph,
  from: string,
  to: string,
  oldest: PriceMoment,
): readonly Step[] | undefined {
  const arrivedBy = new Map<string, { readonly previous: string; readonly step: Step }>();
  const queue = [from];
  const seen = new Set(queue);
  for (const current of queue) {
    for (const step of graph.steps.get(current) ?? noSteps) {
      if (seen.has(step.to) || compareMoments(step.moment, oldest) < 0) {
        continue;
      }
      seen.add(step.to);
      arrivedBy.set(step.to, { previous: current, step });
      if (step.to === to) {
        return chainOf(arrivedBy, from, to);
      }
      queue.push(step.to);
    }
  }
  return undefined;
}

function rateOfBestChain(graph: Graph, from: string, to: string): Rational | undefined {
  const oldest = oldestPriceOfBestChain(graph, from, to);
  if (oldest === undefined) {
    return undefined;
  }
  return fewestSteps(graph, from, to, oldest)?.reduce(
    (rate, step) => multiplyRationals(rate, step.rate),
    one,
  );
}

function groupedBy<Key>(lines: readonly Line[], keyOf: (line: Line) => Key): Map<Key, Line[]> {
  const groups = new Map<Key, Line[]>();
  for (const line of lines) {
    appendTo(groups, keyOf(line), line);
  }
  return groups;
}

export function createPriceTable(prices: readonly Price[]): PriceTable {
  const lines = prices.map((price, order) => ({ price, order }));
  const histories = new Map(
    [...groupedBy(lines, (line) => line.price.commodity)].map(([commodity, group]) => [
      commodity,
      historyOf(group),
    ]),
  );
  const pairHistories = [
    ...groupedBy(lines, (line) =>
      pairKey(line.price.commodity, line.price.price.commodity),
    ).values(),
  ].map(byMomentThenOrder);
  const graphs = new Map<string, Graph>();
  const rates = new Map<string, Rational | undefined>();
  const graphFor = (at: PriceMoment): Graph => {
    const key = momentKey(at);
    const known = graphs.get(key);
    if (known !== undefined) {
      return known;
    }
    const built = graphAt(pairHistories, at);
    graphs.set(key, built);
    return built;
  };
  const rateBetween = (from: string, to: string, at: PriceMoment): Rational | undefined => {
    const key = JSON.stringify([from, to, momentKey(at)]);
    if (!rates.has(key)) {
      rates.set(key, rateOfBestChain(graphFor(at), from, to));
    }
    return rates.get(key);
  };
  const commodities = new Set<string>();
  const priceCommodities = new Set<string>();
  // Indexed traversal avoids the per-price iterator allocations observed in profiling.
  // oxlint-disable-next-line typescript/prefer-for-of
  for (let index = 0; index < prices.length; index += 1) {
    const price = prices[index];
    if (price === undefined) {
      continue;
    }
    commodities.add(price.commodity);
    commodities.add(price.price.commodity);
    priceCommodities.add(price.price.commodity);
  }
  return {
    commodities,
    priceCommodities,
    latest: (commodity, at) => {
      const history = histories.get(commodity);
      return history === undefined ? undefined : latestOf(history, at);
    },
    convert: (quantity, from, to, at) => {
      if (from === to) {
        return quantity;
      }
      const rate = rateBetween(from, to, at);
      return rate === undefined ? undefined : multiplyRationals(quantity, rate);
    },
  };
}

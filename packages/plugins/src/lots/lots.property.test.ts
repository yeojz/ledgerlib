import type { CalendarDate, PostingView } from "@ledgerlib/core";
import { journalTablesKey } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { runLots } from "../../test-support/lots-run.js";
import type { LotsRun } from "../../test-support/lots-run.js";
import { addRationals, multiplyRationals, rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import type { BookingMethod, Disposal, Lot } from "./lots.js";

const seedCount = 400;
const eventCount = 14;
const minimumExercised = 20;

type Random = {
  readonly below: (limit: number) => number;
  readonly chance: (probability: number) => boolean;
};

// mulberry32: a small seeded generator, so a failing seed reproduces.
function seededRandom(seed: number): Random {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    below: (limit) => Math.floor(next() * limit),
    chance: (probability) => next() < probability,
  };
}

function dayOf(index: number): string {
  const month = String(1 + Math.floor(index / 28)).padStart(2, "0");
  const day = String(1 + (index % 28)).padStart(2, "0");
  return `2024-${month}-${day}`;
}

// The generator keeps its own picture of the open lots, so it can write annotations that name
// lots still open and know which sales the strict method must refuse.
type ModelLot = {
  readonly id: number;
  readonly price: number;
  readonly date: string;
  readonly quantity: number;
};

type Model = {
  lots: ModelLot[];
  /** 1 while long lots are open, -1 while short lots are open, 0 when flat. */
  side: -1 | 0 | 1;
  nextId: number;
};

type Generated = {
  readonly source: string;
  readonly model: Model;
  /** Indexes of the transactions strict booking must report as ambiguous. */
  readonly ambiguousAt: readonly number[];
  /** Strict sales that had several candidates and still were not ambiguous. */
  readonly settledAmongSeveral: number;
};

type Closing = {
  readonly ambiguous: boolean;
  readonly settledAmongSeveral: boolean;
  readonly remaining: number;
};

function totalOf(lots: readonly ModelLot[]): number {
  return lots.reduce((sum, lot) => sum + lot.quantity, 0);
}

function closingOrder(lots: readonly ModelLot[], method: BookingMethod): readonly ModelLot[] {
  const oldestFirst = lots.toSorted(
    (left, right) => left.date.localeCompare(right.date) || left.id - right.id,
  );
  return method === "lifo" ? oldestFirst.toReversed() : oldestFirst;
}

function closeInModel(
  model: Model,
  candidates: readonly ModelLot[],
  quantity: number,
  method: BookingMethod,
): Closing {
  const total = totalOf(candidates);
  const ambiguous = method === "strict" && candidates.length > 1 && quantity < total;
  const settledAmongSeveral = method === "strict" && candidates.length > 1 && !ambiguous;
  let remaining = quantity;
  const closed = new Map<number, number>();
  for (const lot of closingOrder(candidates, ambiguous ? "fifo" : method)) {
    const taken = Math.min(lot.quantity, remaining);
    closed.set(lot.id, taken);
    remaining -= taken;
  }
  model.lots = model.lots.flatMap((lot) => {
    const left = lot.quantity - (closed.get(lot.id) ?? 0);
    return left === 0 ? [] : [{ ...lot, quantity: left }];
  });
  return { ambiguous, settledAmongSeveral, remaining };
}

function openInModel(model: Model, lot: Omit<ModelLot, "id">, side: 1 | -1): void {
  model.lots.push({ ...lot, id: model.nextId });
  model.nextId += 1;
  model.side = side;
}

function settleSide(model: Model): void {
  if (model.lots.length === 0) {
    model.side = 0;
  }
}

// Every posting writes a cost: an elided posting against a lot price with no cost is refused by
// balancing, and the unit tests cover lots without a cost.
function costFor(random: Random): string {
  return random.chance(0.5)
    ? ` @ USD ${10 + random.below(30)}.00`
    : ` @@ USD ${10 + random.below(300)}.00`;
}

type Event = {
  readonly text: string;
  readonly ambiguous: boolean;
  readonly settledAmongSeveral: boolean;
};

function transaction(date: string, title: string, amountText: string): string {
  return `${date} ${title}\n  Assets:Broker  ${amountText}\n  Assets:Cash\n`;
}

function buyEvent(
  random: Random,
  model: Model,
  method: BookingMethod,
  index: number,
  date: string,
): Event {
  const quantity = 1 + random.below(9);
  const price = 10 + random.below(30);
  const lotDate = random.chance(0.3) ? dayOf(random.below(index + 1)) : date;
  let closing: Closing = { ambiguous: false, settledAmongSeveral: false, remaining: quantity };
  if (model.side < 0) {
    closing = closeInModel(model, model.lots, quantity, method);
    settleSide(model);
  }
  if (closing.remaining > 0) {
    openInModel(model, { price, date: lotDate, quantity: closing.remaining }, 1);
  }
  return {
    text: transaction(
      date,
      "Buy",
      `${quantity} ACME {USD ${price}.00} [${lotDate}] @ USD ${price}.00`,
    ),
    ambiguous: closing.ambiguous,
    settledAmongSeveral: closing.settledAmongSeveral,
  };
}

function saleEvent(
  random: Random,
  model: Model,
  method: BookingMethod,
  date: string,
  quantity: number,
  annotation: string,
  candidates: readonly ModelLot[],
): Event {
  const closing =
    model.side > 0
      ? closeInModel(model, candidates, quantity, method)
      : { ambiguous: false, settledAmongSeveral: false, remaining: quantity };
  settleSide(model);
  if (closing.remaining > 0 && annotation === "") {
    openInModel(model, { price: 0, date, quantity: closing.remaining }, -1);
  }
  return {
    text: transaction(date, "Sell", `-${quantity} ACME${annotation}${costFor(random)}`),
    ambiguous: closing.ambiguous,
    settledAmongSeveral: closing.settledAmongSeveral,
  };
}

function annotatedSaleEvent(
  random: Random,
  model: Model,
  method: BookingMethod,
  date: string,
): Event {
  const target = model.lots[random.below(model.lots.length)];
  if (target === undefined) {
    return saleEvent(random, model, method, date, 1 + random.below(9), "", model.lots);
  }
  const byPrice = random.chance(0.6);
  const byDate = !byPrice || random.chance(0.4);
  const parts = [
    ...(byPrice ? [`{USD ${target.price}.00}`] : []),
    ...(byDate ? [`[${target.date}]`] : []),
  ];
  const candidates = model.lots.filter(
    (lot) => (!byPrice || lot.price === target.price) && (!byDate || lot.date === target.date),
  );
  const quantity = 1 + random.below(totalOf(candidates));
  return saleEvent(random, model, method, date, quantity, ` ${parts.join(" ")}`, candidates);
}

function plainSaleEvent(
  random: Random,
  model: Model,
  method: BookingMethod,
  date: string,
  quantity: number,
): Event {
  return saleEvent(random, model, method, date, quantity, "", model.lots);
}

function buyChanceOf(side: Model["side"]): number {
  if (side === 0) {
    return 0.65;
  }
  return side < 0 ? 0.5 : 0.4;
}

function nextEvent(
  random: Random,
  model: Model,
  method: BookingMethod,
  index: number,
  date: string,
): Event {
  if (random.chance(buyChanceOf(model.side))) {
    return buyEvent(random, model, method, index, date);
  }
  if (model.side <= 0) {
    return plainSaleEvent(random, model, method, date, 1 + random.below(9));
  }
  const roll = random.below(100);
  if (method === "strict" && roll < 40) {
    return plainSaleEvent(random, model, method, date, totalOf(model.lots));
  }
  if (roll < (method === "strict" ? 70 : 40)) {
    return annotatedSaleEvent(random, model, method, date);
  }
  return plainSaleEvent(random, model, method, date, 1 + random.below(9));
}

function tagFor(method: BookingMethod | undefined): string {
  return method === undefined ? "" : `  ; booking: ${method}`;
}

function generateJournal(seed: number, tagged: BookingMethod | undefined): Generated {
  const random = seededRandom(seed);
  const method = tagged ?? "fifo";
  const model: Model = { lots: [], side: 0, nextId: 0 };
  const blocks = [`account Assets:Broker${tagFor(tagged)}\n`];
  const ambiguousAt: number[] = [];
  let settledAmongSeveral = 0;
  for (let index = 0; index < eventCount; index += 1) {
    const event = nextEvent(random, model, method, index, dayOf(index));
    blocks.push(event.text);
    if (event.ambiguous) {
      ambiguousAt.push(index);
    }
    if (event.settledAmongSeveral) {
      settledAmongSeveral += 1;
    }
  }
  return { source: blocks.join("\n"), model, ambiguousAt, settledAmongSeveral };
}

// Views, compared and keyed by row: a view is a new object on every read.
function transactionsOf(run: LotsRun): readonly (readonly PostingView[])[] {
  return run.result.use(journalTablesKey).transactions.map((entry) => entry.postings);
}

function brokerPostings(run: LotsRun): readonly PostingView[] {
  return transactionsOf(run).flatMap((postings) => postings.slice(0, 1));
}

// A posting's disposals, from the plugin service by the posting's row, in the order it made them.
function disposalsOf(run: LotsRun, posting: PostingView): readonly Disposal[] {
  return run.disposals.filter((disposal) => disposal.posting.row === posting.row);
}

function sumOf(values: readonly bigint[]): bigint {
  return values.reduce((sum, value) => sum + value, 0n);
}

// A lot's original size is what is still open plus what later postings closed of it.
function unitsOpenedBy(run: LotsRun, posting: PostingView): bigint {
  const stillOpen = sumOf(
    run.openLots
      .filter((lot) => lot.acquiredBy.row === posting.row)
      .map((lot) => lot.quantity.quantity),
  );
  const closedLater = sumOf(
    run.disposals
      .filter((disposal) => disposal.lot.acquiredBy.row === posting.row)
      .map((disposal) => disposal.quantity.quantity),
  );
  return stillOpen - closedLater;
}

function checkConservation(run: LotsRun, message: string): void {
  const written = sumOf(brokerPostings(run).map((posting) => posting.amount?.value.quantity ?? 0n));
  expect(sumOf(run.openLots.map((lot) => lot.quantity.quantity)), message).toBe(written);
  for (const posting of brokerPostings(run)) {
    const closed = sumOf(disposalsOf(run, posting).map((disposal) => disposal.quantity.quantity));
    expect(closed + unitsOpenedBy(run, posting), message).toBe(
      posting.amount?.value.quantity ?? 0n,
    );
  }
}

function dateText(date: CalendarDate): string {
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

function checkAgainstModel(run: LotsRun, generated: Generated, method: BookingMethod): void {
  const message = `open lots of ${generated.source}`;
  const expected = closingOrder(generated.model.lots, method).map(
    (lot) => `${lot.date} ${lot.quantity * generated.model.side}`,
  );
  const shown = run.openLots.map((lot) => `${dateText(lot.date)} ${lot.quantity.quantity}`);
  expect(shown, message).toEqual(expected);
}

function checkStrictDiagnostics(run: LotsRun, generated: Generated, message: string): void {
  const sales = transactionsOf(run);
  const reported = run.result.diagnostics
    .filter((diagnostic) => diagnostic.code === "lots/ambiguous-sale")
    .map((diagnostic) =>
      sales.findIndex((postings) => postings[0]?.start === diagnostic.span.start),
    );
  expect(reported, message).toEqual(generated.ambiguousAt);
}

type LotKey = { readonly date: CalendarDate; readonly index: number };

function compareKeys(left: LotKey, right: LotKey): number {
  return (
    left.date.year - right.date.year ||
    left.date.month - right.date.month ||
    left.date.day - right.date.day ||
    left.index - right.index
  );
}

function sizeOf(run: LotsRun, lot: Lot): bigint {
  return unitsOpenedBy(run, lot.acquiredBy);
}

// After each unannotated closing, no lot still open may have been due before a lot it closed.
function checkClosingOrder(run: LotsRun, method: "fifo" | "lifo", message: string): number {
  const postings = brokerPostings(run);
  const indexOf = new Map(postings.map((posting, index) => [posting.row, index]));
  const everyLot = [...run.openLots, ...run.disposals.map((disposal) => disposal.lot)];
  let checked = 0;
  for (const posting of postings) {
    const closed = disposalsOf(run, posting);
    const closingIndex = indexOf.get(posting.row) ?? 0;
    if (closed.length === 0 || posting.lot !== undefined) {
      continue;
    }
    checked += 1;
    const closedPostings = new Set(closed.map((disposal) => disposal.lot.acquiredBy.row));
    const stillOpen = everyLot.filter((lot) => {
      const acquiredAt = indexOf.get(lot.acquiredBy.row) ?? 0;
      const closedByNow = sumOf(
        run.disposals
          .filter(
            (disposal) =>
              disposal.lot.acquiredBy.row === lot.acquiredBy.row &&
              (indexOf.get(disposal.posting.row) ?? 0) <= closingIndex,
          )
          .map((disposal) => disposal.quantity.quantity),
      );
      return (
        acquiredAt < closingIndex &&
        !closedPostings.has(lot.acquiredBy.row) &&
        sizeOf(run, lot) + closedByNow !== 0n
      );
    });
    for (const open of stillOpen) {
      for (const taken of closed) {
        const openKey = { date: open.date, index: indexOf.get(open.acquiredBy.row) ?? 0 };
        const takenKey = {
          date: taken.lot.date,
          index: indexOf.get(taken.lot.acquiredBy.row) ?? 0,
        };
        const order = compareKeys(openKey, takenKey);
        expect(method === "fifo" ? order > 0 : order < 0, message).toBe(true);
      }
    }
  }
  return checked;
}

function sameRational(left: Rational, right: Rational): boolean {
  return left.numerator * right.denominator === right.numerator * left.denominator;
}

// Returns how many sales named lots.
function checkAnnotatedSales(run: LotsRun, message: string): number {
  let named = 0;
  for (const posting of brokerPostings(run)) {
    const written = posting.lot;
    const closed = disposalsOf(run, posting);
    if (
      written === undefined ||
      closed.length === 0 ||
      (posting.amount?.value.quantity ?? 0n) > 0n
    ) {
      continue;
    }
    named += 1;
    for (const { lot } of closed) {
      if (written.price !== undefined) {
        const price = lot.price?.perUnit;
        expect(
          price !== undefined && sameRational(price, rationalOfAmount(written.price.amount.value)),
          message,
        ).toBe(true);
      }
      if (written.date !== undefined) {
        expect(dateText(lot.date), message).toBe(dateText(written.date));
      }
    }
  }
  return named;
}

function checkGains(run: LotsRun, message: string): void {
  for (const { proceeds, basis, gain } of run.disposals) {
    if (proceeds === undefined || basis === undefined) {
      expect(gain, message).toBeUndefined();
      continue;
    }
    const minusBasis = multiplyRationals(basis.quantity, { numerator: -1n, denominator: 1n });
    expect(gain?.commodity, message).toBe(proceeds.commodity);
    expect(
      gain !== undefined &&
        sameRational(gain.quantity, addRationals(proceeds.quantity, minusBasis)),
      message,
    ).toBe(true);
  }
}

type Tally = Record<string, number>;

function count(tally: Tally, name: string, amount: number): void {
  tally[name] = (tally[name] ?? 0) + amount;
}

function shortLotsOpened(run: LotsRun): boolean {
  return [...run.openLots, ...run.disposals.map((disposal) => disposal.lot)].some(
    (lot) => lot.quantity.quantity < 0n,
  );
}

function shortsCovered(run: LotsRun): boolean {
  return run.disposals.some((disposal) => disposal.quantity.quantity > 0n);
}

const methods: readonly (BookingMethod | undefined)[] = [undefined, "fifo", "lifo", "strict"];

async function runsFor(
  tagged: BookingMethod | undefined,
): Promise<readonly (readonly [number, Generated, LotsRun])[]> {
  return Promise.all(
    Array.from({ length: seedCount }, async (_, seed) => {
      const generated = generateJournal(seed, tagged);
      return [seed, generated, await runLots(generated.source)] as const;
    }),
  );
}

describe("lots properties", () => {
  it.each(methods)("holds every property under booking %s", async (tagged) => {
    const label = tagged ?? "default";
    const method = tagged ?? "fifo";
    const record: Tally = {};
    for (const [seed, generated, run] of await runsFor(tagged)) {
      const message = `seed ${seed} under ${label}:\n${generated.source}`;
      expect(
        run.rules.filter((rule) => rule !== "lots/ambiguous-sale"),
        message,
      ).toEqual([]);
      checkConservation(run, message);
      checkAgainstModel(run, generated, method);
      checkGains(run, message);
      checkStrictDiagnostics(run, generated, message);
      count(record, "runs", 1);
      count(record, "short lots opened", shortLotsOpened(run) ? 1 : 0);
      count(record, "shorts covered", shortsCovered(run) ? 1 : 0);
      count(record, "sales naming lots", checkAnnotatedSales(run, message) > 0 ? 1 : 0);
      count(record, "ambiguous sales reported", generated.ambiguousAt.length > 0 ? 1 : 0);
      count(
        record,
        "strict sales settled among several",
        generated.settledAmongSeveral > 0 ? 1 : 0,
      );
      if (method === "fifo" || method === "lifo") {
        count(
          record,
          "closing orders checked",
          checkClosingOrder(run, method, message) > 0 ? 1 : 0,
        );
      }
    }
    expect(record["runs"]).toBe(seedCount);
    expect(record["short lots opened"]).toBeGreaterThanOrEqual(minimumExercised);
    expect(record["shorts covered"]).toBeGreaterThanOrEqual(minimumExercised);
    expect(record["sales naming lots"]).toBeGreaterThanOrEqual(minimumExercised);
    if (method === "strict") {
      expect(record["ambiguous sales reported"]).toBeGreaterThanOrEqual(minimumExercised);
      expect(record["strict sales settled among several"]).toBeGreaterThanOrEqual(minimumExercised);
    } else {
      expect(record["ambiguous sales reported"]).toBe(0);
      expect(record["closing orders checked"]).toBeGreaterThanOrEqual(minimumExercised);
    }
  });
});

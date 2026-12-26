import fc from "fast-check";
import type {
  Amount,
  SpanIssue,
  PeriodicPostingView,
  PeriodicTransactionView,
  PostingView,
  TransactionView,
} from "@ledgerlib/core";
import { createHost, journalTablesKey, parse, periodicTransactionsOf } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { balancedAmountsKey, balancingPlugin, filledAmountsKey } from "./balancing.js";
import type { BalancedAmounts } from "./balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";

/*
 * Balancing's results on generated journals, checked with arithmetic of the test's own: each
 * written posting's weight by the rule below, and exact sums per commodity over a common scale,
 * independent of the plugin's weighing and summing.
 */

const parameters = propertyParameters(process.env);

const host = createHost({ plugins: [commoditiesPlugin, balancingPlugin] });

/** Exact sums per commodity, in the order each commodity first appears, at the largest scale seen. */
function sumsOf(amounts: Iterable<Amount>): Map<string, Amount> {
  const sums = new Map<string, Amount>();
  for (const amount of amounts) {
    const running = sums.get(amount.commodity);
    if (running === undefined) {
      sums.set(amount.commodity, amount);
      continue;
    }
    const scale = Math.max(running.scale, amount.scale);
    const quantity =
      running.quantity * 10n ** BigInt(scale - running.scale) +
      amount.quantity * 10n ** BigInt(scale - amount.scale);
    sums.set(amount.commodity, { quantity, scale, commodity: amount.commodity });
  }
  return sums;
}

/** An amount's value as a fraction in lowest terms, so equal values at different scales compare equal. */
function valueOf({ quantity, scale, commodity }: Amount): string {
  let numerator = quantity;
  let places = scale;
  while (places > 0 && numerator % 10n === 0n) {
    numerator /= 10n;
    places -= 1;
  }
  return `${String(numerator)}e-${String(places)} ${commodity}`;
}

/** `amount` times a price: the quantities multiply, the scales add, and the price names the commodity. */
const times = (amount: Amount, price: Amount): Amount => ({
  quantity: amount.quantity * price.quantity,
  scale: amount.scale + price.scale,
  commodity: price.commodity,
});

/**
 * A written posting's weight, by the rule PROVENANCE.md states from the ledger 3 manual (sections
 * 5.12 Explicit posting costs, 5.14 Total posting costs, 5.16 Commodity prices and 5.17 Prices
 * versus costs): the lot price times the quantity when the lot price is in the cost's commodity
 * or there is no cost; otherwise the cost, `@` times the quantity and `@@` signed as the
 * quantity; otherwise the amount itself.
 */
function writtenWeightOf(posting: PostingView | PeriodicPostingView): Amount {
  const amount = posting.amount?.value;
  if (amount === undefined) {
    throw new Error("an elided posting has no written weight");
  }
  const lotPrice = posting.lot?.price?.amount.value;
  const cost = posting.cost;
  if (
    lotPrice !== undefined &&
    (cost === undefined || cost.amount.value.commodity === lotPrice.commodity)
  ) {
    return times(amount, lotPrice);
  }
  if (cost === undefined) {
    return amount;
  }
  if (cost.kind === "unit") {
    return times(amount, cost.amount.value);
  }
  const total = cost.amount.value;
  return amount.quantity < 0n ? { ...total, quantity: -total.quantity } : total;
}

const nonZero = (sums: Map<string, Amount>): Amount[] =>
  [...sums.values()].filter(({ quantity }) => quantity !== 0n);

const within = (
  diagnostic: SpanIssue,
  transaction: TransactionView | PeriodicTransactionView,
): boolean => transaction.start <= diagnostic.span.start && diagnostic.span.end <= transaction.end;

// The generator of the balancing plugin's own generated case, as it was before the hashes went.
const commodities = ["USD", "EUR", "$", "ACME", ""] as const;

/** A quantity's text at a scale, with an optional sign, such as `-12.0400`. */
function quantityText(quantity: bigint, scale: number): string {
  const digits = (quantity < 0n ? -quantity : quantity).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const text = scale === 0 ? whole : `${whole}.${digits.slice(digits.length - scale)}`;
  return quantity < 0n ? `-${text}` : text;
}

function amountText(quantity: bigint, scale: number, commodity: string): string {
  const number = quantityText(quantity, scale);
  if (commodity === "") {
    return number;
  }
  return commodity === "$" ? number.replace(/^(-?)/, "$1$") : `${number} ${commodity}`;
}

const quantities = fc.oneof(
  fc.bigInt({ min: -1000n, max: 1000n }),
  fc.bigInt({ min: -(2n ** 53n), max: 2n ** 53n }),
  fc.bigInt({ min: -(10n ** 24n), max: 10n ** 24n }),
);

const writtenAmounts = fc
  .record({
    quantity: quantities,
    scale: fc.oneof(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 22 })),
    commodity: fc.constantFrom(...commodities),
  })
  .map(({ quantity, scale, commodity }) => ({
    text: amountText(quantity, scale, commodity),
    commodity,
  }));

const prices = fc.record({
  quantity: fc.oneof(
    fc.bigInt({ min: 0n, max: 100_000n }),
    fc.bigInt({ min: 0n, max: 10n ** 20n }),
  ),
  scale: fc.integer({ min: 0, max: 6 }),
  commodity: fc.constantFrom("USD", "EUR", "$"),
  fixated: fc.boolean(),
});

const postings = fc
  .record({
    account: fc.constantFrom("Assets:Bank:Checking", "Assets:Brokerage", "Equity:Opening"),
    amount: fc.option(writtenAmounts, { nil: undefined, freq: 4 }),
    lot: fc.option(prices, { nil: undefined, freq: 3 }),
    cost: fc.option(fc.tuple(prices, fc.boolean()), { nil: undefined, freq: 3 }),
  })
  .map(({ account, amount, lot, cost }) => {
    if (amount === undefined) {
      return `    ${account}`;
    }
    const priced = amount.commodity === "ACME";
    const lotText =
      priced && lot !== undefined
        ? ` {${lot.fixated ? "=" : ""}${amountText(lot.quantity, lot.scale, lot.commodity)}}`
        : "";
    const costText =
      priced && cost !== undefined
        ? ` ${cost[1] ? "@@" : "@"} ${cost[0].fixated ? "=" : ""}${amountText(cost[0].quantity, cost[0].scale, cost[0].commodity)}`
        : "";
    return `    ${account}    ${amount.text}${lotText}${costText}`;
  });

/**
 * Added to the restored generator so that `unfillable` and its near miss are reached: a
 * cancelling pair in one commodity, then either a zero or a second cancelling pair in another,
 * and one elided posting, in any order.
 */
const zeroTransactions = fc
  .record({
    pair: fc.constantFrom(...commodities),
    other: fc.constantFrom(...commodities),
    quantity: fc.bigInt({ min: 0n, max: 1000n }),
    otherQuantity: fc.option(fc.bigInt({ min: 1n, max: 1000n }), { nil: undefined }),
    scale: fc.integer({ min: 0, max: 2 }),
  })
  .filter(({ pair, other }) => pair !== other)
  .chain(({ pair, other, quantity, otherQuantity, scale }) => {
    const others =
      otherQuantity === undefined
        ? [`    Equity:Opening    ${amountText(0n, scale, other)}`]
        : [
            `    Equity:Opening    ${amountText(otherQuantity, scale, other)}`,
            `    Income:Interest    ${amountText(-otherQuantity, scale, other)}`,
          ];
    const lines = [
      `    Assets:Bank:Checking    ${amountText(quantity, scale, pair)}`,
      `    Assets:Brokerage    ${amountText(-quantity, scale, pair)}`,
      ...others,
      "    Expenses:Fees",
    ];
    return fc.shuffledSubarray(lines, { minLength: lines.length, maxLength: lines.length });
  });

/** Transactions of any balance, with elided postings, lots, costs and quantities past 2^53. */
const balancingJournals = fc
  .array(
    fc.oneof(
      { weight: 4, arbitrary: fc.array(postings, { minLength: 1, maxLength: 5 }) },
      { weight: 1, arbitrary: zeroTransactions },
    ),
    { minLength: 1, maxLength: 4 },
  )
  .map((transactions) =>
    transactions
      .map((lines) => ["2024-01-15 Example", ...lines].join("\n"))
      .join("\n\n")
      .concat("\n"),
  );

type Reached = Map<string, number>;

/** Checks one transaction's results; names what it found, for the coverage counts. */
function checkTransaction(
  transaction: TransactionView | PeriodicTransactionView,
  balanced: BalancedAmounts,
  filled: (posting: PostingView | PeriodicPostingView) => readonly Amount[] | undefined,
  codes: ReadonlySet<string>,
): string {
  const elided = transaction.postings.filter((posting) => posting.amount === undefined);
  const written = transaction.postings.filter((posting) => posting.amount !== undefined);
  const context = transaction.text;
  // The plugin service weighs each written posting as the rule above does.
  for (const posting of written) {
    expect(balanced.weightsOf(posting).map(valueOf), context).toEqual([
      valueOf(writtenWeightOf(posting)),
    ]);
  }
  const writtenWeights = written.map(writtenWeightOf);
  const writtenSums = sumsOf(writtenWeights);
  const lotWithoutCost = written.some(
    (posting) => posting.lot?.price !== undefined && posting.cost === undefined,
  );
  // Nothing is left to fill one elided posting: zero in two or more commodities, one weight zero.
  const unfillable =
    elided.length === 1 &&
    !lotWithoutCost &&
    writtenSums.size >= 2 &&
    nonZero(writtenSums).length === 0 &&
    writtenWeights.some(({ quantity }) => quantity === 0n);
  expect(codes.has("balancing/unfillable"), context).toBe(unfillable);
  if (codes.size === 0) {
    // The written weights and the filled amounts add up to zero in every commodity.
    const all = sumsOf([
      ...writtenWeights,
      ...elided.flatMap((posting) => balanced.weightsOf(posting)),
    ]);
    expect(nonZero(all).map(valueOf), context).toEqual([]);
    if (elided.length === 1 && elided[0] !== undefined) {
      // The one elided posting is filled with the negation of the others' non-zero sums.
      const expected = nonZero(writtenSums).map(({ quantity, scale, commodity }) =>
        valueOf({ quantity: -quantity, scale, commodity }),
      );
      expect((filled(elided[0]) ?? []).map(valueOf).toSorted(), context).toEqual(
        expected.toSorted(),
      );
      return "filled";
    }
    expect(elided, context).toEqual([]);
    return "balanced";
  }
  // Every balancing diagnostic names something the test can see in the transaction.
  for (const code of codes) {
    if (code === "balancing/unbalanced") {
      expect(elided, context).toEqual([]);
      expect(nonZero(writtenSums).length, context).toBeGreaterThan(0);
    } else if (code === "balancing/implied-cost") {
      // Exactly two commodities are off, one each way, as ledger reads a cost between them.
      expect(elided, context).toEqual([]);
      expect(
        nonZero(writtenSums)
          .map(({ quantity }) => quantity > 0n)
          .toSorted(),
        context,
      ).toEqual([false, true]);
    } else if (code === "balancing/multiple-elided") {
      expect(elided.length, context).toBeGreaterThan(1);
    } else if (code === "balancing/elided-against-lot-price") {
      expect(elided.length, context).toBeGreaterThan(0);
      expect(lotWithoutCost, context).toBe(true);
    } else if (code !== "balancing/unfillable") {
      expect.fail(`a balancing diagnostic the test does not know: ${code}`);
    }
  }
  return [...codes].join(" ");
}

async function checkJournal(source: string, reached: Reached): Promise<void> {
  const result = await host.run(journalSetOf(parse(source)));
  const balanced = result.use(balancedAmountsKey);
  const tables = result.use(journalTablesKey);
  const balancing = result.diagnostics.filter(({ code }) => code.startsWith("balancing/"));
  for (const transaction of tables.transactions) {
    const codes = new Set(
      balancing.filter((found) => within(found, transaction)).map(({ code }) => code),
    );
    const found = checkTransaction(
      transaction,
      balanced,
      (posting) =>
        posting.table === "posting" ? result.annotation(posting, filledAmountsKey) : undefined,
      codes,
    );
    reached.set(found, (reached.get(found) ?? 0) + 1);
  }
}

/** The journal with every transaction's header made `~ monthly`, so each is a periodic transaction. */
const asPeriodic = (source: string): string =>
  source.replaceAll(/^\d{4}[-/]\d{2}[-/]\d{2}[^\n]*$/gmu, "~ monthly");

/** Checks every periodic transaction as a transaction is checked, its fills read from the plugin service alone. */
async function checkPeriodicJournal(source: string, reached: Reached): Promise<void> {
  const result = await host.run(journalSetOf(parse(asPeriodic(source))));
  const balanced = result.use(balancedAmountsKey);
  const tables = result.use(journalTablesKey);
  const balancing = result.diagnostics.filter(({ code }) => code.startsWith("balancing/"));
  for (const periodic of periodicTransactionsOf(tables)) {
    const codes = new Set(
      balancing.filter((found) => within(found, periodic)).map(({ code }) => code),
    );
    const found = checkTransaction(
      periodic,
      balanced,
      (posting) => balanced.amountsOf(posting),
      codes,
    );
    reached.set(found, (reached.get(found) ?? 0) + 1);
  }
}

describe(`balancing generated journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, () => {
  it("sums every balanced transaction to zero, fills each elided posting with the rest's negation, and names a cause for every diagnostic", async () => {
    const reached: Reached = new Map();
    await fc.assert(
      fc.asyncProperty(generatedJournals, async ({ readableSource, mixedSource }) => {
        await checkJournal(readableSource, reached);
        await checkJournal(mixedSource, reached);
      }),
      parameters,
    );
    // The shared generators reach balanced, filled and lot-price transactions.
    for (const what of ["balanced", "filled", "balancing/elided-against-lot-price"]) {
      expect(reached.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns / 20);
    }
  });

  it("does the same on transactions of any balance and size", async () => {
    const reached: Reached = new Map();
    await fc.assert(
      fc.asyncProperty(balancingJournals, async (source) => {
        await checkJournal(source, reached);
      }),
      parameters,
    );
    // This generator reaches the diagnostics the shared ones do not, unfillable among them.
    for (const what of [
      "filled",
      "balancing/unbalanced",
      "balancing/multiple-elided",
      "balancing/unfillable",
    ]) {
      expect(reached.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns / 20);
    }
  });

  it("does the same on periodic transactions, whose fills only the service holds", async () => {
    const reached: Reached = new Map();
    await fc.assert(
      fc.asyncProperty(balancingJournals, async (source) => {
        await checkPeriodicJournal(source, reached);
      }),
      parameters,
    );
    for (const what of [
      "filled",
      "balancing/unbalanced",
      "balancing/multiple-elided",
      "balancing/unfillable",
    ]) {
      expect(reached.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns / 20);
    }
  });
});

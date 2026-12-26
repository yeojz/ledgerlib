import fc from "fast-check";
import type { Amount, JournalTables, PostingView } from "@ledgerlib/core";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  addMeasuredInto,
  measuredAmountsOfPosting,
  measuredCommodities,
  nonZeroByCommodity,
} from "./commodity-totals.js";
import type { MeasuredTotal, PostingMeasure } from "./commodity-totals.js";
import { balancedAmountsKey, balancingPlugin, filledAmountsKey } from "../balancing/balancing.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";

/*
 * Commodity totals on generated journals, checked against a naive exact sum written here. The
 * amounts that count are the ones the plugin documents: under `amount`, each posting's written
 * amount, or for an elided posting the amounts balancing filled it with; under `basis`, each
 * posting's weight as the balancing plugin service reports it. Zero totals are left out, and the
 * totals come in code-point order of their commodities.
 */

const parameters = propertyParameters(process.env);

const host = createHost({ plugins: [commoditiesPlugin, balancingPlugin] });

const measures: readonly PostingMeasure[] = ["amount", "basis"];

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

/** Code-point order of commodities, as the totals come. */
function byCommodity(left: Amount, right: Amount): number {
  if (left.commodity === right.commodity) {
    return 0;
  }
  return left.commodity < right.commodity ? -1 : 1;
}

/** The naive sum: exact, per commodity, at the largest scale seen, zero sums dropped, in code-point order. */
function naiveTotals(amounts: Iterable<Amount>): string[] {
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
  return [...sums.values()]
    .filter(({ quantity }) => quantity !== 0n)
    .toSorted(byCommodity)
    .map(valueOf);
}

/** What counts for one posting under each measure, read from the view and the balancing plugin service. */
function countedAmounts(
  posting: PostingView,
  measure: PostingMeasure,
  balanced: BalancedAmounts,
  filled: readonly Amount[] | undefined,
): readonly Amount[] {
  if (measure === "basis") {
    return balanced.weightsOf(posting);
  }
  return posting.amount === undefined ? (filled ?? []) : [posting.amount.value];
}

async function checkJournal(source: string, reached: Map<string, number>): Promise<void> {
  const result = await host.run(journalSetOf(parse(source)));
  const tables: JournalTables = result.use(journalTablesKey);
  const balanced = result.use(balancedAmountsKey);
  const postings = tables.transactions.flatMap((transaction) => transaction.postings);
  for (const measure of measures) {
    const totals = new Map<string, MeasuredTotal>();
    for (const posting of postings) {
      addMeasuredInto(totals, measuredAmountsOfPosting(posting, balanced, measure));
    }
    const expected = naiveTotals(
      postings.flatMap((posting) =>
        countedAmounts(posting, measure, balanced, result.annotation(posting, filledAmountsKey)),
      ),
    );
    const totalled = nonZeroByCommodity(totals);
    expect(totalled.map(valueOf), `${measure}: ${source}`).toEqual(expected);
    // Every commodity with a total is one the reports are told about.
    const commodities = measuredCommodities(tables, balanced, measure);
    for (const { commodity } of totalled) {
      expect(commodities.has(commodity), `${measure} ${commodity}: ${source}`).toBe(true);
    }
    const what = `${measure} ${expected.length > 1 ? "several" : String(expected.length)}`;
    reached.set(what, (reached.get(what) ?? 0) + 1);
    const totalsKey = `${measure} non-zero totals`;
    reached.set(totalsKey, (reached.get(totalsKey) ?? 0) + expected.length);
  }
}

// The generator of the commodity totals plugin's own generated case, as it was before the hashes went.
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
  fc.constant(0n),
  fc.bigInt({ min: -1000n, max: 1000n }),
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
  quantity: fc.oneof(fc.bigInt({ min: 0n, max: 1000n }), fc.bigInt({ min: 0n, max: 10n ** 20n })),
  scale: fc.integer({ min: 0, max: 6 }),
  commodity: fc.constantFrom("USD", "EUR", "$"),
  fixated: fc.boolean(),
});

const postings = fc
  .record({
    account: fc.constantFrom("Assets:Bank:Checking", "Assets:Brokerage", "Equity:Opening"),
    amount: fc.option(writtenAmounts, { nil: undefined, freq: 4 }),
    lot: fc.option(prices, { nil: undefined, freq: 2 }),
    cost: fc.option(fc.tuple(prices, fc.boolean()), { nil: undefined, freq: 2 }),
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

/** Transactions of any balance, with elided postings, lots, costs, fixations, zeros and quantities past 15 digits. */
const measuredJournals = fc
  .array(fc.array(postings, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 4 })
  .map((transactions) =>
    transactions
      .map((lines) => ["2024-01-15 Example", ...lines].join("\n"))
      .join("\n\n")
      .concat("\n"),
  );

describe(`commodity totals of generated journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, () => {
  it("add up each commodity exactly as a naive sum of the counted amounts does", async () => {
    const reached = new Map<string, number>();
    await fc.assert(
      fc.asyncProperty(generatedJournals, async ({ readableSource, mixedSource }) => {
        await checkJournal(readableSource, reached);
        await checkJournal(mixedSource, reached);
      }),
      parameters,
    );
    // The shared generators reach totals in several commodities, and non-zero totals under both measures.
    expect(reached.get("amount several") ?? 0).toBeGreaterThan(parameters.numRuns / 20);
    for (const measure of measures) {
      const what = `${measure} non-zero totals`;
      expect(reached.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns / 20);
    }
  });

  it("do the same on transactions of any balance and size", async () => {
    const reached = new Map<string, number>();
    await fc.assert(
      fc.asyncProperty(measuredJournals, async (source) => {
        await checkJournal(source, reached);
      }),
      parameters,
    );
    // This generator reaches several commodities under both measures.
    for (const what of [
      "amount several",
      "basis several",
      "amount non-zero totals",
      "basis non-zero totals",
    ]) {
      expect(reached.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns / 20);
    }
  });
});

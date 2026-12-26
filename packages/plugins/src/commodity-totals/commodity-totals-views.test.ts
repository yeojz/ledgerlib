import type { PostingView, RunResult } from "@ledgerlib/core";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { measuredAmountsOfPosting, measuredCommodities } from "./commodity-totals.js";
import type { MeasuredAmount, PostingMeasure } from "./commodity-totals.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { largeNumbers } from "../../test-support/balancing-cases.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(
  join(import.meta.dirname, "../../test-support/saved"),
  "commodity-totals-views",
);

/*
 * Commodity totals' journal readers over views and columns give the outputs saved on main
 * while they were compared with their frozen tree-based reference: the
 * commodities measured over the journal, as an ordered list under both measures, and the
 * measured amounts of every posting, asked by view.
 */

const host = createHost({ plugins: [commoditiesPlugin, balancingPlugin] });

const measures: readonly PostingMeasure[] = ["amount", "basis"];

/** The moved reader over one journal of a run, with the balancing plugin service given. */
function movedCommodities(
  result: RunResult,
  name: string,
  balanced: BalancedAmounts,
  measure: PostingMeasure,
): readonly string[] {
  return [...measuredCommodities(result.useIn(name, journalTablesKey), balanced, measure)];
}

function postingViews(result: RunResult, name: string): PostingView[] {
  return result
    .useIn(name, journalTablesKey)
    .transactions.flatMap((transaction) => transaction.postings);
}

const plain = (measured: readonly MeasuredAmount[]): unknown =>
  measured.map(({ amount, fixation }) => [
    String(amount.quantity),
    amount.scale,
    amount.commodity,
    fixation === undefined
      ? undefined
      : [
          fixation.commodity,
          String(fixation.perUnit.numerator),
          String(fixation.perUnit.denominator),
        ],
  ]);

type Outcome = {
  readonly commodities: readonly (readonly [PostingMeasure, readonly string[]])[];
  readonly postings: readonly (readonly [string, unknown])[];
};

function outcomeOf(result: RunResult, name: string): Outcome {
  const balanced = result.useIn(name, balancedAmountsKey);
  const views = postingViews(result, name);
  const postings: (readonly [string, unknown])[] = [];
  for (const measure of measures) {
    for (const view of views) {
      postings.push([
        `${measure} view ${String(view.start)}`,
        plain(measuredAmountsOfPosting(view, balanced, measure)),
      ]);
    }
  }
  return {
    commodities: measures.map((measure) => [
      measure,
      movedCommodities(result, name, balanced, measure),
    ]),
    postings,
  };
}

async function expectSaved(source: string): Promise<void> {
  const result = await host.run(journalSetOf(parse(source)));
  saved.expect(outcomeOf(result, "main"));
}

async function commoditiesOf(source: string): Promise<Record<PostingMeasure, readonly string[]>> {
  await expectSaved(source);
  const result = await host.run(journalSetOf(parse(source)));
  const balanced = result.use(balancedAmountsKey);
  return {
    amount: movedCommodities(result, "main", balanced, "amount"),
    basis: movedCommodities(result, "main", balanced, "basis"),
  };
}

const transaction = (...postings: readonly string[]): string =>
  ["2024-01-15 Example", ...postings.map((posting) => `    ${posting}`)].join("\n").concat("\n");

/*
 * Hand cases, each with the commodities it measures under both measures. Each pins one rule
 * the raw pass mirrors: fixation precedence, the weight's commodity, filled amounts read only
 * through balancing, commodity-less amounts and first-met order.
 */
const handCases: readonly (readonly [string, string, Record<PostingMeasure, readonly string[]>])[] =
  [
    [
      // The core refuses a fixated cost under an unfixated lot price, so no row has one.
      "nothing for a fixated cost under an unfixated lot price, which the core refuses",
      transaction(
        "Assets:Brokerage    10 ACME {$20} @ =21 EUR",
        "Assets:Brokerage    -10 ACME {$20} @ 21 EUR",
      ),
      { amount: [], basis: [] },
    ],
    [
      "a fixated lot price beside a fixated cost is fixated at the lot price",
      transaction(
        "Assets:Brokerage    10 ACME {=$20} @ =21 EUR",
        "Assets:Brokerage    -10 ACME {$20} @ 21 EUR",
      ),
      { amount: ["ACME", "$"], basis: ["EUR"] },
    ],
    [
      "a fixated lot price beside an unfixated cost is fixated at the lot price",
      transaction(
        "Assets:Brokerage    10 ACME {=$20} @ 21 EUR",
        "Assets:Brokerage    -10 ACME {$20} @ 21 EUR",
      ),
      { amount: ["ACME", "$"], basis: ["EUR"] },
    ],
    [
      "a fixated unit cost",
      transaction("Assets:Brokerage    10 ACME @ =$21", "Assets:Brokerage    -10 ACME @ $21"),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "a fixated total cost",
      transaction("Assets:Brokerage    10 ACME @@ =$50", "Assets:Brokerage    -10 ACME @@ $50"),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "a fixated cost on a zero quantity has no fixation",
      transaction("Assets:Brokerage    0 ACME @ =$5", "Assets:Brokerage    0 ACME @ $5"),
      { amount: ["ACME"], basis: ["$"] },
    ],
    [
      "a fixated cost on a zero of more than 15 digits has no fixation",
      transaction(
        "Assets:Brokerage    0.0000000000000000 ACME @ =$5",
        "Assets:Brokerage    0.0000000000000000 ACME @ $5",
      ),
      { amount: ["ACME"], basis: ["$"] },
    ],
    [
      "a fixated cost on a quantity of more than 15 digits",
      transaction(
        "Assets:Brokerage    1.0000000000000000 ACME @ =$5",
        "Assets:Brokerage    -1.0000000000000000 ACME @ $5",
      ),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "a lot price with no cost weighs in the lot's commodity",
      transaction("Assets:Brokerage    10 ACME {$20}", "Assets:Bank:Checking    -$200"),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "a lot price and a cost in one commodity weigh at the lot price",
      transaction("Assets:Brokerage    10 ACME {$20} @ $25", "Assets:Bank:Checking    -$200"),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "a posting with no lot price and no cost weighs its amount",
      transaction("Assets:Bank:Checking    10 USD", "Equity:Opening    -10 USD"),
      { amount: ["USD"], basis: ["USD"] },
    ],
    [
      "two elided postings are filled with nothing",
      transaction("Assets:Bank:Checking    10 USD", "Equity:Opening", "Equity:Other"),
      { amount: ["USD"], basis: ["USD"] },
    ],
    [
      "a posting elided against a lot price with no cost is filled with nothing",
      transaction("Assets:Brokerage    10 ACME {$20}", "Assets:Bank:Checking"),
      { amount: ["ACME"], basis: ["$"] },
    ],
    [
      "a posting elided against zero sums is filled with nothing",
      transaction(
        "Assets:Bank:Checking    10 USD",
        "Assets:Bank:Savings    -10 USD",
        "Equity:Opening",
      ),
      { amount: ["USD"], basis: ["USD"] },
    ],
    [
      "an elided posting filled in a commodity no amount is written in",
      transaction("Assets:Brokerage    10 ACME @ $5", "Assets:Bank:Checking"),
      { amount: ["ACME", "$"], basis: ["$"] },
    ],
    [
      "an elided posting filled in balancing's order of sums",
      transaction(
        "Equity:Opening",
        "Assets:Bank:Checking    5 EUR",
        "Assets:Bank:Savings    10 USD",
      ),
      { amount: ["EUR", "USD"], basis: ["EUR", "USD"] },
    ],
    [
      "commodity-less amounts",
      `${transaction("Assets:Bank:Checking    10", "Equity:Opening    -10")}\n${transaction(
        "Assets:Bank:Checking    10 USD",
        "Equity:Opening",
      )}`,
      { amount: ["", "USD"], basis: ["", "USD"] },
    ],
    [
      // The `P` keyword is the journal's first name, so the commodity `P` is name index 0.
      "a commodity at name index 0",
      `P 2024-01-01 ACME $1\n\n${transaction("Assets:Bank:Checking    10 P", "Equity:Opening    -10 P")}`,
      { amount: ["P"], basis: ["P"] },
    ],
    [
      "commodities in the order first met across transactions",
      `${transaction("Assets:Bank:Checking    10 USD", "Equity:Opening")}\n${transaction(
        "Assets:Brokerage    10 ACME @ =5 EUR",
        "Assets:Bank:Checking    -50 EUR",
        "Assets:Bank:Savings    1 USD",
        "Equity:Opening    -1 USD",
      )}`,
      { amount: ["USD", "ACME", "EUR"], basis: ["USD", "EUR"] },
    ],
  ];

async function expectSetSaved(mainSource: string, otherSource: string): Promise<void> {
  const result = await host.run(
    journalSetOf(
      new Map([
        ["main", parse(mainSource)],
        ["other", parse(otherSource)],
      ]),
    ),
  );
  for (const name of ["main", "other"]) {
    saved.expect(outcomeOf(result, name));
  }
}

describe("commodity totals over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s", async (path) => {
    await expectSaved(readFixture(path));
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it.each(largeNumbers)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it.each(handCases)("measures %s", async (_, source, expected) => {
    expect(await commoditiesOf(source)).toEqual(expected);
  });

  it("measures each journal of a set from its own rows, whichever balancing service is asked", async () => {
    // Both journals put an elided posting at the same offsets, filled in different commodities,
    // so an answer looked up by offset in the wrong journal would show. A posting's filled
    // amounts are its own, so another journal's balancing plugin service gives the same answer.
    const mainSource = transaction("Expenses:Food    10.00 USD", "Assets:Bank:Checking");
    const otherSource = transaction("Expenses:Food    25.00 EUR", "Assets:Bank:Checking");
    await expectSetSaved(mainSource, otherSource);
    const result = await host.run(
      journalSetOf(
        new Map([
          ["main", parse(mainSource)],
          ["other", parse(otherSource)],
        ]),
      ),
    );
    for (const measure of measures) {
      expect(
        movedCommodities(result, "main", result.useIn("other", balancedAmountsKey), measure),
      ).toEqual(["USD"]);
      expect(
        movedCommodities(result, "other", result.useIn("main", balancedAmountsKey), measure),
      ).toEqual(["EUR"]);
    }
  });
});

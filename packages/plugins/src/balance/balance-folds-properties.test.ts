import * as fc from "fast-check";
import { createHost, parse } from "@ledgerlib/core";
import type { RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { balancePlugin } from "./balance.js";

/*
 * The balance report holds its fold for the run it is asked in. On generated journals, every
 * request of a random sequence asked in one run answers byte for byte what the same request
 * answers as the first of a fresh run, which folds the journal itself: the same text, the same
 * rows, or the same refusal.
 */

const parameters = propertyParameters(process.env);

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    journalReferencesTestPlugin(
      new Map([
        ["groceries", "Expenses:Food"],
        ["dining", "Expenses:Food:Dining"],
        ["share", "Equity:Contributions:Personal"],
      ]),
    ),
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

const accounts = [
  "Assets:Bank:Checking",
  "Assets:Bank:Savings",
  "Assets:Shared:Household",
  "Assets:Wallet",
  "Expenses:Food:Groceries",
  "Expenses:Food:Dining",
  "Expenses:Transport",
  "Income:Salary",
  "Liabilities:Card",
] as const;
const payees = ["Example Grocer", "Example Cafe", "Example Rail", "Example Employer"] as const;
const links = ["groceries", "dining", "share", "unknown"] as const;
const days = ["2024-01-05", "2024-01-20", "2024-02-03", "2024-02-15", "2024-03-31", "2024-04-01"];

const posting = fc.record({
  account: fc.constantFrom(...accounts),
  quantity: fc.integer({ min: -500, max: 500 }),
  commodity: fc.constantFrom("USD", "EUR", "ACME"),
  cost: fc.option(fc.constantFrom("@ USD 1.10", "@@ USD 12.00", "{USD 2.00}"), {
    nil: undefined,
  }),
  link: fc.option(fc.constantFrom(...links), { nil: undefined }),
});

const transaction = fc.record({
  day: fc.constantFrom(...days),
  payee: fc.constantFrom(...payees),
  postings: fc.array(posting, { minLength: 1, maxLength: 3 }),
  rest: fc.constantFrom(...accounts),
});

const priceLines = fc.subarray([
  "P 2024-01-01 EUR USD 1.10",
  "P 2024-03-01 EUR USD 1.20",
  "P 2024-02-01 ACME USD 3.00",
  "P 2024-02-01 USD EUR 0.90",
]);

type GeneratedTransaction = typeof transaction extends fc.Arbitrary<infer T> ? T : never;

function transactionText({ day, payee, postings, rest }: GeneratedTransaction): string {
  const lines = [`${day} ${payee}`];
  for (const { account, quantity, commodity, cost, link } of postings) {
    // A cost only goes with a commodity other than its own; the elided rest takes the balance.
    const priced = cost !== undefined && commodity !== "USD" ? ` ${cost}` : "";
    lines.push(`    ${account}  ${commodity} ${String(quantity)}.00${priced}`);
    if (link !== undefined) {
      lines.push(`    ; link: ${link}`);
    }
  }
  lines.push(`    ${rest}`);
  return lines.join("\n");
}

const journals = fc
  .record({
    prices: priceLines,
    transactions: fc.array(transaction, { maxLength: 12 }),
  })
  .map(({ prices, transactions }) =>
    [...prices, "", ...transactions.map(transactionText), ""].join("\n\n"),
  );

const optional = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });

/** What names a balance fold: the period, the payee patterns and the measure. */
type Selection = {
  readonly begin: string | undefined;
  readonly end: string | undefined;
  readonly period: string | undefined;
  readonly basis: boolean;
  readonly payees: readonly string[];
};

const selection: fc.Arbitrary<Selection> = fc
  .record({
    // Mostly a span that ends after it begins; now and then one that is refused.
    span: fc
      .uniqueArray(fc.constantFrom(...days), { maxLength: 2 })
      .chain((picked) =>
        fc.constantFrom(
          { begin: picked[0], end: picked[1] },
          { begin: picked.toSorted()[0], end: picked.toSorted()[1] },
          { begin: picked.toSorted()[0], end: picked.toSorted()[1] },
          { begin: picked[0], end: undefined },
          { begin: undefined, end: picked[0] },
        ),
      ),
    // Bounds given beside a period replace its own.
    period: optional(fc.constantFrom("2024-01", "2024-02", "2024-03", "2024")),
    basis: fc.boolean(),
    payeeWords: fc.subarray(["@Grocer", "@Cafe", "@Example"], { maxLength: 2 }),
  })
  .map(({ span, period, basis, payeeWords }) => ({ ...span, period, basis, payees: payeeWords }));

/** What is applied to a fold: account patterns, depth, sort keys, a flat list and valuation. */
const shape = fc.record({
  accounts: fc.subarray(
    ["Expenses", "Assets", "Food", "^Income", "Shared", "Household:@:Expenses", "Dining$"],
    { maxLength: 2 },
  ),
  depth: optional(fc.integer({ min: 1, max: 4 })),
  sort: optional(fc.constantFrom("total", "-total", "account", "-account")),
  flat: fc.boolean(),
  valuation: optional(
    fc.oneof(
      fc.constantFrom(...days).map((day) => ["-V", "--now", day]),
      fc
        .tuple(fc.constantFrom("USD", "EUR"), fc.constantFrom(...days))
        .map(([commodity, day]) => ["-X", commodity, "--now", day]),
    ),
  ),
  order: fc.integer(),
});

/** One side of "and", bracketed when it holds more than one pattern, as ledger reads it. */
const side = (patterns: readonly string[]): readonly string[] =>
  patterns.length > 1 ? ["(", ...patterns, ")"] : patterns;

type Shape = typeof shape extends fc.Arbitrary<infer T> ? T : never;

function argsOf(chosen: Selection, drawn: Shape): readonly string[] {
  const flagGroups = [
    chosen.begin === undefined ? [] : ["-b", chosen.begin],
    chosen.end === undefined ? [] : ["-e", chosen.end],
    chosen.period === undefined ? [] : ["-p", chosen.period],
    chosen.basis ? ["-B"] : [],
    drawn.depth === undefined ? [] : ["--depth", String(drawn.depth)],
    drawn.sort === undefined ? [] : ["-S", drawn.sort],
    // Mostly without a depth, which a flat list refuses; now and then with one, to be refused.
    drawn.flat && (drawn.depth === undefined || drawn.order % 5 === 0) ? ["--flat"] : [],
    drawn.valuation ?? [],
  ];
  // Each flag at most once, in an order the draw picks.
  const rotation = Math.abs(drawn.order) % flagGroups.length;
  const flags = [...flagGroups.slice(rotation), ...flagGroups.slice(0, rotation)].flat();
  const patterns =
    drawn.accounts.length > 0 && chosen.payees.length > 0
      ? [...side(drawn.accounts), "and", ...side(chosen.payees)]
      : [...drawn.accounts, ...chosen.payees];
  return [...flags, ...patterns];
}

/** A selection that differs from `base` in one field, so a fold named without that field would be shared. */
const variant = (base: Selection): fc.Arbitrary<Selection> =>
  fc.oneof(
    fc.constant({ ...base, basis: !base.basis }),
    fc
      .subarray(["@Grocer", "@Cafe", "@Example"], { maxLength: 2 })
      .map((words) => ({ ...base, payees: words })),
    fc.option(fc.constantFrom(...days), { nil: undefined }).map((begin) => ({ ...base, begin })),
    fc.option(fc.constantFrom(...days), { nil: undefined }).map((end) => ({ ...base, end })),
    optional(fc.constantFrom("2024-01", "2024-02", "2024-03", "2024")).map((period) => ({
      ...base,
      period,
    })),
    selection,
  );

// A few selections per sequence, each a base or one field away from it, so most requests share a
// fold with an earlier one and the rest differ from one in a single field.
const requests = fc
  .tuple(
    selection.chain((base) =>
      fc.array(variant(base), { maxLength: 2 }).map((others) => [base, ...others]),
    ),
    fc.array(fc.tuple(fc.nat(), shape), { minLength: 1, maxLength: 8 }),
  )
  .map(([selections, asked]) =>
    asked.map(([pick, drawn]) => argsOf(selections[pick % selections.length] as Selection, drawn)),
  );

function answerOf(run: RunResult, args: readonly string[]): string {
  try {
    const { text, rows } = run.report("balance", args);
    return JSON.stringify({ text, rows });
  } catch (error) {
    return `refused: ${error instanceof Error ? error.message : String(error)}`;
  }
}

describe("the balance fold held for a run", () => {
  it("answers every request in one run as a fresh run answers it", async () => {
    const reached = new Map<string, number>();
    await fc.assert(
      fc.property(journals, requests, async (source, asked) => {
        const set = journalSetOf(parse(source));
        const shared = await host.run(set);
        for (const args of asked) {
          const alone = answerOf(await host.run(set), args);
          expect(answerOf(shared, args), `${args.join(" ")}\n${source}`).toBe(alone);
          const what = alone.startsWith("refused") ? "refused" : "answered";
          reached.set(what, (reached.get(what) ?? 0) + 1);
        }
        // The same request again in the same run.
        const last = asked.at(-1) ?? [];
        expect(answerOf(shared, last)).toBe(answerOf(await host.run(set), last));
      }),
      parameters,
    );
    // Most generated requests are answered, so the property is not proved on refusals alone.
    expect(reached.get("answered") ?? 0).toBeGreaterThan(reached.get("refused") ?? 0);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { createAccountMatcher } from "../account-pattern/account-pattern.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { pricesPlugin } from "../prices/prices.js";
import { periodQuery, postingQuery, registerKey } from "../register/register.js";
import type { PeriodQuery, PostingQuery } from "../register/register-service.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { journalSets } from "../../test-support/journal-sets.js";
import { largeNumbers } from "../../test-support/balancing-cases.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "report-views");

/*
 * The balance report, the register report and report selection over views and columns give
 * the outputs saved on main while they were compared with their frozen tree-based reference:
 * both reports' text and report rows, or their refusal, for every
 * option and selection, and the register plugin service's rows. A row's transaction and posting are
 * saved by offsets and by their text in the focus journal, so a view of another journal's rows
 * at the same offsets shows.
 */

const parameters = propertyParameters(process.env);
// The generated cases run every report option, so they take fewer runs than the gate's default.
const generatedParameters = {
  ...parameters,
  numRuns: Math.max(1, Math.floor(parameters.numRuns / 5)),
};

const base = [
  commoditiesPlugin,
  accountsPlugin,
  balancingPlugin,
  pricesPlugin,
  tagsPlugin,
  journalReferencesPlugin,
  uuidPlugin,
];
const host = createHost({ plugins: [...base, registerPlugin, balancePlugin] });

const now = ["--now", "2027-01-01"];

/** Options and selections both reports read. */
const sharedArgs: readonly (readonly string[])[] = [
  [],
  ["--depth", "1"],
  ["--depth", "2"],
  ["--depth", "3"],
  ["-b", "2026-01-11"],
  ["-e", "2026-02"],
  ["-p", "2026-01"],
  ["-S", "account"],
  ["-S", "-account"],
  ["Assets"],
  ["Bank", "Link"],
  ["One:.*Link"],
  ["@Transfer"],
  ["@Unpaired"],
  ["(", "Assets", "Expenses", ")", "and", "@Transfer"],
  ["-B"],
  ["-V", ...now],
  ["-X", "USD", ...now],
  ["--depth", "2", "-V", ...now],
];

const balanceArgs: readonly (readonly string[])[] = [
  ...sharedArgs,
  ["-S", "total"],
  ["-S", "-total,account"],
  ["-B", "--depth", "2", "-S", "-total", "Assets"],
  // Refused, as ledger's balance report has no intervals.
  ["-M"],
];

const registerArgs: readonly (readonly string[])[] = [
  ...sharedArgs,
  ["-S", "amount"],
  ["-S", "-amount"],
  ["-B", "--depth", "2", "-S", "-amount", "Assets"],
  ["-S", "date"],
  ["-S", "-date"],
  ["-S", "payee"],
  ["-S", "-payee,amount"],
  ["-D"],
  ["-W"],
  ["-M"],
  ["--quarterly"],
  ["-Y"],
  ["-M", "--depth", "1"],
  ["-M", "--depth", "2", "-S", "-amount"],
  ["-M", "-S", "account"],
  ["-M", "-B"],
  ["-M", "-V", ...now],
  ["-M", "-X", "USD", ...now],
  ["-W", "@Transfer"],
  ["-M", "One:.*Link"],
];
/** A few options per report, for the generated cases. */
const quickBalanceArgs: readonly (readonly string[])[] = [
  [],
  ["--depth", "2"],
  ["-B", "-S", "-total"],
  ["-V", ...now],
  ["One:.*Link", "--depth", "4"],
];

const quickRegisterArgs: readonly (readonly string[])[] = [
  [],
  ["--depth", "2"],
  ["-S", "payee", "-B"],
  ["-M", "--depth", "1"],
  ["-W", "-V", ...now],
  ["One:.*Link", "--depth", "4"],
];

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

const plain = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (_, inner: unknown) => (typeof inner === "bigint" ? `${inner}n` : inner)),
  );

type Held = { readonly start: number; readonly end: number; readonly text: string };

/** A transaction or posting a row holds, by its offsets and its text in the focus journal. */
function heldIn(source: string, held: Held): unknown {
  return [held.start, held.end, source.slice(held.start, held.end), held.text];
}

type AnyRegisterRow = {
  readonly transaction: Held;
  readonly posting: Held & { readonly account: string };
  readonly account: string;
  readonly remoteAccount: string | undefined;
  readonly amounts: unknown;
  readonly measuredAmounts: unknown;
  readonly total: unknown;
  readonly measuredTotal: unknown;
};

function plainRegisterRow(source: string, row: AnyRegisterRow): unknown {
  return plain({
    transaction: heldIn(source, row.transaction),
    posting: [heldIn(source, row.posting), row.posting.account],
    account: row.account,
    remoteAccount: row.remoteAccount ?? null,
    amounts: row.amounts,
    measuredAmounts: row.measuredAmounts,
    total: row.total,
    measuredTotal: row.measuredTotal,
  });
}

type AnyRegister = {
  readonly postings: (query: PostingQuery) => readonly AnyRegisterRow[];
  readonly periods: (query: PeriodQuery) => readonly unknown[];
};

const anyAccount = createAccountMatcher([]);

const postingQueries: readonly PostingQuery[] = [
  postingQuery({ accounts: anyAccount }),
  { ...postingQuery({ accounts: anyAccount }), depth: 2 },
  { ...postingQuery({ accounts: anyAccount }), depth: 1, measure: "basis" },
  { ...postingQuery({ accounts: anyAccount }), sort: [{ name: "payee", descending: true }] },
  postingQuery({ accounts: createAccountMatcher(["Link"]) }),
];

const periodQueries: readonly PeriodQuery[] = [
  periodQuery({ accounts: anyAccount, interval: "month" }),
  {
    ...periodQuery({ accounts: anyAccount, interval: "week" }),
    sort: [{ name: "amount", descending: true }],
    depth: 2,
  },
  { ...periodQuery({ accounts: anyAccount, interval: "year" }), measure: "basis" },
];

type Outcome = {
  readonly balance: unknown;
  readonly register: unknown;
  readonly rows: unknown;
};

function outcomeOf(
  set: JournalSet,
  result: RunResult,
  register: AnyRegister,
  args: {
    readonly balance: readonly (readonly string[])[];
    readonly register: readonly (readonly string[])[];
  },
): Outcome {
  const source = set.journals.get(set.focus)?.source ?? "";
  return {
    balance: args.balance.map((each) => [
      each,
      attempt(() => plain(result.report("balance", each))),
    ]),
    register: args.register.map((each) => [
      each,
      attempt(() => plain(result.report("register", each))),
    ]),
    rows: [
      ...postingQueries.map((query) =>
        attempt(() => register.postings(query).map((row) => plainRegisterRow(source, row))),
      ),
      ...periodQueries.map((query) => attempt(() => plain(register.periods(query)))),
    ],
  };
}

const fullArgs = { balance: balanceArgs, register: registerArgs };
const quickArgs = { balance: quickBalanceArgs, register: quickRegisterArgs };

/**
 * Runs the set and gives its outcome and the number of register rows, after checking that every
 * row the register holds is a view of the focus journal's own tables.
 */
async function checkedOutcome(
  set: JournalSet,
  args = fullArgs,
): Promise<{ readonly outcome: Outcome; readonly rows: number }> {
  const result = await host.run(set);
  const outcome = outcomeOf(set, result, result.use(registerKey) as unknown as AnyRegister, args);
  const tables = result.use(journalTablesKey);
  let rows = 0;
  for (const row of result.use(registerKey).postings(postingQuery({ accounts: anyAccount }))) {
    expect(row.transaction.tables).toBe(tables);
    expect(row.posting.tables).toBe(tables);
    rows += 1;
  }
  return { outcome, rows };
}

async function expectSaved(set: JournalSet, args = fullArgs): Promise<Outcome> {
  const { outcome } = await checkedOutcome(set, args);
  saved.expect(outcome);
  return outcome;
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}

const single = (source: string): JournalSet => journalSetOf(parse(source));

const multiJournal = join(import.meta.dirname, "../../conformance/fixtures/multi-journal");
const householdFixture = readFileSync(join(multiJournal, "household.journal"), "utf8");
const personalFixture = readFileSync(join(multiJournal, "personal.journal"), "utf8");

const lines = (...text: readonly string[]): string => [...text, ""].join("\n");

const handCases: readonly (readonly [string, string])[] = [
  [
    // The register prints a row's date and payee unless it continues the previous row's
    // transaction, so two transactions alike in every field must each print theirs.
    "two adjacent transactions equal in every field",
    lines(
      "2026-01-10 Lunch",
      "    Expenses:Food  10.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2026-01-10 Lunch",
      "    Expenses:Food  10.00 USD",
      "    Assets:Bank:Checking",
    ),
  ],
  [
    "the same account twice in one transaction, and again in the next",
    lines(
      "2026-01-10 Shop",
      "    Expenses:Food:Fruit  10.00 USD",
      "    Expenses:Food:Fruit  5.00 USD",
      "    Expenses:Food:Bread  2.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2026-01-11 Shop",
      "    Expenses:Food:Fruit  -5.00 USD",
      "    Expenses:Food:Fruit  5.00 USD",
      "    Assets:Bank:Checking  -1.00 USD",
      "    Expenses:Food:Bread  1.00 USD",
    ),
  ],
  [
    "elided postings filled in several commodities, none, and one no amount writes",
    lines(
      "2026-01-10 Exchange",
      "    Assets:Bank:Checking  100.00 USD",
      "    Assets:Bank:Savings  -50.00 EUR",
      "    Equity:Conversion",
      "",
      "2026-01-11 Buy",
      "    Assets:Brokerage  10 ACME @ 20.00 GBP",
      "    Assets:Bank:Checking",
      "",
      "2026-01-12 Nothing",
      "    Assets:Bank:Checking  0.00 USD",
      "    Assets:Bank:Savings",
      "",
      "2026-01-13 Buy fixed",
      "    Assets:Brokerage  5 ACME {=21.00 GBP}",
      "    Assets:Bank:Checking  -105.00 GBP",
    ),
  ],
  [
    "declarations between transactions, read at a depth",
    lines(
      "account Expenses:Travel:Rail",
      "",
      "2026-01-10 Train",
      "    Expenses:Food:Snacks  3.00 USD",
      "    Expenses:Travel:Rail  7.00 USD",
      "    Assets:Bank:Checking",
      "",
      "account Assets:Bank:Savings",
      "account Assets:Bank:Checking",
      "",
      "2026-01-11 Move",
      "    Assets:Bank:Savings  50.00 USD",
      "    Expenses:Food:Snacks  1.00 USD",
      "    Assets:Bank:Checking",
    ),
  ],
  [
    "equal payees and dates, sorted",
    lines(
      "2026-01-10 Shop",
      "    Expenses:Food  10.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2026-01-09 Shop",
      "    Expenses:Food  10.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2026-01-10 Cafe",
      "    Expenses:Food  4.00 USD",
      "    Assets:Bank:Checking",
    ),
  ],
  [
    "prices, fixated costs and valuation",
    lines(
      "P 2026-01-01 ACME 10.00 USD",
      "P 2026-02-01 ACME 12.00 USD",
      "P 2026-01-01 EUR 1.10 USD",
      "",
      "2026-01-10 Buy",
      "    Assets:Brokerage  10 ACME @ =9.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2026-02-10 Sell",
      "    Assets:Brokerage  -4 ACME {9.00 USD} @ 12.00 USD",
      "    Assets:Bank:Checking  48.00 USD",
      "    Income:Gains",
      "",
      "2026-02-11 Abroad",
      "    Expenses:Travel  20.00 EUR",
      "    Assets:Bank:Checking",
    ),
  ],
  [
    "a quantity past 15 digits",
    lines(
      "2026-01-10 Large",
      "    Assets:Bank:Checking  1234567890123456789.01 USD",
      "    Equity:Opening",
    ),
  ],
];

// Two journals that name each other, written at the same offsets.
const mirrored = (own: string, other: string, sign: string): string =>
  lines(
    "account Assets:Link:One",
    `    ; journal: ${other}`,
    "",
    "2026-01-10 Transfer",
    `    Assets:Link:One  ${sign}100.00 SGD`,
    "    Assets:Bank:Checking",
    "",
    "2026-01-11 Transfer",
    "    Assets:Link:One",
    `    Assets:Bank:Checking  ${sign === "-" ? " " : "-"}250.00 SGD`,
    "",
    `2026-01-12 Unpaired in ${own}`,
    `    Assets:Link:One  ${sign}${own === "alpha" ? "999" : "998"}.00 SGD`,
    "    Assets:Bank:Checking",
  );

describe("the balance and register reports over views and columns", () => {
  it.each(fixtures)("gives its saved reports for %s", async (path) => {
    await expectSaved(single(readFixture(path)));
  });

  it.each(fixtures)("gives its saved reports for %s beside a household", async (path) => {
    await expectSaved(setOf({ personal: readFixture(path), household: householdFixture }));
  });

  it("gives its saved reports for the multi-journal fixtures under either focus", async () => {
    const sources = { personal: personalFixture, household: householdFixture };
    await expectSaved(setOf(sources, "personal"));
    await expectSaved(setOf(sources, "household"));
  });

  it.each(edgeCases)("gives its saved reports for %s", async (_, source) => {
    await expectSaved(single(source));
  });

  it.each(largeNumbers)("gives its saved reports for %s", async (_, source) => {
    await expectSaved(single(source));
  });

  it.each(handCases)("gives its saved reports for %s", async (_, source) => {
    await expectSaved(single(source));
  });

  it("prints the date and payee of each of two adjacent transactions equal in every field", async () => {
    const [, source] = handCases[0] as readonly [string, string];
    const result = await host.run(single(source));
    const text = result.report("register", []).text;
    expect(text.split("\n").filter((line) => line.startsWith("2026-01-10 Lunch"))).toHaveLength(2);
  });

  it("gives its saved reports for two journals at identical offsets, under either focus", async () => {
    const sources = {
      alpha: mirrored("alpha", "bravo", " "),
      bravo: mirrored("bravo", "alpha", "-"),
    };
    expect(sources.alpha).toHaveLength(sources.bravo.length);
    const [alpha, bravo] = await Promise.all([
      expectSaved(setOf(sources, "alpha")),
      expectSaved(setOf(sources, "bravo")),
    ]);
    // The pairs resolve, so the reports name remote accounts.
    expect(JSON.stringify(alpha.balance)).toContain(":@:");
    expect(JSON.stringify(bravo.register)).toContain(":@:");
  });

  it("holds register rows of the focus journal's own tables on generated journals, readable and mixed", async () => {
    let rows = 0;
    await fc.assert(
      fc.asyncProperty(generatedJournals, async ({ readableSource, mixedSource }) => {
        rows += (await checkedOutcome(single(readableSource), quickArgs)).rows;
        rows += (await checkedOutcome(single(mixedSource), quickArgs)).rows;
      }),
      generatedParameters,
    );
    expect(rows).toBeGreaterThan(0);
  });

  it("holds register rows of the focus journal's own tables on generated journal sets at shared offsets", async () => {
    let rows = 0;
    await fc.assert(
      fc.asyncProperty(journalSets, async ({ sources, focus }) => {
        rows += (await checkedOutcome(setOf(sources, focus), quickArgs)).rows;
      }),
      generatedParameters,
    );
    expect(rows).toBeGreaterThan(0);
  });
});

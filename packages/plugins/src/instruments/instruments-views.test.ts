import fc from "fast-check";
import type { ParseResult, RunResult } from "@ledgerlib/core";
import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import type { Disposal, Lot } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { instrumentsKey, instrumentsPlugin, statementOf } from "./instruments.js";
import type { Instruments, Placement } from "./instruments.js";
import { instrumentsCases } from "../../test-support/instruments-cases.js";
import { tagsPlugin } from "../tags/tags.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { parseCalendarDate } from "@ledgerlib/core";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(
  join(import.meta.dirname, "../../test-support/saved"),
  "instruments-views",
);

/*
 * The instruments plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference: every diagnostic,
 * every placement of the plugin service with its terms, lot and disposals, every statement at a set
 * of dates and every rendered report, plain and valued. A posting a lot or disposal holds is
 * saved by its offsets and account.
 */

const parameters = propertyParameters(process.env);

const base = [
  commoditiesPlugin,
  accountsPlugin,
  balancingPlugin,
  pricesPlugin,
  tagsPlugin,
  lotsPlugin,
];
const host = createHost({ plugins: [...base, instrumentsPlugin] });

const reportDates = ["2024-06-30", "2026-04-15", "2026-07-15", "2027-01-15", "2030-01-01"];

type Held = { readonly start: number; readonly end: number; readonly account: string };

// Bigints as strings, so outcomes compare and print as plain values.
function plain(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_, item: unknown) =>
      typeof item === "bigint" ? `${String(item)}n` : item,
    ),
  );
}

const plainHeld = ({ start, end, account }: Held): unknown => [start, end, account];

function plainLot(lot: Lot): unknown {
  return plain({ ...lot, acquiredBy: plainHeld(lot.acquiredBy) });
}

function plainDisposal(disposal: Disposal): unknown {
  return plain({
    ...disposal,
    posting: plainHeld(disposal.posting),
    lot: plainLot(disposal.lot),
  });
}

function plainPlacement(placement: Placement): unknown {
  return {
    account: placement.account,
    terms: plain(placement.terms),
    lot: plainLot(placement.lot),
    disposals: placement.disposals.map(plainDisposal),
  };
}

function reportOf(result: RunResult, args: readonly string[]): unknown {
  try {
    return result.report("instruments", args).text;
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly placements: unknown;
  readonly statements: unknown;
  readonly reports: unknown;
};

function outcomeOf(result: RunResult, instruments: Instruments): Outcome {
  const placements = instruments.placements();
  const statements = reportDates.map((text) => {
    const asOf = parseCalendarDate(text);
    if (asOf === undefined) {
      throw new Error(`not a date: ${text}`);
    }
    return placements.map((placement, index) => {
      try {
        const { placement: _, ...rest } = statementOf(placement, asOf);
        return plain({ index, ...rest });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
  });
  const reports = reportDates.flatMap((date) => [
    reportOf(result, ["--now", date]),
    reportOf(result, ["--now", date, "-V"]),
    reportOf(result, ["--now", date, "-X", "USD"]),
    reportOf(result, ["--now", date, "Deposits"]),
  ]);
  return {
    diagnostics: result.diagnostics,
    placements: placements.map(plainPlacement),
    statements,
    reports: [...reports, reportOf(result, []), reportOf(result, ["--now", "2026-01-01", "-B"])],
  };
}

async function outcomeOfSource(source: string): Promise<Outcome> {
  const result = await host.run(journalSetOf(parse(source)));
  return outcomeOf(result, result.use(instrumentsKey));
}

async function expectSaved(source: string): Promise<Outcome> {
  const outcome = await outcomeOfSource(source);
  saved.expect(outcome);
  return outcome;
}
const instrumentAccounts = [
  "Assets:Deposits",
  "Assets:Deposits:Term",
  "Assets:Bills:Six",
  "Assets:Bonds",
] as const;

type Tag = readonly [string, string];

const interestTags = fc.record({
  kind: fc.constantFrom("deposit", "bond"),
  maturity: fc.constantFrom("2026-07-15", "2027-01-31"),
  dayCount: fc.constantFrom("act/365", "act/360", "30/360"),
  compounding: fc.constantFrom("simple", "simple", "annual", "monthly"),
  payout: fc.constantFrom("maturity", "maturity", "quarterly"),
  rates: fc.constantFrom(
    ["3.50%"],
    ["2.25%"],
    ["2025-01-01 2.00%", "2026-03-01 2.75%"],
    ["2026-03-01 2.00%"],
  ),
});

const billTags = fc.record({
  maturity: fc.constantFrom("2026-07-15", "2027-01-31"),
  dayCount: fc.constantFrom("act/365", "act/360", "30/360"),
  face: fc.constantFrom("SGD 1,000.00", "SGD 100.00"),
});

// Terms that read, as a deposit, bond or bill.
const validTags: fc.Arbitrary<readonly Tag[]> = fc.oneof(
  interestTags.map(({ kind, maturity, dayCount, compounding, payout, rates }) => [
    ["instrument", kind] as const,
    ["maturity", maturity] as const,
    ["day-count", dayCount] as const,
    ["compounding", compounding] as const,
    ["payout", payout] as const,
    ...rates.map((rate) => ["rate", rate] as const),
  ]),
  billTags.map(({ maturity, dayCount, face }) => [
    ["instrument", "bill"] as const,
    ["maturity", maturity] as const,
    ["day-count", dayCount] as const,
    ["face", face] as const,
  ]),
);

const wrongValues: readonly Tag[] = [
  ["instrument", "stock"],
  ["maturity", "soon"],
  ["maturity", "2026-02-29"],
  ["day-count", "actual"],
  ["compounding", "daily"],
  ["payout", "weekly"],
  ["rate", "3.5"],
  ["rate", "2028-01-01 1.00%"],
  ["rate", "2.00%"],
  ["face", "1000"],
  ["face", "SGD -5.00"],
];

// Half the declarations read; the rest lose, repeat, change or gain a tag.
const tags: fc.Arbitrary<readonly Tag[]> = fc
  .record({
    valid: validTags,
    mutation: fc.constantFrom("none", "none", "none", "drop", "repeat", "replace", "add"),
    at: fc.nat(),
    wrong: fc.constantFrom(...wrongValues),
  })
  .map(({ valid, mutation, at, wrong }) => {
    const index = at % valid.length;
    const chosen = valid[index] ?? wrong;
    switch (mutation) {
      case "drop":
        return valid.filter((_, position) => position !== index);
      case "repeat":
        return [...valid, chosen];
      case "replace":
        return valid.map((tag, position) => (position === index ? wrong : tag));
      case "add":
        return [...valid, wrong];
      default:
        return valid;
    }
  });

const declaration = fc
  .record({
    account: fc.constantFrom(...instrumentAccounts),
    tags,
    inline: fc.boolean(),
    shuffle: fc.nat(),
  })
  .map(({ account, tags: written, inline, shuffle }) => {
    const lines = written.map(([tag, value]) => `; ${tag}: ${value}`);
    const at = shuffle % Math.max(lines.length, 1);
    const ordered = [...lines.slice(at), ...lines.slice(0, at)];
    const [first, ...rest] = ordered;
    if (inline && first !== undefined) {
      return [`account ${account}  ${first}`, ...rest.map((line) => `  ${line}`)].join("\n");
    }
    return [`account ${account}`, ...ordered.map((line) => `  ${line}`)].join("\n");
  });

const days = fc
  .tuple(
    fc.constantFrom(2025, 2026, 2027),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
  )
  .map(
    ([year, month, day]) =>
      `${String(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  );

const placement = fc
  .record({
    day: days,
    account: fc.constantFrom(...instrumentAccounts),
    units: fc.integer({ min: -15, max: 20 }).filter((units) => units !== 0),
    kind: fc.constantFrom("money", "bill", "bill-dollars", "bill-bare"),
  })
  .map(({ day, account, units, kind }) => {
    const amounts: Readonly<Record<typeof kind, string>> = {
      money: `SGD ${String(units * 100)}.00`,
      bill: `${String(units)} TBILLA @ SGD 980.00`,
      "bill-dollars": `${String(units)} TBILLA @ USD 98.00`,
      "bill-bare": `${String(units)} TBILLA`,
    };
    const amount = amounts[kind];
    const other =
      kind === "bill-bare" ? `  Assets:Other  ${String(-units)} TBILLA` : "  Assets:Bank:Checking";
    return [`${day} Example`, `  ${account}  ${amount}`, other].join("\n");
  });

/** Instrument declarations with tags right, wrong, missing and repeated, placements and withdrawals in money and bills. */
const instrumentsJournals = fc
  .record({
    declarations: fc.array(declaration, { minLength: 1, maxLength: 5 }),
    placements: fc.array(placement, { minLength: 0, maxLength: 8 }),
    declareLate: fc.boolean(),
  })
  .map(({ declarations, placements, declareLate }) => {
    const prices = ["P 2026-01-01 SGD 0.75 USD", "P 2026-06-01 TBILLA 7.40 USD"];
    const head = declareLate ? [] : declarations;
    const tail = declareLate ? declarations : [];
    return [...prices, "", ...head, "", ...placements, "", ...tail, ""].join("\n\n");
  });

const depositTags = (maturity: string): readonly string[] => [
  "  ; instrument: deposit",
  `  ; maturity: ${maturity}`,
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
  "  ; rate: 3.50%",
];

const placementIn = (account: string, day: string, amount: string): readonly string[] => [
  `${day} Place`,
  `  ${account}  ${amount}`,
  "  Assets:Bank:Checking",
  "",
];

const handCases: readonly (readonly [string, string])[] = [
  [
    "an empty-argument account directive beside instrument accounts",
    [
      "account",
      "  ; instrument: deposit",
      "",
      "account Assets:Deposits:Term",
      ...depositTags("2026-07-15"),
      "",
      "account   ",
      "  ; instrument: bill",
      "",
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 1,000.00"),
    ].join("\n"),
  ],
  [
    "declared names with empty segments that carry instrument tags",
    [
      "account :Deposits",
      ...depositTags("2026-07-15"),
      "",
      "account Assets::Term",
      ...depositTags("2026-09-15"),
      "",
      "account Assets:Deposits:",
      ...depositTags("2026-11-15"),
      "",
      ...placementIn(":Deposits", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("Assets::Term", "2026-01-16", "SGD 2,000.00"),
      ...placementIn("Assets:Deposits:", "2026-01-17", "SGD 3,000.00"),
    ].join("\n"),
  ],
  [
    "a declaration next to an invalid entry",
    [
      "2026-13-45 Not a date",
      "  Assets:Bank:Checking  SGD 5.00",
      "",
      "account Assets:Deposits:Term",
      ...depositTags("2026-07-15"),
      "  ; rate: 2.00%",
      "",
      "this line is not an entry",
      "",
      "account Assets:Deposits:Short",
      ...depositTags("2026-03-15"),
      "",
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("Assets:Deposits:Short", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("Assets:Deposits:Short", "2026-04-15", "SGD 1,000.00"),
    ].join("\n"),
  ],
  [
    "a parent and a child both declared as instruments",
    [
      "account Assets:Deposits",
      ...depositTags("2027-01-31"),
      "",
      "account Assets:Deposits:Term",
      ...depositTags("2026-07-15"),
      "",
      ...placementIn("Assets:Deposits", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 2,000.00"),
      ...placementIn("Assets:Deposits:Term", "2026-03-15", "SGD -2,500.00"),
    ].join("\n"),
  ],
  [
    "an instrument account also tagged booking and journal",
    [
      "account Assets:Deposits:Term  ; booking: lifo",
      "  ; journal: savings",
      ...depositTags("2026-07-15"),
      "",
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("Assets:Deposits:Term", "2026-02-15", "SGD 2,000.00"),
      ...placementIn("Assets:Deposits:Term", "2026-03-15", "SGD -2,500.00"),
    ].join("\n"),
  ],
  [
    "an instrument declared under a name that differs only in case from the one posted to",
    [
      "account assets:deposits:term",
      ...depositTags("2026-07-15"),
      "  ; rate: 2.00%",
      "",
      "account Assets:Bonds",
      ...depositTags("2026-07-15"),
      "",
      ...placementIn("Assets:Bonds", "2026-01-14", "SGD 500.00"),
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 1,000.00"),
      ...placementIn("assets:deposits:term", "2026-01-16", "SGD 2,000.00"),
    ].join("\n"),
  ],
  [
    "a parent declared while postings hit only the child",
    [
      "account Assets:Deposits",
      ...depositTags("2026-07-15"),
      "",
      ...placementIn("Assets:Deposits:Term", "2026-01-15", "SGD 1,000.00"),
    ].join("\n"),
  ],
  [
    "an account declared twice, the instrument only on the second",
    [
      "account Assets:Deposits:Term",
      "",
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "  ; day-count: act/365",
      "  ; compounding: simple",
      "  ; payout: maturity",
      "  ; rate: 3.50%",
      "",
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "an account declared twice with different terms",
    [
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "  ; day-count: act/365",
      "  ; compounding: simple",
      "  ; payout: maturity",
      "  ; rate: 3.50%",
      "",
      "account Assets:Deposits:Term",
      "  ; instrument: bond",
      "  ; maturity: 2027-07-15",
      "",
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "nested instrument accounts, declared out of tree order, one unused",
    [
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "",
      "account Assets:Deposits",
      "  ; instrument: stock",
      "",
      "account Assets:Bank Fees",
      "  ; instrument: bill",
      "",
      "account Assets:Bank:Checking",
      "  ; instrument: bond",
      "  ; maturity: 2027-01-31",
      "  ; day-count: 30/360",
      "  ; compounding: simple",
      "  ; payout: quarterly",
      "  ; rate: 2.25%",
      "",
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "a declaration after the placements it governs",
    [
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "account Assets:Deposits:Term  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "  ; day-count: act/360",
      "  ; compounding: monthly",
      "  ; payout: maturity",
      "  ; rate: 2026-01-01 3.50%",
      "  ; rate: 2026-04-01 3.00%",
      "",
    ].join("\n"),
  ],
];

describe("instruments over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s", async (path) => {
    await expectSaved(readFixture(path));
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it.each(instrumentsCases)("gives its saved results for $name", async ({ source }) => {
    const outcome = await expectSaved(source);
    expect(outcome.placements).not.toEqual([]);
  });

  it.each(handCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it("reaches placements, diagnostics and term readings on generated declarations and placements", async () => {
    const exercised = { placed: 0, diagnosed: 0, termsRead: 0 };
    await fc.assert(
      fc.asyncProperty(instrumentsJournals, async (source) => {
        const outcome = await outcomeOfSource(source);
        const codes = outcome.diagnostics.map((diagnostic) => diagnostic.code);
        if ((outcome.placements as unknown[]).length > 0) {
          exercised.placed += 1;
        }
        if (codes.some((code) => code.startsWith("instruments/"))) {
          exercised.diagnosed += 1;
        }
        if (codes.some((code) => /instruments\/(placement|bill|overdrawn)/.test(code))) {
          exercised.termsRead += 1;
        }
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only journals it refuses.
    expect(exercised.placed).toBeGreaterThan(parameters.numRuns / 10);
    expect(exercised.diagnosed).toBeGreaterThan(parameters.numRuns / 4);
    expect(exercised.termsRead).toBeGreaterThan(parameters.numRuns / 20);
  });
});

// Two journals whose instrument declarations sit at the same offsets with different terms.
const journalOf = (rate: string, maturity: string): ParseResult =>
  parse(
    [
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      `  ; maturity: ${maturity}`,
      "  ; day-count: act/365",
      "  ; compounding: simple",
      "  ; payout: maturity",
      `  ; rate: ${rate}`,
      "",
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
  );

describe("instruments over views and columns, across a journal set", () => {
  it("reads each journal's declarations from its own tables", async () => {
    const set = journalSetOf(
      new Map([
        ["main", journalOf("3.50%", "2026-07-15")],
        ["other", journalOf("1.25%", "2026-12-15")],
      ]),
    );
    const result = await host.run(set);
    const [other] = result.useIn("other", instrumentsKey).placements();
    expect(other?.terms.maturity).toEqual({ year: 2026, month: 12, day: 15 });
    saved.expect({
      diagnostics: result.diagnostics,
      placements: ["main", "other"].map((name) =>
        result.useIn(name, instrumentsKey).placements().map(plainPlacement),
      ),
    });
  });
});

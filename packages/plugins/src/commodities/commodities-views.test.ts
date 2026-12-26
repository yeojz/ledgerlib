import fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { CommodityStyle, JournalSet, RunResult } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { instrumentsPlugin } from "../instruments/instruments.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { commoditiesPlugin, commodityDeclarationsKey, commodityStylesKey } from "./commodities.js";
import { instrumentsCases } from "../../test-support/instruments-cases.js";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(
  join(import.meta.dirname, "../../test-support/saved"),
  "commodities-views",
);

/*
 * The commodities plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference, running with the live
 * consumers, which read only the styles map. Every diagnostic, every journal's styles in
 * entry order, its declaration of every name the set holds, and what the reports print with
 * those styles are saved. A declaration is saved by its keyword, argument, offsets, comments
 * and body lines, and must be a view of its own journal's tables.
 */

const parameters = propertyParameters(process.env);

const consumers = [
  accountsPlugin,
  balancingPlugin,
  pricesPlugin,
  tagsPlugin,
  uuidPlugin,
  journalReferencesPlugin,
  lotsPlugin,
  instrumentsPlugin,
  registerPlugin,
  balancePlugin,
];
const moved = createHost({ plugins: [commoditiesPlugin, ...consumers] });

type Spanned = { readonly start: number; readonly end: number };

type LineLike = Spanned & {
  readonly keyword: string;
  readonly argument: string;
  readonly text: string;
};

type DeclarationLike = Spanned & {
  readonly keyword: string;
  readonly argument: string;
  readonly comments: readonly { readonly body: string }[];
  readonly body: readonly LineLike[];
};

type DeclarationsLike = { readonly find: (commodity: string) => DeclarationLike | undefined };

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

function plainDeclaration(declaration: DeclarationLike | undefined): unknown {
  return declaration === undefined
    ? undefined
    : [
        declaration.keyword,
        declaration.argument,
        declaration.start,
        declaration.end,
        declaration.comments.map((comment) => comment.body),
        declaration.body.map((line) => [
          line.keyword,
          line.argument,
          line.text,
          line.start,
          line.end,
        ]),
      ];
}

// Entries in insertion order, so a style first seen elsewhere in file order shows.
const plainStyles = (styles: ReadonlyMap<string, CommodityStyle>): unknown => [...styles];

/** Every name of every journal of the set, every declared argument, and names no journal has. */
function namesToAsk(set: JournalSet, result: RunResult): readonly string[] {
  const names = new Set(["", "Nowhere", "$", " SGD", "SGD "]);
  for (const name of set.journals.keys()) {
    const tables = result.useIn(name, journalTablesKey);
    for (const known of columnsOf(tables).names) {
      names.add(known);
    }
    for (const directive of tables.directives("commodity")) {
      names.add(directive.argument);
    }
  }
  return [...names];
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(set: JournalSet, result: RunResult, names: readonly string[]): Outcome {
  return {
    diagnostics: result.diagnostics,
    journals: [...set.journals.keys()].map((name) => {
      const declarations: DeclarationsLike = result.useIn(name, commodityDeclarationsKey);
      return {
        styles: plainStyles(result.useIn(name, commodityStylesKey)),
        declarations: names.map((commodity) => plainDeclaration(declarations.find(commodity))),
      };
    }),
    reports: [
      attempt(() => {
        const register = result.report("register", []);
        return [register.text, register.rows];
      }),
      attempt(() => {
        const balance = result.report("balance", []);
        return [balance.text, balance.rows];
      }),
      attempt(() => result.report("balance", ["--flat"]).text),
      attempt(() => result.report("lots", []).text),
      ...["2026-04-15", "2027-01-15"].map((now) =>
        attempt(() => result.report("instruments", ["--now", now]).text),
      ),
    ],
  };
}

/*
 * Every declaration the moved plugin finds is a view of its own journal's tables, of a
 * `commodity` directive naming exactly what was asked, so a view of the wrong journal at the
 * same offsets shows.
 */
/** Declarations the own-view check has checked, so a generated case can show it checked some. */
let checkedDeclarations = 0;

function expectOwnViews(set: JournalSet, result: RunResult, names: readonly string[]): void {
  for (const name of set.journals.keys()) {
    const tables = result.useIn(name, journalTablesKey);
    const declarations = result.useIn(name, commodityDeclarationsKey);
    for (const commodity of names) {
      const declaration = declarations.find(commodity);
      if (declaration !== undefined) {
        expect(declaration.tables).toBe(tables);
        expect(declaration.keyword).toBe("commodity");
        expect(declaration.argument).toBe(commodity);
        checkedDeclarations += 1;
      }
    }
  }
}

/** Runs the set, checks its declarations are its own views, and gives the outcome. */
async function expectOwnOutcome(set: JournalSet): Promise<Outcome> {
  const result = await moved.run(set);
  const names = namesToAsk(set, result);
  expectOwnViews(set, result, names);
  return outcomeOf(set, result, names);
}

async function expectSaved(set: JournalSet): Promise<Outcome> {
  const actual = await expectOwnOutcome(set);
  saved.expect(actual);
  return actual;
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}
/*
 * Journals for the generator. Commodity names come in slots of one width, and every line form
 * has one width for one pick of names, so journals drawn from one skeleton put their
 * directives and amounts at the same offsets, and styles read from the wrong journal's rows
 * would look plausible. One slot names both a commodity and the accounts posted to.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const nameSlots: readonly (readonly string[])[] = [
  ["SGD", "USD"],
  ["EUR", "GBP"],
  ["ACME", "ACMF"],
  ["Cash", "Bank"],
  ["$", "€"],
];
const otherSlot = (slot: number): number => (slot + 1) % nameSlots.length;

type DirectiveShape = {
  readonly slot: number;
  /** Before every transaction, between them, or after them all. */
  readonly at: 0 | 1 | 2;
  readonly form: number;
  readonly repeated: boolean;
};

type PostingShape = { readonly slot: number; readonly form: number };

type TransactionShape = {
  readonly first: PostingShape;
  readonly second: PostingShape;
  readonly elided: boolean;
};

type JournalShape = {
  readonly directives: readonly DirectiveShape[];
  readonly transactions: readonly TransactionShape[];
  readonly priced: readonly number[];
};

type Pick = { readonly name: (slot: number) => string };

// Every form of a commodity directive's body has one width for one pick of names.
const directiveForms: readonly ((pick: Pick, slot: number) => readonly string[])[] = [
  () => [],
  (pick, slot) => [`    format 1,000.00 ${pick.name(slot)}`],
  (pick, slot) => [`    format ${pick.name(slot)} 1000.000`],
  (pick, slot) => [`    format ${pick.name(slot)}1000`],
  (pick, slot) => [`    format 1000 ${pick.name(otherSlot(slot))}`],
  () => ["    format 1000.00"],
  () => ["    format bogus amount"],
  (pick, slot) => ["    format nothing", `    format 1,000.0 ${pick.name(slot)}`],
  (pick, slot) => [`    format 1.0 ${pick.name(slot)}`, `    format 1,000.0000 ${pick.name(slot)}`],
  (pick, slot) => [`    alias ${pick.name(slot)}x`],
  () => ["    value 2 SGD"],
  () => ["    default"],
  () => ["    note just a note"],
];

// Every form of a posting has one width for one pick of names.
const postingForms: readonly ((pick: Pick, slot: number) => string)[] = [
  (pick, slot) => `10.00 ${pick.name(slot)}`,
  (pick, slot) => `${pick.name(slot)} 10.000`,
  (pick, slot) => `${pick.name(slot)}10`,
  (pick, slot) => `1,000.5 ${pick.name(slot)}`,
  (pick, slot) => `-1,000 ${pick.name(slot)}`,
  () => "10",
  (pick, slot) => `2 ${pick.name(slot)} @ 5.000 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `2 ${pick.name(slot)} {5.0000 ${pick.name(otherSlot(slot))}}`,
  (pick, slot) => `2 ${pick.name(slot)} @@ 1,000 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `123456789012345678.25 ${pick.name(slot)}`,
];

const directiveShape: fc.Arbitrary<DirectiveShape> = fc.record({
  // A slot past the last stands for a commodity directive with no name.
  slot: fc.nat({ max: nameSlots.length }),
  at: fc.constantFrom(0, 0, 1, 2),
  form: fc.nat({ max: directiveForms.length - 1 }),
  repeated: fc.boolean(),
});

const postingShape: fc.Arbitrary<PostingShape> = fc.record({
  slot: fc.nat({ max: nameSlots.length - 1 }),
  form: fc.nat({ max: postingForms.length - 1 }),
});

const skeleton: fc.Arbitrary<JournalShape> = fc.record({
  directives: fc.array(directiveShape, { maxLength: 5 }),
  transactions: fc.array(
    fc.record({ first: postingShape, second: postingShape, elided: fc.boolean() }),
    { minLength: 1, maxLength: 5 },
  ),
  priced: fc.array(fc.nat({ max: nameSlots.length - 1 }), { maxLength: 2 }),
});

function picker(variants: readonly number[]): Pick {
  // One variant per slot for the whole journal, so a directive names what is posted.
  return {
    name: (at) => {
      const spellings = nameSlots[at] ?? [""];
      return spellings[(variants[at] ?? 0) % spellings.length] ?? "";
    },
  };
}

function directiveText(shape: DirectiveShape, pick: Pick): string {
  const name = shape.slot === nameSlots.length ? "" : pick.name(shape.slot);
  const header = name === "" ? "commodity" : `commodity ${name}`;
  const lines = [header, ...(directiveForms[shape.form] ?? (() => []))(pick, shape.slot), ""];
  return (shape.repeated ? [...lines, ...lines] : lines).join("\n");
}

function postingText(shape: PostingShape, pick: Pick): string {
  return (postingForms[shape.form] ?? (() => "10"))(pick, shape.slot);
}

function transactionText(shape: TransactionShape, pick: Pick, index: number): string {
  // The account shares its name with the commodity of its slot, so names are interned in
  // either order and an index alone says nothing about which is a commodity.
  const first = `${pick.name(shape.first.slot)}  ${postingText(shape.first, pick)}`;
  const second = shape.elided
    ? "Equity:Opening"
    : `Equity:Opening  ${postingText(shape.second, pick)}`;
  return [`2026-0${String(1 + (index % 9))}-10 Item`, `    ${first}`, `    ${second}`, ""].join(
    "\n",
  );
}

function journalText(shape: JournalShape, variants: readonly number[]): string {
  const pick = picker(variants);
  const directives = (at: number): string[] =>
    shape.directives
      .filter((directive) => directive.at === at)
      .map((directive) => directiveText(directive, pick));
  const transactions = shape.transactions.map((transaction, index) =>
    transactionText(transaction, pick, index),
  );
  const prices = shape.priced.map(
    (slot) => `P 2026-01-01 ${pick.name(slot)} 5.00000 ${pick.name(otherSlot(slot))}\n`,
  );
  const middle = Math.ceil(transactions.length / 2);
  return [
    ...directives(0),
    ...transactions.slice(0, middle),
    ...prices,
    ...directives(1),
    ...transactions.slice(middle),
    ...directives(2),
  ].join("\n");
}

const journalSets: fc.Arbitrary<{ readonly sources: Record<string, string>; focus: string }> = fc
  .record({
    count: fc.constantFrom(1, 2, 2, 3),
    same: fc.boolean(),
    skeletons: fc.array(skeleton, { minLength: 3, maxLength: 3 }),
    variants: fc.array(fc.array(fc.nat({ max: 1 }), { minLength: nameSlots.length }), {
      minLength: 3,
      maxLength: 3,
    }),
    focus: fc.nat(),
  })
  .map(({ count, same, skeletons, variants, focus }) => {
    const names = journalNames.slice(0, count);
    const sources = Object.fromEntries(
      names.map((name, index) => {
        const shape = (same ? skeletons[0] : skeletons[index]) as JournalShape;
        return [name, journalText(shape, variants[index] as number[])];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });

const transaction = (date: string, lines: readonly string[]): string =>
  [`${date} Item`, ...lines.map((line) => `    ${line}`), ""].join("\n");

const identicalOffsets: Readonly<Record<string, string>> = {
  alpha: [
    "commodity SGD",
    "    format SGD 1,000.00",
    "",
    transaction("2026-01-10", ["Assets:Cash  10 SGD", "Equity:Opening"]),
  ].join("\n"),
  bravo: [
    "commodity USD",
    "    format 1000.000 USD",
    "",
    transaction("2026-01-10", ["Assets:Cash  10 USD", "Equity:Opening"]),
  ].join("\n"),
};

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "a declared format for a commodity no posting amount writes",
    {
      main: [
        "commodity EUR",
        "    format 1,000.00 EUR",
        "",
        transaction("2026-01-10", ["Assets:Cash  10 SGD", "Equity:Opening"]),
        "commodity GBP",
        "    format GBP 1000.000",
        "",
      ].join("\n"),
    },
  ],
  [
    "a commodity-less amount whose name is interned after others",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  SGD 10.00", "Equity:Opening  10"]),
        transaction("2026-01-11", ["Assets:Cash  10", "Equity:Opening  -10"]),
      ].join("\n"),
    },
  ],
  [
    "a commodity-less amount interned first",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  10.000", "Equity:Opening  -10.000"]),
        transaction("2026-01-11", ["Assets:Cash  SGD 10.00", "Equity:Opening"]),
      ].join("\n"),
    },
  ],
  [
    "a commodity interned first as an account's name",
    {
      main: [
        transaction("2026-01-10", ["SGD  SGD 1,000.00", "Equity:Opening"]),
        transaction("2026-01-11", ["USD  10 USD", "SGD  -10 USD"]),
      ].join("\n"),
    },
  ],
  [
    "a cost, a lot price and a price line in commodities no posting amount writes",
    {
      main: [
        "P 2026-01-01 ACME 5.00000 JPY",
        "",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ 5.000 EUR", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  2 ACME {5.0000 GBP}", "Assets:Cash"]),
        transaction("2026-01-12", ["Assets:Broker  2 ACME @@ 1,000 CHF", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "precision rising by one place before any format",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  10.00 SGD", "Equity:Opening"]),
        transaction("2026-01-11", ["Assets:Cash  10.000 SGD", "Equity:Opening"]),
      ].join("\n"),
    },
  ],
  [
    "precision falling by one place before any format",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  10.000 SGD", "Equity:Opening"]),
        transaction("2026-01-11", ["Assets:Cash  10.00 SGD", "Equity:Opening"]),
      ].join("\n"),
    },
  ],
  [
    "a format between transactions fixes the style at its place",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  10 SGD", "Equity:Opening"]),
        "commodity SGD",
        "    format SGD 1,000.00",
        "",
        transaction("2026-01-11", ["Assets:Cash  10.0000 SGD", "Equity:Opening"]),
        "commodity SGD",
        "    format 1000.0 SGD",
        "",
      ].join("\n"),
    },
  ],
  [
    "a format at the start and at the end",
    {
      main: [
        "commodity USD",
        "    format USD 1,000.0",
        "",
        transaction("2026-01-10", ["Assets:Cash  10.000 USD", "Assets:Bank  -10 EUR"]),
        "commodity EUR",
        "    format 1000.00000 EUR",
      ].join("\n"),
    },
  ],
  [
    "every directive rule, repeated and nameless declarations",
    {
      main: [
        "commodity",
        "    format 1,000.00 SGD",
        "commodity SGD",
        "    format bogus",
        "    format 1000 USD",
        "    format 1000",
        "    alias S$",
        "    alias Shop;Cafe  ; a comment",
        "    value 2 USD",
        "    default",
        "    note a note",
        "commodity SGD  ; again",
        "    format 1.0 SGD",
        "commodity   ",
        "",
        transaction("2026-01-10", ["Assets:Cash  10 SGD", "Equity:Opening"]),
      ].join("\n"),
    },
  ],
  [
    "quantities past fifteen digits",
    {
      main: [
        transaction("2026-01-10", [
          "Assets:Cash  123456789012345678.123 SGD",
          "Equity:Opening  -123456789012345678.123 SGD",
        ]),
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      main: [
        "commodity SGD",
        "    format SGD 1,000.00",
        "",
        transaction("2026-01-10", ["Assets:Cash  10 SGD", "Equity:Opening"]),
      ]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
  ["two journals at identical offsets with different formats", identicalOffsets],
];

describe("commodities over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s alone", async (path) => {
    await expectSaved(setOf({ main: readFixture(path) }));
  });

  it.each(fixtures)("gives its saved results for %s beside itself", async (path) => {
    const source = readFixture(path);
    await expectSaved(setOf({ alpha: source, bravo: source }, "bravo"));
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(setOf({ main: source }));
  });

  it.each(instrumentsCases.map((entry) => [entry.name, entry.source] as const))(
    "gives its saved results for the instruments case %s",
    async (_, source) => {
      await expectSaved(setOf({ main: source }));
    },
  );

  it.each(handCases)("gives its saved results for %s", async (_, sources) => {
    for (const focus of Object.keys(sources)) {
      await expectSaved(setOf(sources, focus));
    }
  });

  it("reads each journal's own styles and declarations at identical offsets", async () => {
    expect(identicalOffsets["alpha"]?.length).toBe(identicalOffsets["bravo"]?.length);
    const outcome = await expectSaved(setOf(identicalOffsets));
    const journals = JSON.stringify(outcome.journals);
    expect(journals).toContain('"USD",{"commodity":"USD"');
    expect(journals).toContain('"SGD",{"commodity":"SGD"');
  });

  it("keeps declarations as views of their own tables on generated journals, readable and mixed", async () => {
    checkedDeclarations = 0;
    await fc.assert(
      fc.asyncProperty(generatedJournals, async ({ readableSource, mixedSource }) => {
        await expectOwnOutcome(setOf({ main: readableSource }));
        await expectOwnOutcome(setOf({ personal: mixedSource, household: readableSource }));
      }),
      parameters,
    );
    // The check above runs only where a declaration exists, so the run must reach some.
    expect(checkedDeclarations).toBeGreaterThan(parameters.numRuns / 2);
  });

  it("keeps declarations as views of their own tables, and reaches every rule, on generated journal sets", async () => {
    checkedDeclarations = 0;
    const exercised = new Map<string, number>();
    const count = (what: string): void => {
      exercised.set(what, (exercised.get(what) ?? 0) + 1);
    };
    await fc.assert(
      fc.asyncProperty(journalSets, async ({ sources, focus }) => {
        const outcome = await expectOwnOutcome(setOf(sources, focus));
        const texts = Object.values(sources);
        if (texts.length > 1 && texts.every((text) => text.length === texts[0]?.length)) {
          count("same-offsets");
        }
        if (texts.some((text) => /^ {4}format /m.test(text) && /^\d{4}-/m.test(text))) {
          count("format-and-amounts");
        }
        for (const code of new Set(outcome.diagnostics.map((found) => found.code))) {
          count(code);
        }
      }),
      parameters,
    );
    // The check above runs only where a declaration exists, so the run must reach some.
    expect(checkedDeclarations).toBeGreaterThan(parameters.numRuns / 2);
    // The generator must reach what the move could get wrong, not only plain journals.
    const atLeast = (what: string, share: number): void => {
      expect(exercised.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns * share);
    };
    atLeast("same-offsets", 1 / 10);
    atLeast("format-and-amounts", 1 / 4);
    for (const code of [
      "commodities/missing-commodity-name",
      "commodities/invalid-format",
      "commodities/format-commodity-mismatch",
      "commodities/commodity-alias",
      "commodities/commodity-value",
      "commodities/commodity-default",
    ]) {
      atLeast(code, 1 / 40);
    }
  });
});

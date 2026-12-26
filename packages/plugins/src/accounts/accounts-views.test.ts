import fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, PostingView, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { instrumentsKey, instrumentsPlugin } from "../instruments/instruments.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { lotsKey, lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { accountTreeKey, accountsPlugin } from "./accounts.js";
import { instrumentsCases } from "../../test-support/instruments-cases.js";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "accounts-views");

/*
 * The accounts plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference. Each journal set runs
 * under the default rules and with undeclared-account turned on, and every diagnostic, every
 * journal's account tree, and what lots, instruments, journal postings and the reports give
 * are saved. A declaration is saved by its offsets, argument and comments, and the tree's
 * must be a view of its own journal's tables, so a view of the wrong journal at the same
 * offsets shows.
 */

const parameters = propertyParameters(process.env);

const shared = [
  commoditiesPlugin,
  balancingPlugin,
  pricesPlugin,
  tagsPlugin,
  lotsPlugin,
  uuidPlugin,
];
const reports = [registerPlugin, balancePlugin];
const strict = { "accounts/undeclared-account": "error" } as const;

const hosts = [undefined, strict].map((rules) =>
  createHost({
    plugins: [...shared, accountsPlugin, instrumentsPlugin, journalReferencesPlugin, ...reports],
    ...(rules ? { rules } : {}),
  }),
);

type Spanned = { readonly start: number; readonly end: number };

type DeclarationLike = Spanned & {
  readonly keyword: string;
  readonly argument: string;
  readonly comments: readonly { readonly body: string }[];
};

type TreeAccountLike = {
  readonly name: string;
  readonly fullName: string;
  readonly reportedName: string;
  readonly parent: TreeAccountLike | undefined;
  readonly children: readonly TreeAccountLike[];
  readonly declaration: DeclarationLike | undefined;
};

type TreeLike = {
  readonly root: TreeAccountLike;
  readonly find: (fullName: string) => TreeAccountLike | undefined;
  readonly walk: () => readonly TreeAccountLike[];
};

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
      ];
}

function parentChain(treeAccount: TreeAccountLike): readonly string[] {
  const chain: string[] = [];
  for (let current = treeAccount.parent; current !== undefined; current = current.parent) {
    chain.push(current.fullName);
  }
  return chain;
}

function plainTreeAccount(treeAccount: TreeAccountLike): unknown {
  return [
    treeAccount.name,
    treeAccount.fullName,
    treeAccount.reportedName,
    parentChain(treeAccount),
    treeAccount.children.map((child) => child.name),
    plainDeclaration(treeAccount.declaration),
  ];
}

function plainTree(tree: TreeLike): unknown {
  const walked = tree.walk();
  return {
    root: plainTreeAccount(tree.root),
    walk: walked.map(plainTreeAccount),
    // find gives each walked account by its full name; "" is the root.
    found: walked.map((treeAccount) => tree.find(treeAccount.fullName)?.fullName),
    root2: tree.find("")?.fullName,
    missing: ["Nowhere", "Assets:Nowhere", ":", "::"].map((name) => tree.find(name)?.fullName),
  };
}

function postingsOf(result: RunResult, name: string): readonly PostingView[] {
  return result
    .useIn(name, journalTablesKey)
    .transactions.flatMap((transaction) => transaction.postings);
}

const plainSpan = (span: Spanned | undefined): unknown =>
  span === undefined ? undefined : [span.start, span.end];

type Side = { readonly journal: string; readonly posting: Spanned };

function plainSide(side: Side | undefined): unknown {
  return side === undefined ? undefined : [side.journal, side.posting.start, side.posting.end];
}

type PostingsAnswers = {
  readonly referenceOf: (
    posting: PostingView,
  ) => { account: string; journal: string; declaration: Spanned } | undefined;
  readonly counterpartOf: (posting: PostingView) => Side | undefined;
  readonly pairs: readonly { readonly local: Side; readonly remote: Side }[];
};

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(set: JournalSet, result: RunResult): Outcome {
  const names = [...set.journals.keys()];
  return {
    diagnostics: result.diagnostics,
    journals: names.map((name) => {
      const postings = result.useIn(name, journalReferencesKey) as unknown as PostingsAnswers;
      const lots = result.useIn(name, lotsKey);
      return {
        tree: plainTree(result.useIn(name, accountTreeKey) as unknown as TreeLike),
        lots: attempt(() => [
          lots.openLots().map((lot) => [lot.account, lot.commodity, plainSpan(lot.acquiredBy)]),
          lots.disposals().map((disposal) => [disposal.lot.account, plainSpan(disposal.posting)]),
        ]),
        placements: attempt(() =>
          result
            .useIn(name, instrumentsKey)
            .placements()
            .map((placement) => [placement.account, plainSpan(placement.lot.acquiredBy)]),
        ),
        pairs: postings.pairs.map((pair) => [plainSide(pair.local), plainSide(pair.remote)]),
        // Every journal's plugin service is asked about every posting of the set.
        references: names.map((other) =>
          postingsOf(result, other).map((posting) =>
            attempt(() => {
              const reference = postings.referenceOf(posting);
              return reference === undefined
                ? undefined
                : [reference.account, reference.journal, plainSpan(reference.declaration)];
            }),
          ),
        ),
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
      ...["2026-04-15", "2026-08-01", "2027-01-15"].map((now) =>
        attempt(() => result.report("instruments", ["--now", now]).text),
      ),
    ],
  };
}

/*
 * The moved tree's declarations are views of their own journal's tables, of `account`
 * directives, and every tree account's declaration is the one find gives for its name.
 */
/** Declarations the own-view check has checked, so a generated case can show it checked some. */
let checkedDeclarations = 0;

function expectOwnViews(set: JournalSet, result: RunResult): void {
  for (const name of set.journals.keys()) {
    const tables = result.useIn(name, journalTablesKey);
    const tree = result.useIn(name, accountTreeKey);
    for (const treeAccount of tree.walk()) {
      const declaration = treeAccount.declaration;
      if (declaration !== undefined) {
        expect(declaration.tables).toBe(tables);
        expect(declaration.keyword).toBe("account");
        expect(declaration.argument).toBe(treeAccount.fullName);
        expect(tree.find(treeAccount.fullName)?.declaration?.row).toBe(declaration.row);
        checkedDeclarations += 1;
      }
    }
  }
}

/** Runs every host over the set, checks its declarations are its own views, and gives the outcomes. */
async function expectOwnOutcomes(set: JournalSet): Promise<readonly Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const host of hosts) {
    const result = await host.run(set);
    expectOwnViews(set, result);
    outcomes.push(outcomeOf(set, result));
  }
  return outcomes;
}

async function expectSaved(set: JournalSet): Promise<readonly Outcome[]> {
  const outcomes = await expectOwnOutcomes(set);
  for (const outcome of outcomes) {
    saved.expect(outcome);
  }
  return outcomes;
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}
/*
 * Journals for the generator. Account names come in slots of one width, and every line form
 * has one width, so journals drawn from one skeleton put their declarations and postings at
 * the same offsets, and a tree read from the wrong journal's rows would look plausible.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const deepName = Array.from({ length: 40 }, (_, index) => `L${String(index % 10)}`).join(":");
const nameSlots: readonly (readonly string[])[] = [
  ["Assets:Bank:Checking", "Assets:Bank:Savingss"],
  ["Expenses:Food", "Expenses:Fuel"],
  ["Assets:Broker", "Assets:Brokes"],
  ["Assets:Deposits:Term", "Assets:Deposits:Teen"],
  [":A", "A:"],
  ["A::B", "A:B:"],
  ["A B", "A:B"],
  ["USD", "SGD"],
  ["account", "Account"],
  [deepName, deepName.toLowerCase()],
];

type DeclarationShape = {
  readonly slot: number;
  /** Before every transaction, between them, or after them all. */
  readonly at: 0 | 1 | 2;
  readonly form: number;
  readonly repeated: boolean;
};

type TransactionShape = {
  readonly first: number;
  readonly second: number;
  readonly form: number;
};

type JournalShape = {
  readonly declarations: readonly DeclarationShape[];
  readonly transactions: readonly TransactionShape[];
};

type Pick = {
  readonly name: (slot: number) => string;
  readonly journal: () => string;
  readonly sign: " " | "-";
};

// Every form of a declaration body has one width for one pick of names.
const declarationForms: readonly ((pick: Pick, slot: number) => readonly string[])[] = [
  () => [],
  () => ["    ; booking: fifo"],
  () => ["    ; booking: lifo"],
  () => ["    ; booking: bogus"],
  (pick) => [`    ; journal: ${pick.journal()}`],
  () => [
    "    ; instrument: deposit",
    "    ; maturity: 2026-07-15",
    "    ; day-count: act/365",
    "    ; compounding: simple",
    "    ; payout: maturity",
    "    ; rate: 2.50%",
  ],
  () => ["    ; instrument: deposit", "    ; maturity: 2026-07-15"],
  (pick, slot) => [`    alias ${pick.name(slot)}x`],
  () => ["    payee Market"],
  () => ["    value 2 SGD"],
  () => ["    check commodity == 'SGD'"],
  () => ["    assert account =~ /^A/"],
  () => ["    note just a note"],
];

// The sign is the journal's, so journals that point at each other can pair their postings.
const transactionForms: readonly ((
  first: string,
  second: string,
  sign: " " | "-",
) => readonly string[])[] = [
  (first, second, sign) => [`    ${first}  ${sign}10.00 SGD`, `    ${second}`],
  (first, second) => [`    ${first}  10 ACME @ 5.00 SGD`, `    ${second}`],
  (first, second) => [`    ${first}  -5 ACME {5.00 SGD} @ 6.00 SGD`, `    ${second}`],
  (first, second) => [`    ${first}  -10.00 SGD`, `    ${second}  10.00 SGD`],
];

// Slot 0 and the journal tag are drawn more often, so journals that point at each other pair.
const slot = (max: number): fc.Arbitrary<number> =>
  fc.oneof({ arbitrary: fc.constant(0), weight: 1 }, { arbitrary: fc.nat({ max }), weight: 1 });

const declarationShape: fc.Arbitrary<DeclarationShape> = fc.record({
  slot: slot(nameSlots.length),
  at: fc.constantFrom(0, 0, 1, 2),
  form: fc.oneof(
    { arbitrary: fc.constant(4), weight: 1 },
    { arbitrary: fc.nat({ max: declarationForms.length - 1 }), weight: 2 },
  ),
  repeated: fc.boolean(),
});

const transactionShape: fc.Arbitrary<TransactionShape> = fc.record({
  first: slot(nameSlots.length - 1),
  second: fc.nat({ max: nameSlots.length - 1 }),
  form: fc.nat({ max: transactionForms.length - 1 }),
});

const skeleton: fc.Arbitrary<JournalShape> = fc.record({
  declarations: fc.array(declarationShape, { maxLength: 5 }),
  transactions: fc.array(transactionShape, { minLength: 1, maxLength: 5 }),
});

function picker(variants: readonly number[], journal: string): Pick {
  const others = journalNames.filter((name) => name !== journal);
  let next = 0;
  return {
    sign: journal === "alpha" ? " " : "-",
    // One variant per slot for the whole journal, so a declaration names what is posted.
    name: (at) => {
      const spellings = nameSlots[at] ?? [""];
      return spellings[(variants[at] ?? 0) % spellings.length] ?? "";
    },
    journal: () => {
      next += 1;
      return others[next % others.length] ?? "alpha";
    },
  };
}

function declarationText(shape: DeclarationShape, pick: Pick): string {
  // A slot past the last stands for an account directive with no name.
  const name = shape.slot === nameSlots.length ? "" : pick.name(shape.slot);
  const header = name === "" ? "account" : `account ${name}`;
  const lines = [header, ...(declarationForms[shape.form] ?? (() => []))(pick, shape.slot), ""];
  return (shape.repeated ? [...lines, ...lines] : lines).join("\n");
}

function transactionText(shape: TransactionShape, pick: Pick, index: number): string {
  const form = transactionForms[shape.form] ?? transactionForms[0];
  return [
    `2026-0${String(1 + (index % 9))}-10 Item`,
    ...(form as NonNullable<typeof form>)(
      pick.name(shape.first),
      pick.name(shape.second),
      pick.sign,
    ),
    "",
  ].join("\n");
}

function journalText(shape: JournalShape, variants: readonly number[], journal: string): string {
  const pick = picker(variants, journal);
  const declarations = (at: number): string[] =>
    shape.declarations
      .filter((declaration) => declaration.at === at)
      .map((declaration) => declarationText(declaration, pick));
  const transactions = shape.transactions.map((transaction, index) =>
    transactionText(transaction, pick, index),
  );
  const middle = Math.ceil(transactions.length / 2);
  return [
    ...declarations(0),
    ...transactions.slice(0, middle),
    ...declarations(1),
    ...transactions.slice(middle),
    ...declarations(2),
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
        return [name, journalText(shape, variants[index] as number[], name)];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });

const transaction = (date: string, lines: readonly string[]): string =>
  [`${date} Item`, ...lines.map((line) => `    ${line}`), ""].join("\n");

const mirrored = (own: string, other: string, sign: "" | "-"): string =>
  [
    "account Assets:Shared",
    `    ; journal: ${other}`,
    "",
    `account Assets:Shared`,
    `    ; journal: ${own}`,
    "",
    transaction("2026-01-10", [`Assets:Shared  ${sign}10.00 SGD`, "Equity:Opening"]),
  ].join("\n");

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "odd names, declared and posted",
    {
      main: [
        "account :A",
        "account A::B",
        "account A:",
        "account",
        "account   ",
        "account A B",
        "",
        transaction("2026-01-10", [":A  10.00 SGD", "A::B"]),
        transaction("2026-01-11", ["A:  10.00 SGD", "A B"]),
        transaction("2026-01-12", [":A:B  10.00 SGD", "::"]),
      ].join("\n"),
    },
  ],
  [
    "a very deep name",
    {
      main: [
        `account ${Array.from({ length: 600 }, () => "A").join(":")}`,
        "",
        transaction("2026-01-10", [
          `${Array.from({ length: 600 }, () => "A").join(":")}  10.00 SGD`,
          `${Array.from({ length: 400 }, () => "B").join(":")}`,
        ]),
      ].join("\n"),
    },
  ],
  [
    "a name posted many times, used before its declaration, never declared, and declared only on a repeat",
    {
      main: [
        "account Assets:Bank:Checking",
        "",
        ...Array.from({ length: 6 }, (_, index) =>
          transaction(`2026-01-1${String(index)}`, [
            "Expenses:Food  10.00 SGD",
            "Assets:Bank:Checking",
          ]),
        ),
        transaction("2026-02-10", ["Expenses:Fuel  10.00 SGD", "Assets:Cash"]),
        "account Expenses:Food",
        "account Expenses:Food",
        "    ; booking: lifo",
        "",
        transaction("2026-03-10", ["Expenses:Food  10.00 SGD", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "account names that equal a commodity or a keyword",
    {
      main: [
        "commodity SGD",
        "account SGD",
        "account account",
        "",
        transaction("2026-01-10", ["SGD  10.00 SGD", "account"]),
        transaction("2026-01-11", ["commodity  10.00 SGD", "USD"]),
        transaction("2026-01-12", ["USD  10 USD", "SGD  -10 USD"]),
      ].join("\n"),
    },
  ],
  [
    "every directive rule",
    {
      main: [
        "account",
        "    check commodity == 'SGD'",
        "account Assets:Bank:Checking",
        "    alias Checking",
        "    alias Shop;Cafe  ; a comment",
        "    payee Market",
        "    value 2 SGD",
        "    check commodity == 'SGD'",
        "    assert account =~ /^A/",
        "    note just a note",
        "    default",
        "",
        transaction("2026-01-10", ["Expenses:Food  10.00 SGD", "Assets:Bank:Checking"]),
      ].join("\n"),
    },
  ],
  [
    "the first declaration of a name, with an empty one between",
    {
      main: [
        "account Assets:Broker  ; first",
        "    ; booking: lifo",
        "account",
        "account Assets:Broker  ; second",
        "    ; booking: fifo",
        "",
        transaction("2026-01-10", ["Assets:Broker  10 ACME @ 5.00 SGD", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  10 ACME @ 6.00 SGD", "Assets:Cash"]),
        transaction("2026-01-12", ["Assets:Broker  -10 ACME @ 7.00 SGD", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a declared parent with postings only to its child",
    {
      main: [
        "account Assets:Bank",
        "    ; booking: bogus",
        "",
        transaction("2026-01-10", ["Assets:Bank:Checking  10.00 SGD", "Equity:Opening"]),
      ].join("\n"),
    },
  ],
  [
    "two journals at identical offsets that point at each other",
    { alpha: mirrored("alpha", "bravo", ""), bravo: mirrored("bravo", "alpha", "-") },
  ],
  [
    "three journals at identical offsets with different declarations",
    {
      alpha: [
        "account Assets:Aaaa",
        "    ; booking: lifo",
        "",
        transaction("2026-01-10", ["Assets:Aaaa  10 ACME @ 5.00 SGD", "Assets:Cash"]),
      ].join("\n"),
      bravo: [
        "account Assets:Bbbb",
        "    ; booking: fifo",
        "",
        transaction("2026-01-10", ["Assets:Aaaa  10 ACME @ 5.00 SGD", "Assets:Cash"]),
      ].join("\n"),
      delta: [
        "account Assets:Aaaa",
        "    ; journal: alpha",
        "",
        transaction("2026-01-10", ["Assets:Aaaa  10 ACME @ 5.00 SGD", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      main: [
        "account Assets:Bank:Checking",
        "    ; booking: fifo",
        "",
        transaction("2026-01-10", ["Expenses:Food  10.00 SGD", "Assets:Bank:Checking"]),
        "account Expenses:Food",
        "",
      ]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
];

describe("accounts over views and columns", () => {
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

  it("reads each journal's own declarations at identical offsets", async () => {
    const sources = {
      alpha: [
        "account Assets:Aaaa  ; aaaa",
        "",
        transaction("2026-01-10", ["Assets:Aaaa  10.00 SGD", "Assets:Cash"]),
      ].join("\n"),
      bravo: [
        "account Assets:Bbbb  ; bbbb",
        "",
        transaction("2026-01-10", ["Assets:Bbbb  10.00 SGD", "Assets:Cash"]),
      ].join("\n"),
    };
    expect(sources.alpha.length).toBe(sources.bravo.length);
    const [outcome] = await expectSaved(setOf(sources));
    const journals = JSON.stringify(outcome?.journals);
    expect(journals).toContain("Assets:Bbbb");
    expect(journals).toContain("bbbb");
  });

  it("keeps declarations as views of their own tables on generated journals, readable and mixed", async () => {
    checkedDeclarations = 0;
    await fc.assert(
      fc.asyncProperty(generatedJournals, async ({ readableSource, mixedSource }) => {
        await expectOwnOutcomes(setOf({ main: readableSource }));
        await expectOwnOutcomes(setOf({ personal: mixedSource, household: readableSource }));
      }),
      parameters,
    );
    // The check above runs only where a declaration exists, so the run must reach some.
    expect(checkedDeclarations).toBeGreaterThan(parameters.numRuns / 2);
  });

  it("keeps declarations as views of their own tables on generated journals headed by odd names", async () => {
    checkedDeclarations = 0;
    const names = fc.constantFrom("Assets", "Assets:Bank", ":A", "A::B", "A:", "", "  ", "A B");
    const declared = fc
      .array(names, { maxLength: 6 })
      .map((list) => list.map((name) => `account ${name}`).join("\n"));
    await fc.assert(
      fc.asyncProperty(generatedJournals, declared, async ({ readableSource }, head) => {
        await expectOwnOutcomes(setOf({ main: `${head}\n\n${readableSource}` }));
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
        const outcomes = await expectOwnOutcomes(setOf(sources, focus));
        const texts = Object.values(sources);
        if (texts.length > 1 && texts.every((text) => text.length === texts[0]?.length)) {
          count("same-offsets");
        }
        const journals = JSON.stringify(outcomes.map((outcome) => outcome.journals));
        if (journals.includes('"pairs":[[')) {
          count("paired");
        }
        for (const code of new Set(
          outcomes.flatMap((outcome) => outcome.diagnostics.map((found) => found.code)),
        )) {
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
    atLeast("paired", 1 / 100);
    for (const code of [
      "accounts/undeclared-account",
      "accounts/missing-account-name",
      "accounts/account-alias",
      "accounts/account-payee",
      "accounts/account-value",
      "accounts/unrun-check",
      "accounts/unrun-assert",
      "lots/unknown-booking",
      "journal-references/shadowed-journal-tag",
    ]) {
      atLeast(code, 1 / 40);
    }
  });
});

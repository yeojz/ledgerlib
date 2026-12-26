import * as fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, PostingView, RunResult, TransactionView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsKey, tagsPlugin } from "./tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "tags-views");

/*
 * The tags plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference. Each journal set runs
 * under the default rules and with undeclared-tag turned on, and every diagnostic, the answer
 * of every journal's plugin service for every transaction and posting view of every journal in the
 * set, and the output of the plugins that read tags are saved. A tag's span is saved by its
 * offsets, so an answer read from the wrong journal's rows at the same offsets shows in its
 * key or value.
 */

const parameters = propertyParameters(process.env);

const base = [
  commoditiesPlugin,
  accountsPlugin,
  balancingPlugin,
  journalReferencesPlugin,
  pricesPlugin,
];
const consumers = [uuidPlugin, registerPlugin, balancePlugin];
const strict = { "tags/undeclared-tag": "error" } as const;

const hosts = [undefined, strict].map((rules) =>
  createHost({ plugins: [...base, tagsPlugin, ...consumers], ...(rules ? { rules } : {}) }),
);

/** An owner as the plugin service is asked about it. */
type Owner = TransactionView | PostingView;

type Answers = {
  readonly tagsOf: (owner: Owner) => readonly {
    readonly key: string;
    readonly form: string;
    readonly value: string;
    readonly span: { readonly start: number; readonly end: number };
  }[];
};

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

/** Every transaction of a journal followed by its postings, in file order. */
function viewOwnersOf(result: RunResult, name: string): readonly (TransactionView | PostingView)[] {
  return result
    .useIn(name, journalTablesKey)
    .transactions.flatMap((transaction) => [transaction, ...transaction.postings]);
}

function answerFor(service: Answers, owner: Owner): unknown {
  return attempt(() =>
    service
      .tagsOf(owner)
      .map(({ key, form, value, span }) => [key, form, value, span.start, span.end]),
  );
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(set: JournalSet, result: RunResult): Outcome {
  const names = [...set.journals.keys()];
  return {
    diagnostics: result.diagnostics,
    // Every journal's plugin service is asked about every owner of the set, its own and the others'.
    journals: names.map((name) => {
      const service = result.useIn(name, tagsKey) as unknown as Answers;
      return names.map((other) =>
        viewOwnersOf(result, other).map((owner) => answerFor(service, owner)),
      );
    }),
    reports: [
      attempt(() => result.report("transactions", []).text),
      attempt(() => {
        const register = result.report("register", []);
        return [register.text, register.rows];
      }),
      attempt(() => {
        const balance = result.report("balance", []);
        return [balance.text, balance.rows];
      }),
    ],
  };
}

async function outcomesOfSet(set: JournalSet): Promise<readonly Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const host of hosts) {
    outcomes.push(outcomeOf(set, await host.run(set)));
  }
  return outcomes;
}

async function expectSaved(set: JournalSet): Promise<readonly Outcome[]> {
  const outcomes = await outcomesOfSet(set);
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
 * Journals for the generator. Every key, value and line of one form has one width, so
 * journals drawn from one skeleton put their transactions, postings and comments at the same
 * offsets, and an answer read from the wrong journal's rows would look plausible.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const tagKeys = ["Trips", "trips", "TRIPS", "Value", "VALUE", "Ärger", "ärger", "Store"];
const tagValues = ["10 SGD", "20 SGD", "mkt-01"];

type Pick = { readonly key: string; readonly other: string; readonly value: string };

const commentForms = [
  ({ key, value }: Pick) => `; ${key}: ${value}`,
  ({ key, value }: Pick) => `; ${key}:: "${value}"`,
  ({ key, value }: Pick) => `; ${key}:: ""${" ".repeat(value.length)}`,
  ({ key, value }: Pick) => `; ${key}:: ${value} * 2`,
  ({ key, value }: Pick) => `; :${key}:${" ".repeat(value.length)}`,
  ({ key, other }: Pick) => `; :${key}::${other}: and :${key}:`,
  ({ key, value }: Pick) => `; ${key}:${" ".repeat(value.length)}`,
  ({ value }: Pick) => `; a note on ${value}`,
  ({ key, value }: Pick) => `; ${key}:: '${value}'`,
  ({ key, value }: Pick) => `; ${key}:: "${value}" + 1`,
  ({ key, value }: Pick) => `; ::${key}: ${value}`,
] as const;

type CommentShape = { readonly form: number; readonly onPosting: boolean };

type TransactionShape = {
  readonly comments: readonly CommentShape[];
  readonly headerComment: boolean;
  readonly postingLineComment: boolean;
};

type DeclarationShape = {
  readonly atTop: boolean;
  readonly named: boolean;
  readonly assertion: 0 | 1 | 2;
};

type JournalShape = {
  readonly transactions: readonly TransactionShape[];
  readonly declarations: readonly DeclarationShape[];
};

const transactionShape: fc.Arbitrary<TransactionShape> = fc.record({
  comments: fc.array(
    fc.record({
      form: fc.nat({ max: commentForms.length - 1 }),
      onPosting: fc.constantFrom(false, false, true),
    }),
    { maxLength: 3 },
  ),
  headerComment: fc.boolean(),
  postingLineComment: fc.boolean(),
});

const declarationShape: fc.Arbitrary<DeclarationShape> = fc.record({
  atTop: fc.boolean(),
  named: fc.constantFrom(true, true, true, false),
  assertion: fc.constantFrom(0, 0, 1, 2),
});

const skeleton: fc.Arbitrary<JournalShape> = fc.record({
  transactions: fc.array(transactionShape, { minLength: 1, maxLength: 5 }),
  declarations: fc.array(declarationShape, { maxLength: 3 }),
});

function picker(picks: readonly number[]): () => Pick {
  let next = 0;
  const at = (list: readonly string[]): string => {
    const value = list[(picks[next % picks.length] ?? 0) % list.length] ?? "";
    next += 1;
    return value;
  };
  return () => ({ key: at(tagKeys), other: at(tagKeys), value: at(tagValues) });
}

function transactionText(shape: TransactionShape, pick: () => Pick, index: number): string {
  const header = `2026-01-${String(10 + index)} Item${shape.headerComment ? `  ; :${pick().key}:` : ""}`;
  const own = shape.comments.filter((comment) => !comment.onPosting);
  const onPosting = shape.comments.filter((comment) => comment.onPosting);
  const commentLine = (comment: CommentShape, indent: string): string =>
    `${indent}${(commentForms[comment.form] ?? commentForms[0])(pick())}`;
  const sameLine = shape.postingLineComment ? `  ; ${pick().key}: ${pick().value}` : "";
  return [
    header,
    ...own.map((comment) => commentLine(comment, "    ")),
    `    Expenses:Food  10.00 SGD${sameLine}`,
    ...onPosting.map((comment) => commentLine(comment, "        ")),
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

function declarationText(shape: DeclarationShape, pick: () => Pick): string {
  const lines = [shape.named ? `tag ${pick().key}` : "tag"];
  if (shape.assertion === 1) {
    lines.push("    check value =~ /^m/");
  } else if (shape.assertion === 2) {
    lines.push('    assert value != "beach"');
  }
  return [...lines, ""].join("\n");
}

function journalText(shape: JournalShape, picks: readonly number[]): string {
  const pick = picker(picks);
  const declarations = (atTop: boolean): string[] =>
    shape.declarations
      .filter((declaration) => declaration.atTop === atTop)
      .map((declaration) => declarationText(declaration, pick));
  return [
    ...declarations(true),
    ...shape.transactions.map((transaction, index) => transactionText(transaction, pick, index)),
    ...declarations(false),
  ].join("\n");
}

const journalSets: fc.Arbitrary<{ readonly sources: Record<string, string>; focus: string }> = fc
  .record({
    count: fc.constantFrom(1, 2, 2, 3),
    shared: fc.boolean(),
    skeletons: fc.array(skeleton, { minLength: 3, maxLength: 3 }),
    picks: fc.array(fc.array(fc.nat({ max: 23 }), { minLength: 1, maxLength: 12 }), {
      minLength: 3,
      maxLength: 3,
    }),
    focus: fc.nat(),
  })
  .map(({ count, shared, skeletons, picks, focus }) => {
    const names = journalNames.slice(0, count);
    const sources = Object.fromEntries(
      names.map((name, index) => {
        const shape = (shared ? skeletons[0] : skeletons[index]) as JournalShape;
        return [name, journalText(shape, picks[index] as number[])];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });

const plain = (date: string, comments: readonly string[], postingComments?: string): string =>
  [
    `${date} Item`,
    ...comments.map((comment) => `    ${comment}`),
    `    Expenses:Food  10.00 SGD${postingComments ?? ""}`,
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "every tag form on one transaction",
    {
      main: plain("2026-01-10", [
        "; Trip: market",
        '; Trip:: "market"',
        "; Trip:: 42 + 1",
        "; :Trip:Store:",
        "; Trip:",
        "; Trip::",
        "; a note with :Trip: inside",
      ]),
    },
  ],
  [
    "several tags in one comment, the first group only",
    { main: plain("2026-01-10", ["; :a::b: and :c:", "; :Trip:Store: :Late:"]) },
  ],
  [
    "header and note comments",
    {
      main: [
        "2026-01-10 Item  ; :Trip:",
        "    ; just a note",
        "    ; Trip: market",
        "    Expenses:Food  10.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    },
  ],
  [
    "posting tags, on the posting line and below it, none inherited from the transaction",
    {
      main: [
        "2026-01-10 Item",
        "    ; :Trip:",
        "    ; Store: market",
        "    Expenses:Food  10.00 SGD  ; Receipt: 42",
        "        ; :Late:",
        '        ; Store:: "corner"',
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    },
  ],
  [
    "valuation tags in every form",
    {
      main: [
        plain("2026-01-10", ["; VALUE: 300 SGD"]),
        plain("2026-01-11", [], "  ; Value:: 300 SGD"),
        plain("2026-01-12", ['; value:: "300 SGD"', "; VALUE:", '; VALUE:: ""', "; :VALUE:"]),
        plain("2026-01-13", ["; Value:", "; VALUE: 300 SGD"]),
        plain("2026-01-14", ["; Values: 300 SGD"]),
      ].join("\n"),
    },
  ],
  [
    "declarations before, after and in another case, repeated spellings, and an empty one",
    {
      main: [
        "tag Trip",
        "tag",
        "    check value =~ /^m/",
        '    assert value != "beach"',
        "",
        plain("2026-01-10", ["; Trip: market", "; trip: other", "; TRIP: again", "; Store: x"]),
        plain("2026-01-11", ["; Ärger: x", "; ärger: y", "; Store: x"]),
        "tag Store",
        "tag ärger",
        "",
        plain("2026-01-12", ["; Store: x", "; ärger: y"]),
      ].join("\n"),
    },
  ],
  [
    "the same tags in two journals at identical offsets",
    {
      alpha: [plain("2026-01-10", ["; Trip: aaaa"]), plain("2026-01-11", [])].join("\n"),
      bravo: [plain("2026-01-10", ["; Trip: aaaa"]), plain("2026-01-11", [])].join("\n"),
    },
  ],
  [
    "different tags at identical offsets in three journals",
    {
      alpha: plain("2026-01-10", ["; Trip: aaaa"], "  ; :Late:"),
      bravo: plain("2026-01-10", ["; Shop: bbbb"], "  ; :Soon:"),
      delta: ["tag Trip", "", plain("2026-01-10", ["; VALUE: 1"], "  ; :Trip:")].join("\n"),
    },
  ],
  [
    "bare comments and comments of the marker only",
    {
      main: [
        "2026-01-10 Item  ;",
        "    ;",
        "    ;   ",
        "    ; Trip: market",
        "    Expenses:Food  10.00 SGD  ;",
        "        ;",
        "        ; :Late:",
        "    Assets:Bank:Checking  ;  ",
        "",
        "2026-01-11 Item",
        "    ;",
        "    Expenses:Food  10.00 SGD",
        "    Assets:Bank:Checking",
        ";",
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      main: [plain("2026-01-10", ["; Trip: market", "; :Late:"], "  ; VALUE: 1"), "tag Trip", ""]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
  [
    "a header comment ending the file with no line ending",
    { main: [plain("2026-01-10", ["; Trip: market"]), "2026-01-11 Item  ; :Trip:"].join("\n") },
  ],
];

describe("tags over views and columns", () => {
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

  it.each(handCases)("gives its saved results for %s", async (_, sources) => {
    for (const focus of Object.keys(sources)) {
      await expectSaved(setOf(sources, focus));
    }
  });

  it("answers for each journal's own owner at identical offsets", async () => {
    const sources = {
      alpha: plain("2026-01-10", ["; Trip: aaaa"], "  ; :Late:"),
      bravo: plain("2026-01-10", ["; Shop: bbbb"], "  ; :Soon:"),
    };
    expect(sources.alpha.length).toBe(sources.bravo.length);
    const [outcome] = await expectSaved(setOf(sources));
    const answers = JSON.stringify(outcome?.journals);
    expect(answers).toContain("Shop");
    expect(answers).toContain("Soon");
  });

  it("reaches every tag form and rule on generated journal sets", async () => {
    const exercised = new Map<string, number>();
    const count = (what: string): void => {
      exercised.set(what, (exercised.get(what) ?? 0) + 1);
    };
    await fc.assert(
      fc.property(journalSets, async ({ sources, focus }) => {
        const outcomes = await outcomesOfSet(setOf(sources, focus));
        const texts = Object.values(sources);
        if (texts.length > 1 && texts.every((text) => text.length === texts[0]?.length)) {
          count("same-offsets");
        }
        const answers = JSON.stringify(outcomes.map((outcome) => outcome.journals));
        for (const form of ["value", "typed", "expression", "flag"]) {
          if (answers.includes(`"${form}"`)) {
            count(form);
          }
        }
        for (const code of new Set(
          outcomes.flatMap((outcome) => outcome.diagnostics.map((found) => found.code)),
        )) {
          count(code);
        }
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only journals with no tags.
    const atLeast = (what: string, share: number): void => {
      expect(exercised.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns * share);
    };
    atLeast("same-offsets", 1 / 10);
    for (const form of ["value", "typed", "expression", "flag"]) {
      atLeast(form, 1 / 4);
    }
    for (const rule of [
      "valuation-tag",
      "undeclared-tag",
      "missing-tag-name",
      "unrun-check",
      "unrun-assert",
    ]) {
      atLeast(`tags/${rule}`, 1 / 20);
    }
  });
});

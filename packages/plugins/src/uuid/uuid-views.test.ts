import * as fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, RunResult, TransactionView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { assignUuids } from "./assign-uuids.js";
import { transactionUuidsKey, uuidPlugin } from "./uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "uuid-views");

/*
 * The uuid plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference: every diagnostic, the
 * answer of every journal's plugin service for every transaction view of every journal in the set and
 * for every uuid the set mentions, the transactions report and the register report of the
 * focus journal, and what assignUuids gives. A transaction or comment a plugin service holds is saved
 * by its offsets and its own text, so a view of the wrong journal's tables at the same offsets
 * shows.
 */

const parameters = propertyParameters(process.env);

const base = [
  commoditiesPlugin,
  accountsPlugin,
  balancingPlugin,
  journalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
];
const host = createHost({ plugins: [...base, uuidPlugin, registerPlugin] });

type Spanned = { readonly start: number; readonly end: number; readonly text: string };

/** A transaction as the plugin service is asked about it. */
type Asked = TransactionView;

/** The plugin service, read through what it answers. */
type Answers = {
  readonly lookup: (
    uuid: string,
  ) =>
    | { readonly kind: "none" }
    | { readonly kind: "several" }
    | { readonly kind: "one"; readonly transaction: Spanned };
  readonly uuidOf: (transaction: Asked) => string | undefined;
  readonly identityCommentOf: (
    transaction: Asked,
  ) => (Spanned & { readonly body: string }) | undefined;
};

function plainSpanned(found: Spanned | undefined): unknown {
  return found === undefined ? undefined : [found.start, found.end, found.text];
}

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

/*
 * Every word after a uuid key in any journal of the set, in any form, with its casing changed,
 * and a uuid that nothing holds, so lookup is asked about held, shared, repeated, ignored and
 * missing uuids alike.
 */
function candidateUuids(set: JournalSet): readonly string[] {
  const found = new Set(["", "no-such-uuid"]);
  for (const journal of set.journals.values()) {
    for (const match of journal.source.matchAll(/uuid:{0,2}[ \t]*"?([^"\s]*)/giu)) {
      const value = match[1] ?? "";
      found.add(value);
      found.add(value.toUpperCase());
    }
  }
  return [...found].toSorted();
}

function answersFor(service: Answers, transaction: Asked): unknown {
  return {
    uuid: attempt(() => service.uuidOf(transaction)),
    identity: attempt(() => {
      const comment = service.identityCommentOf(transaction);
      return comment === undefined ? undefined : [plainSpanned(comment), comment.body];
    }),
  };
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(set: JournalSet, result: RunResult): Outcome {
  const names = [...set.journals.keys()];
  const uuids = candidateUuids(set);
  const journals = names.map((name) => {
    const service = result.useIn(name, transactionUuidsKey) as unknown as Answers;
    return {
      name,
      // Every journal's plugin service is asked about every transaction of the set, its own and the others'.
      answers: names.map((other) =>
        result
          .useIn(other, journalTablesKey)
          .transactions.map((transaction) => answersFor(service, transaction)),
      ),
      lookups: uuids.map((uuid) => {
        const found = service.lookup(uuid);
        return found.kind === "one"
          ? [uuid, found.kind, plainSpanned(found.transaction)]
          : [uuid, found.kind];
      }),
    };
  });
  return {
    diagnostics: result.diagnostics,
    journals,
    reports: [
      attempt(() => result.report("transactions", []).text),
      attempt(() => {
        const register = result.report("register", []);
        return [register.text, register.rows];
      }),
    ],
  };
}

async function outcomeOfSet(set: JournalSet): Promise<Outcome> {
  return outcomeOf(set, await host.run(set));
}

async function expectSaved(set: JournalSet): Promise<Outcome> {
  const actual = await outcomeOfSet(set);
  const assigned = [...set.journals.values()].map((journal) => assignedOf(journal.source));
  saved.expect({ outcome: actual, assigned });
  return actual;
}

function sequenceOfUuids(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
  };
}

function assignedOf(source: string): unknown {
  return attempt(() => assignUuids(parse(source).tables, sequenceOfUuids()));
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}
/*
 * Journals for the generator. Every uuid value and every line of one form has one width, so
 * journals drawn from one skeleton put their transactions and comments at the same offsets,
 * and an answer read from the wrong journal's rows would look plausible.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const uuidValues = ["uuid-aaaa-0001", "uuid-aaaa-0002", "UUID-AAAA-0001", "uuid-bbbb-0001"];

const commentForms = [
  (value: string) => `; UUID: ${value}`,
  (value: string) => `; uuid: ${value}`,
  (value: string) => `; Uuid:: "${value}"`,
  (value: string) => `; uuid:: ${value}`,
  (value: string) => `; uuid:: ""${" ".repeat(value.length)}`,
  (value: string) => `; :uuid:${" ".repeat(value.length)}`,
  (value: string) => `; UUID:${" ".repeat(value.length)}`,
  (value: string) => `; note: ${value}`,
  (value: string) => `; see uuid ${value}`,
  (value: string) => `; :other: UUID: ${value}`,
] as const;

type CommentShape = { readonly form: number; readonly onPosting: boolean };

type TransactionShape = {
  readonly comments: readonly CommentShape[];
  readonly headerComment: boolean;
};

const transactionShape: fc.Arbitrary<TransactionShape> = fc.record({
  comments: fc.array(
    fc.record({
      form: fc.nat({ max: commentForms.length - 1 }),
      onPosting: fc.constantFrom(false, false, false, true),
    }),
    { maxLength: 3 },
  ),
  headerComment: fc.boolean(),
});

const skeleton = fc.array(transactionShape, { minLength: 1, maxLength: 6 });

function transactionText(shape: TransactionShape, values: () => string, index: number): string {
  const header = `2026-01-${String(10 + index)} Item${shape.headerComment ? `  ; uuid: ${values()}` : ""}`;
  const own = shape.comments.filter((comment) => !comment.onPosting);
  const onPosting = shape.comments.filter((comment) => comment.onPosting);
  const commentLine = (comment: CommentShape, indent: string): string =>
    `${indent}${(commentForms[comment.form] ?? commentForms[0])(values())}`;
  return [
    header,
    ...own.map((comment) => commentLine(comment, "    ")),
    "    Expenses:Food  10.00 SGD",
    ...onPosting.map((comment) => commentLine(comment, "        ")),
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

function journalText(shape: readonly TransactionShape[], picks: readonly number[]): string {
  let next = 0;
  const values = (): string => {
    const value = uuidValues[(picks[next % picks.length] ?? 0) % uuidValues.length] ?? "";
    next += 1;
    return value;
  };
  return shape.map((transaction, index) => transactionText(transaction, values, index)).join("\n");
}

const journalSets: fc.Arbitrary<{ readonly sources: Record<string, string>; focus: string }> = fc
  .record({
    count: fc.constantFrom(1, 2, 2, 3),
    shared: fc.boolean(),
    skeletons: fc.array(skeleton, { minLength: 3, maxLength: 3 }),
    picks: fc.array(fc.array(fc.nat({ max: 7 }), { minLength: 1, maxLength: 12 }), {
      minLength: 3,
      maxLength: 3,
    }),
    focus: fc.nat(),
  })
  .map(({ count, shared, skeletons, picks, focus }) => {
    const names = journalNames.slice(0, count);
    const sources = Object.fromEntries(
      names.map((name, index) => {
        const shape = (shared ? skeletons[0] : skeletons[index]) as TransactionShape[];
        return [name, journalText(shape, picks[index] as number[])];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });

const plain = (date: string, comments: readonly string[]): string =>
  [
    `${date} Item`,
    ...comments.map((comment) => `    ${comment}`),
    "    Expenses:Food  10.00 SGD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "duplicates within one journal, repeated tags and an ignored earlier tag",
    {
      main: [
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-12", ["; UUID: uuid-aaaa-0002", "; uuid: uuid-aaaa-0003"]),
        plain("2026-01-13", ["; uuid: uuid-aaaa-0002"]),
        plain("2026-01-14", ["; UUID: uuid-aaaa-0003"]),
      ].join("\n"),
    },
  ],
  [
    "the same uuid in two journals at identical offsets",
    {
      alpha: [plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]), plain("2026-01-11", [])].join("\n"),
      bravo: [plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]), plain("2026-01-11", [])].join("\n"),
    },
  ],
  [
    "different uuids at identical offsets in three journals",
    {
      alpha: plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
      bravo: plain("2026-01-10", ["; UUID: uuid-aaaa-0002"]),
      delta: plain("2026-01-10", ["; UUID: uuid-aaaa-0001", "; UUID: uuid-aaaa-0002"]),
    },
  ],
  [
    "missing, empty, flag, expression and typed uuids",
    {
      main: [
        plain("2026-01-10", []),
        plain("2026-01-11", ["; UUID:"]),
        plain("2026-01-12", ["; :uuid:"]),
        plain("2026-01-13", ['; uuid:: ""']),
        plain("2026-01-14", ["; uuid:: uuid-aaaa-0001"]),
        plain("2026-01-15", ['; Uuid:: "  uuid-aaaa-0002  "']),
        plain("2026-01-16", ['; UUID:: "uuid\\n0003"']),
        plain("2026-01-17", ["; see the uuid below", "; UUID: uuid-aaaa-0004"]),
      ].join("\n"),
    },
  ],
  [
    "a uuid on a posting and one on the header line",
    {
      main: [
        "2026-01-10 Item  ; UUID: uuid-aaaa-0001",
        "    Expenses:Food  10.00 SGD",
        "        ; UUID: uuid-aaaa-0002",
        "    Assets:Bank:Checking  ; uuid: uuid-aaaa-0003",
        "",
        plain("2026-01-11", ["; UUID: uuid-aaaa-0002"]),
      ].join("\n"),
    },
  ],
  [
    "an edit that moves every row: a transaction inserted in front",
    {
      before: [
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0002"]),
      ].join("\n"),
      after: [
        plain("2026-01-09", ["; UUID: uuid-aaaa-0009"]),
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0002"]),
      ].join("\n"),
    },
  ],
  [
    "every form in mixed order and casing on one transaction",
    {
      main: [
        plain("2026-01-10", [
          '; Uuid:: "uuid-aaaa-0001"',
          "; uuid: uuid-aaaa-0002",
          "; :UUID:",
          "; UUID:: uuid-aaaa-0003",
          '; uUiD:: "uuid-aaaa-0004"',
        ]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0004", '; uuid:: "uuid-aaaa-0001"']),
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      main: [
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", []),
        plain("2026-01-12", ["; UUID: uuid-aaaa-0001"]),
      ]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
  [
    "a header ending the file with no line ending",
    { main: [plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]), "2026-01-11 Item"].join("\n") },
  ],
];

describe("uuid over views and columns", () => {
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

  it("finds each journal's own holder of a uuid at identical offsets", async () => {
    const sources = {
      alpha: plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
      bravo: plain("2026-01-10", ["; UUID: uuid-aaaa-0002"]),
    };
    expect(sources.alpha.length).toBe(sources.bravo.length);
    const outcome = await expectSaved(setOf(sources));
    expect(JSON.stringify(outcome.journals)).toContain("uuid-aaaa-0002");
  });

  it("reaches every rule and a found uuid on generated journal sets", async () => {
    const exercised = new Map<string, number>();
    const count = (what: string): void => {
      exercised.set(what, (exercised.get(what) ?? 0) + 1);
    };
    await fc.assert(
      fc.property(journalSets, async ({ sources, focus }) => {
        const outcome = await outcomeOfSet(setOf(sources, focus));
        const texts = Object.values(sources);
        if (texts.length > 1 && texts.every((text) => text.length === texts[0]?.length)) {
          count("same-offsets");
        }
        if (JSON.stringify(outcome.journals).includes('"one"')) {
          count("found");
        }
        for (const code of new Set(outcome.diagnostics.map((found) => found.code))) {
          count(code);
        }
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only journals with no uuid.
    const atLeast = (what: string, share: number): void => {
      expect(exercised.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns * share);
    };
    atLeast("same-offsets", 1 / 10);
    atLeast("found", 1 / 4);
    for (const rule of [
      "repeated-uuid-tag",
      "duplicate-uuid",
      "shared-uuid",
      "unread-uuid-tag",
      "posting-uuid",
    ]) {
      atLeast(`uuid/${rule}`, 1 / 20);
    }
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, PostingView, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { journalReferencesPlugin } from "./journal-references.js";
import { journalReferencesKey } from "./journal-references-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { journalSets } from "../../test-support/journal-sets.js";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";
const saved = savedOutputs(
  join(import.meta.dirname, "../../test-support/saved"),
  "journal-references-views",
);

/*
 * The journal-references plugin over views and columns gives the outputs saved on main while it
 * was compared with its frozen tree-based reference: every diagnostic,
 * every journal's pairs, the answer of every journal's plugin service for every posting view of every
 * journal in the set, and the register and balance reports of the focus journal. A posting or
 * transaction a plugin service holds is saved by its journal, offsets and text, and a declaration by
 * its offsets, argument and journal tag, so a view of the wrong journal's tables at the same
 * offsets shows.
 */

const parameters = propertyParameters(process.env);

const base = [commoditiesPlugin, accountsPlugin, balancingPlugin, pricesPlugin, tagsPlugin];
const reports = [uuidPlugin, registerPlugin, balancePlugin];
const host = createHost({ plugins: [...base, journalReferencesPlugin, ...reports] });

type Spanned = { readonly start: number; readonly end: number };

/** A transaction or posting as the plugin service holds it. */
type Held = Spanned & { readonly account?: string };

type Side = { readonly journal: string; readonly transaction: Held; readonly posting: Held };

type Declaration = Spanned & {
  readonly argument: string;
  readonly comments: readonly { readonly metadata?: { key: string; value: string } | undefined }[];
};

type Reference = {
  readonly account: string;
  readonly journal: string;
  readonly declaration: Declaration;
};

/** The plugin service, read through what it answers. */
type Answers = {
  readonly referenceOf: (posting: PostingView) => Reference | undefined;
  readonly counterpartOf: (posting: PostingView) => Side | undefined;
  readonly pairs: readonly { readonly local: Side; readonly remote: Side }[];
};

function textOf(set: JournalSet, journal: string, { start, end }: Spanned): string {
  return set.journals.get(journal)?.source.slice(start, end) ?? `no journal "${journal}"`;
}

function plainSide(set: JournalSet, side: Side): unknown {
  return {
    journal: side.journal,
    transaction: [side.transaction.start, side.transaction.end],
    posting: [side.posting.start, side.posting.end, side.posting.account],
    text: textOf(set, side.journal, side.transaction),
  };
}

function plainReference(reference: Reference): unknown {
  const { declaration } = reference;
  return {
    account: reference.account,
    journal: reference.journal,
    declaration: [
      declaration.start,
      declaration.end,
      declaration.argument,
      declaration.comments.flatMap((comment) =>
        comment.metadata === undefined ? [] : [[comment.metadata.key, comment.metadata.value]],
      ),
    ],
  };
}

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

function postingsOf(result: RunResult, name: string): readonly PostingView[] {
  return result
    .useIn(name, journalTablesKey)
    .transactions.flatMap((transaction) => transaction.postings);
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(set: JournalSet, result: RunResult): Outcome {
  const names = [...set.journals.keys()];
  const journals = names.map((name) => {
    const service: Answers = result.useIn(name, journalReferencesKey);
    // Every journal's plugin service is asked about every posting of the set, its own and the others'.
    const answers = names.map((other) =>
      postingsOf(result, other).map((posting) => ({
        reference: attempt(() => {
          const found = service.referenceOf(posting);
          return found === undefined ? undefined : plainReference(found);
        }),
        counterpart: attempt(() => {
          const found = service.counterpartOf(posting);
          return found === undefined ? undefined : plainSide(set, found);
        }),
      })),
    );
    return {
      name,
      pairs: service.pairs.map((pair) => [plainSide(set, pair.local), plainSide(set, pair.remote)]),
      answers,
    };
  });
  return {
    diagnostics: result.diagnostics,
    journals,
    reports: [
      attempt(() => result.report("register", []).text),
      attempt(() => result.report("balance", []).text),
    ],
  };
}

async function outcomeOfSet(set: JournalSet): Promise<Outcome> {
  return outcomeOf(set, await host.run(set));
}

async function expectSaved(set: JournalSet): Promise<Outcome> {
  const actual = await outcomeOfSet(set);
  saved.expect(actual);
  return actual;
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}

const multiJournal = join(import.meta.dirname, "../../conformance/fixtures/multi-journal");
const householdFixture = readFileSync(join(multiJournal, "household.journal"), "utf8");
const personalFixture = readFileSync(join(multiJournal, "personal.journal"), "utf8");

// Two journals that name each other, written at the same offsets.
const mirrored = (own: string, other: string, sign: string): string =>
  [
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
    "",
  ].join("\n");

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "nested references and names with empty segments",
    {
      alpha: [
        "account Assets::Shared",
        "    ; journal: bravo",
        "account Assets::Shared:Sub",
        "account Assets:Link",
        "    ; journal: bravo",
        "account Assets:Link:Inner",
        "    ; journal: delta",
        "",
        "2026-01-10 Transfer",
        "    Assets::Shared:Sub  100.00 SGD",
        "    Assets:Link:Inner:Deep  20.00 SGD",
        "    Assets:Link:Other  30.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
      bravo: [
        "account Equity:Alpha",
        "    ; journal: alpha",
        "",
        "2026-01-10 Transfer",
        "    Equity:Alpha  -100.00 SGD",
        "    Equity:Alpha  -30.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
      delta: [
        "account Equity:Alpha:Inner",
        "    ; journal: alpha",
        "",
        "2026-01-10 Transfer",
        "    Equity:Alpha:Inner  -20.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    },
  ],
  [
    "reserved segments in directives and transactions, interleaved",
    {
      alpha: [
        "2026-01-10 First",
        "    Assets:@:One  1.00 SGD",
        "    Assets:Bank:Checking",
        "",
        "account Assets:@:Two",
        "account Assets:@:One",
        "",
        "2026-01-11 Second",
        "    Assets:@:Two  1.00 SGD",
        "    Assets:@:Three",
        "",
        "account @",
        "",
      ].join("\n"),
      bravo: "",
    },
  ],
  [
    "journals with no references",
    {
      alpha: [
        "2026-01-10 Plain",
        "    Assets:Bank:Checking  1.00 SGD",
        "    Income:Gifts",
        "",
      ].join("\n"),
      bravo: [
        "2026-01-10 Plain",
        "    Assets:Bank:Checking  1.00 SGD",
        "    Income:Gifts",
        "",
      ].join("\n"),
    },
  ],
  [
    "two journals that name each other at identical offsets",
    { alpha: mirrored("alpha", "bravo", " "), bravo: mirrored("bravo", "alpha", "-") },
  ],
  [
    "three journals, one journal naming the other two",
    {
      alpha: [
        "account Assets:Link:One",
        "    ; journal: bravo",
        "account Assets:Link:Two",
        "    ; journal: delta",
        "",
        "2026-01-10 Transfer",
        "    Assets:Link:One  100.00 SGD",
        "    Assets:Link:Two  50.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
      bravo: mirrored("bravo", "alpha", "-"),
      delta: mirrored("delta", "alpha", "-"),
    },
  ],
  [
    "shadowed, wrong-case, invalid, unknown and self tags",
    {
      alpha: [
        "account Assets:Link:One",
        "account Assets:Link:One",
        "    ; journal: bravo",
        "account Assets:Link:Two",
        "    ; journal: Bravo",
        "account Assets:Link:Three",
        "    ; journal: br:vo",
        "account Assets:Link:Four",
        "    ; journal: omega",
        "account Assets:Link:Five",
        "    ; journal: alpha",
        "account Assets:Link:Six",
        "    ; journal: bravo",
        "account Assets:Link:Six",
        "    ; journal: delta",
        "account Assets:Bank:@",
        "account",
        "",
        "2026-01-10 Transfer",
        "    Assets:Link:Six:Sub  100.00 SGD",
        "    Assets:Link:@:Reserved",
        "",
      ].join("\n"),
      bravo: mirrored("bravo", "alpha", "-"),
    },
  ],
  [
    "a linked pair, an ambiguous pair and a contested pair",
    {
      alpha: [
        "account Assets:Link:One",
        "    ; journal: bravo",
        "",
        "2026-01-10 Linked",
        "    Assets:Link:One  100.00 SGD",
        "        ; link: trip1",
        "    Assets:Bank:Checking",
        "",
        "2026-01-11 Twice",
        "    Assets:Link:One  50.00 SGD",
        "    Assets:Bank:Checking",
        "",
        "2026-01-11 Twice",
        "    Assets:Link:One  50.0 SGD",
        "    Assets:Bank:Checking",
        "",
        "2026-01-12 Elided with two commodities",
        "    Assets:Link:One",
        "    Assets:Bank:Checking  -5.00 SGD",
        "    Assets:Bank:Cash  -5.00 USD",
        "",
      ].join("\n"),
      bravo: [
        "account Equity:Alpha",
        "    ; journal: alpha",
        "",
        "2026-02-01 Linked, on another date",
        "    Equity:Alpha  -100.00 SGD",
        "        ; link: trip1",
        "    Assets:Bank:Checking",
        "",
        "2026-01-11 Once",
        "    Equity:Alpha  -50.00 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    },
  ],
];

describe("journal-references over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s alone", async (path) => {
    await expectSaved(setOf({ main: readFixture(path) }));
  });

  it.each(fixtures)("gives its saved results for %s beside a household", async (path) => {
    await expectSaved(setOf({ personal: readFixture(path), household: householdFixture }));
  });

  it("gives its saved results for the multi-journal fixtures as a set, either focus", async () => {
    const sources = { personal: personalFixture, household: householdFixture };
    const outcome = await expectSaved(setOf(sources, "personal"));
    await expectSaved(setOf(sources, "household"));
    expect(JSON.stringify(outcome.journals)).toContain("Equity:Contributions:Personal");
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(setOf({ main: source }));
  });

  it.each(handCases)("gives its saved results for %s", async (_, sources) => {
    for (const focus of Object.keys(sources)) {
      await expectSaved(setOf(sources, focus));
    }
  });

  it("finds the pairs of two journals at identical offsets in their own journals", async () => {
    const sources = {
      alpha: mirrored("alpha", "bravo", " "),
      bravo: mirrored("bravo", "alpha", "-"),
    };
    expect(sources.alpha.length).toBe(sources.bravo.length);
    const outcome = await expectSaved(setOf(sources));
    const [alpha] = outcome.journals as readonly { readonly pairs: readonly unknown[] }[];
    expect(alpha?.pairs).toHaveLength(2);
  });

  it("reaches every rule and pairing on generated journal sets", async () => {
    const exercised = new Map<string, number>();
    const count = (what: string): void => {
      exercised.set(what, (exercised.get(what) ?? 0) + 1);
    };
    await fc.assert(
      fc.property(journalSets, async ({ sources, focus }) => {
        const outcome = await outcomeOfSet(setOf(sources, focus));
        const texts = Object.values(sources);
        if (texts.every((text) => text.length === texts[0]?.length) && texts[0] !== "") {
          count("same-offsets");
        }
        const journals = outcome.journals as readonly { readonly pairs: readonly unknown[] }[];
        if (journals.some((journal) => journal.pairs.length > 0)) {
          count("paired");
        }
        for (const code of new Set(outcome.diagnostics.map((found) => found.code))) {
          count(code);
        }
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only journals it refuses.
    const atLeast = (what: string, share: number): void => {
      expect(exercised.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns * share);
    };
    atLeast("same-offsets", 1 / 10);
    atLeast("paired", 1 / 10);
    for (const rule of [
      "unpaired-journal-posting",
      "ambiguous-journal-posting",
      "unpairable-journal-posting",
      "shadowed-journal-tag",
      "journal-name-case",
      "invalid-journal-name",
      "unknown-journal",
      "self-reference",
      "reserved-account-segment",
    ]) {
      atLeast(`journal-references/${rule}`, 1 / 20);
    }
  });
});

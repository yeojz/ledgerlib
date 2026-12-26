import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSpanIssue, JournalTables } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "./journal-references.js";
import { journalReferencesKey } from "./journal-references-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
});

type Sources = Readonly<Record<string, string>>;

async function runSet(sources: Sources, focus = "household") {
  return host.run(
    journalSetOf(
      new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
      focus,
    ),
  );
}

/** Each journal's diagnostic codes, without the plugin's prefix, as `journal: code`. */
function codes(diagnostics: readonly JournalSpanIssue[]): readonly string[] {
  return diagnostics.map(
    (found) => `${found.journal}: ${found.code.replace("journal-references/", "")}`,
  );
}

function messagesOf(diagnostics: readonly JournalSpanIssue[], code: string): readonly string[] {
  return diagnostics
    .filter((found) => found.code === `journal-references/${code}`)
    .map((found) => found.message);
}

function lineOfText(text: string, needle: string): number {
  return text.slice(0, text.indexOf(needle)).split("\n").length;
}

/** The line of a diagnostic of a journal whose source is `text`. */
function lineOfDiagnostic(
  text: string,
  diagnostic: JournalSpanIssue | undefined,
): number | undefined {
  return diagnostic === undefined
    ? undefined
    : text.slice(0, diagnostic.span.start).split("\n").length;
}

const aggregating = "account Assets:Members:Funds";

/** The household's journal, whose funds account aggregates each member's funds account. */
function household({
  journals = ["member-a", "member-b"],
  aggregates = "Equity:Household:Funds",
  entries = [held("2024-01-31", "300.00")],
  declarations = [],
}: {
  readonly journals?: readonly string[];
  /** null for a declaration with no aggregates line. */
  readonly aggregates?: string | null;
  readonly entries?: readonly string[];
  readonly declarations?: readonly string[];
} = {}): string {
  return [
    "account Assets:Bank:Checking",
    aggregating,
    ...journals.map((journal) => `    ; journal: ${journal}`),
    ...(aggregates === null ? [] : [`    ; aggregates: ${aggregates}`]),
    ...declarations,
    "",
    ...entries,
  ].join("\n");
}

function held(date: string, amount: string, commodity = "USD", account = "Assets:Members:Funds") {
  return [
    `${date} Members' funds held`,
    `    ${account}    ${amount} ${commodity}`,
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

/** A member's journal, which declares nothing about the household. */
function member(entries: readonly string[]): string {
  return ["account Assets:Bank:Checking", "account Equity:Household:Funds", "", ...entries].join(
    "\n",
  );
}

function share(
  date: string,
  amount: string,
  commodity = "USD",
  account = "Equity:Household:Funds",
) {
  return [
    `${date} Share of the household's funds`,
    `    ${account}    ${amount} ${commodity}`,
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

const balanced = {
  household: household(),
  "member-a": member([share("2024-01-10", "-100.00")]),
  "member-b": member([share("2024-01-20", "-200.00")]),
};

/** A household with two aggregates of member-a, one over an account below the other's. */
const twoAggregates = (food: string): string =>
  [
    "account Assets:Bank:Checking",
    "account Assets:Members:Funds",
    "    ; journal: member-a",
    "    ; aggregates: Equity:Household:Funds",
    "account Assets:Members:Food",
    "    ; journal: member-a",
    "    ; aggregates: Equity:Household:Funds:Food",
    "",
    held("2024-01-31", "260.00"),
    held("2024-01-31", food, "USD", "Assets:Members:Food"),
  ].join("\n");

/** A journal with ledger's `--decimal-comma` line above it. */
const declared = (source: string): string => `--decimal-comma\n${source}`;

describe("an account that aggregates several journals", () => {
  it("is quiet when it and every named journal's aggregated account add up to zero", async () => {
    expect(codes((await runSet(balanced)).diagnostics)).toEqual([]);
  });

  it("warns once on the declaration when they do not, with the difference and each journal's part", async () => {
    const sources = {
      ...balanced,
      "member-b": member([share("2024-01-20", "-150.00")]),
    };
    const result = await runSet(sources);
    expect(codes(result.diagnostics)).toEqual(["household: aggregate-unbalanced"]);
    const [warning] = result.diagnostics;
    expect(lineOfDiagnostic(sources.household, warning)).toBe(
      lineOfText(sources.household, aggregating),
    );
    expect(warning?.message).toBe(
      'The USD balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by 50.00 USD. This account holds 300.00 USD, journal "member-a" -100.00 USD and journal "member-b" -150.00 USD. Find the entry recorded on one side only, or correct its amount.',
    );
  });

  it("prints a bare part of each journal in a decimal comma journal's mark", async () => {
    const result = await runSet({
      household: declared(household({ entries: [held("2024-01-31", "300,50", "")] })),
      "member-a": declared(member([share("2024-01-10", "-100,25", "")])),
      "member-b": declared(member([share("2024-01-20", "-150", "")])),
    });
    const [message] = messagesOf(result.diagnostics, "aggregate-unbalanced");
    expect(message).toContain(
      'off by 50,25. This account holds 300,5; journal "member-a" -100,25 and journal "member-b" -150.',
    );
  });

  it("separates each journal's part with a semicolon in a decimal comma journal, as its amounts hold commas", async () => {
    const result = await runSet({
      household: declared(household({ entries: [held("2024-01-31", "300,00")] })),
      "member-a": declared(member([share("2024-01-10", "-100,00")])),
      "member-b": declared(member([share("2024-01-20", "-150,00")])),
    });
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")).toEqual([
      'The USD balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by 50,00 USD. This account holds 300,00 USD; journal "member-a" -100,00 USD and journal "member-b" -150,00 USD. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });

  it("checks each commodity on its own, and warns only for the one that does not add up", async () => {
    const result = await runSet({
      household: household({
        entries: [held("2024-01-31", "300.00"), held("2024-01-31", "40.00", "EUR")],
      }),
      "member-a": member([share("2024-01-10", "-100.00"), share("2024-01-10", "-40.00", "EUR")]),
      "member-b": member([share("2024-01-20", "-250.00")]),
    });
    expect(codes(result.diagnostics)).toEqual(["household: aggregate-unbalanced"]);
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")[0]).toContain("The USD balances");
  });

  it("gives a journal with nothing in a commodity a part of zero", async () => {
    const result = await runSet({
      household: household({ entries: [held("2024-01-31", "40.00", "EUR")] }),
      "member-a": member([share("2024-01-10", "-30.00", "EUR")]),
      "member-b": member([share("2024-01-20", "-5.00")]),
    });
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")).toEqual([
      'The EUR balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by 10.00 EUR. This account holds 40.00 EUR, journal "member-a" -30.00 EUR and journal "member-b" 0.00 EUR. Find the entry recorded on one side only, or correct its amount.',
      'The USD balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by -5.00 USD. This account holds 0.00 USD, journal "member-a" 0.00 USD and journal "member-b" -5.00 USD. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });

  it("shows a difference smaller than the commodity's places in full, not rounded away", async () => {
    const result = await runSet({
      ...balanced,
      "member-b": member([share("2024-01-20", "-199.995")]),
    });
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")[0]).toContain(
      "they are off by 0.005 USD. This account holds 300.000 USD",
    );
  });

  it("counts the sub-accounts of the aggregating account and of each aggregated account", async () => {
    const result = await runSet({
      household: household({
        entries: [
          held("2024-01-31", "250.00"),
          held("2024-01-31", "50.00", "USD", "Assets:Members:Funds:Cash"),
        ],
      }),
      "member-a": member([share("2024-01-10", "-100.00", "USD", "Equity:Household:Funds:Food")]),
      "member-b": member([share("2024-01-20", "-200.00")]),
    });
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("does not count a sub-account under a nearer declaration with a journal tag", async () => {
    const result = await runSet({
      ...balanced,
      household: household({
        declarations: ["account Assets:Members:Funds:Lent", "    ; journal: member-a"],
        entries: [
          held("2024-01-31", "300.00"),
          held("2024-01-31", "70.00", "USD", "Assets:Members:Funds:Lent"),
        ],
      }),
    });
    expect(codes(result.diagnostics)).not.toContain("household: aggregate-unbalanced");
  });

  it("does not count an account that only starts with the aggregated account's name", async () => {
    const result = await runSet({
      ...balanced,
      "member-b": member([
        share("2024-01-20", "-200.00"),
        share("2024-01-20", "-9.00", "USD", "Equity:Household:FundsOld"),
      ]),
    });
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("fills an elided amount before it counts it", async () => {
    const result = await runSet({
      ...balanced,
      household: household({
        entries: [
          [
            "2024-01-31 Members' funds held",
            "    Assets:Bank:Checking    -300.00 USD",
            "    Assets:Members:Funds",
            "",
          ].join("\n"),
        ],
      }),
    });
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("does not pair its postings, nor report them unpaired, and gives them no reference", async () => {
    const result = await runSet(balanced);
    const references = result.use(journalReferencesKey);
    expect(references.pairs).toEqual([]);
    const tables = result.use(journalTablesKey);
    const posting = (tables as JournalTables).transactions
      .flatMap((transaction) => transaction.postings)
      .find((each) => each.account === "Assets:Members:Funds");
    expect(posting).toBeDefined();
    expect(references.referenceOf(posting as NonNullable<typeof posting>)).toBeUndefined();
  });

  it("gives a sub-account of the aggregate no reference from a declaration above it", async () => {
    const result = await runSet({
      ...balanced,
      household: [
        "account Assets:Members",
        "    ; journal: member-a",
        household({
          entries: [held("2024-01-31", "300.00", "USD", "Assets:Members:Funds:Cash")],
        }),
      ].join("\n"),
    });
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("reports the same warnings whichever journal is the focus", async () => {
    const sources = {
      ...balanced,
      "member-a": member([share("2024-01-10", "-90.00")]),
    };
    const fromHousehold = codes((await runSet(sources, "household")).diagnostics);
    expect(fromHousehold).toEqual(["household: aggregate-unbalanced"]);
    expect(codes((await runSet(sources, "member-a")).diagnostics)).toEqual(fromHousehold);
  });

  it("keeps two aggregates of one journal apart, one over an account below the other's", async () => {
    // A posting to the member's Funds:Food counts only for the nearer aggregate, over Funds:Food,
    // as a posting of the household counts only for the nearer of two aggregates above it.
    const memberA = member([
      share("2024-01-10", "-260.00"),
      share("2024-01-10", "-40.00", "USD", "Equity:Household:Funds:Food"),
    ]);
    expect(
      codes((await runSet({ household: twoAggregates("40.00"), "member-a": memberA })).diagnostics),
    ).toEqual([]);
    const off = await runSet({ household: twoAggregates("45.00"), "member-a": memberA });
    expect(messagesOf(off.diagnostics, "aggregate-unbalanced")).toEqual([
      'The USD balances of this account and of "Equity:Household:Funds:Food" in the journals it aggregates do not add up to zero; they are off by 5.00 USD. This account holds 45.00 USD and journal "member-a" -40.00 USD. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });

  it("counts each side's posting for the nearest aggregate only, when the aggregates nest as the member's accounts do", async () => {
    const nested = [
      "account Assets:Bank:Checking",
      "account Equity:Members",
      "    ; journal: member-a",
      "    ; aggregates: Assets:Shared",
      "account Equity:Members:Rent",
      "    ; journal: member-a",
      "    ; aggregates: Assets:Shared:Rent",
      "",
      held("2024-01-31", "-100.00", "USD", "Equity:Members:Food"),
      held("2024-01-31", "-60.00", "USD", "Equity:Members:Rent:Deep"),
    ].join("\n");
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared",
      "",
      share("2024-01-10", "100.00", "USD", "Assets:Shared:Food"),
      share("2024-01-10", "60.00", "USD", "Assets:Shared:Rent:X"),
    ].join("\n");
    expect(codes((await runSet({ household: nested, "member-a": memberA })).diagnostics)).toEqual(
      [],
    );
  });

  it("keeps a member's posting with an inner aggregate that also names a journal not loaded", async () => {
    // The inner aggregate checks no total, since member-z is not loaded, but it still holds
    // member-a's rent, as it holds the household's, so the outer aggregate adds up.
    const nested = [
      "account Assets:Bank:Checking",
      "account Equity:Members",
      "    ; journal: member-a",
      "    ; aggregates: Assets:Shared",
      "account Equity:Members:Rent",
      "    ; journal: member-a",
      "    ; journal: member-z",
      "    ; aggregates: Assets:Shared:Rent",
      "",
      held("2024-01-31", "-100.00", "USD", "Equity:Members:Food"),
      held("2024-01-31", "-60.00", "USD", "Equity:Members:Rent:Deep"),
    ].join("\n");
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared",
      "",
      share("2024-01-10", "100.00", "USD", "Assets:Shared:Food"),
      share("2024-01-10", "60.00", "USD", "Assets:Shared:Rent:X"),
    ].join("\n");
    const result = await runSet({ household: nested, "member-a": memberA });
    expect(codes(result.diagnostics)).toEqual(["household: unknown-journal"]);
  });

  it("checks an aggregate whose journals are loaded beside one that names a journal not loaded", async () => {
    const source = [
      "account Assets:Bank:Checking",
      "account Assets:Members:Funds",
      "    ; journal: member-a",
      "    ; aggregates: Equity:Household:Funds",
      "account Assets:Members:Other",
      "    ; journal: member-z",
      "    ; aggregates: Equity:Household:Funds",
      "",
      held("2024-01-31", "100.00"),
      held("2024-01-31", "999.00", "USD", "Assets:Members:Other"),
    ].join("\n");
    const result = await runSet({
      household: source,
      "member-a": member([share("2024-01-10", "-100.00")]),
    });
    expect(codes(result.diagnostics)).toEqual(["household: unknown-journal"]);
    const off = await runSet({
      household: source,
      "member-a": member([share("2024-01-10", "-90.00")]),
    });
    expect(codes(off.diagnostics)).toEqual([
      "household: aggregate-unbalanced",
      "household: unknown-journal",
    ]);
  });

  it("counts a journal named on two of its lines once", async () => {
    const result = await runSet({
      household: household({ journals: ["member-a", "member-b", "member-a"] }),
      "member-a": member([share("2024-01-10", "-100.00")]),
      "member-b": member([share("2024-01-20", "-200.00")]),
    });
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("aggregates a single journal", async () => {
    const result = await runSet({
      household: household({ journals: ["member-a"] }),
      "member-a": member([share("2024-01-10", "-300.00")]),
    });
    expect(codes(result.diagnostics)).toEqual([]);
    const off = await runSet({
      household: household({ journals: ["member-a"] }),
      "member-a": member([share("2024-01-10", "-299.00")]),
    });
    expect(messagesOf(off.diagnostics, "aggregate-unbalanced")).toEqual([
      'The USD balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by 1.00 USD. This account holds 300.00 USD and journal "member-a" -299.00 USD. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });

  it("warns for each commodity in the order of their names, not the order they appear in", async () => {
    const result = await runSet({
      household: household({
        entries: [held("2024-01-31", "300.00", "USD"), held("2024-01-31", "40.00", "EUR")],
      }),
      "member-a": member([
        share("2024-01-10", "-100.00", "USD"),
        share("2024-01-10", "-30.00", "EUR"),
      ]),
      "member-b": member([share("2024-01-20", "-150.00", "USD")]),
    });
    expect(
      messagesOf(result.diagnostics, "aggregate-unbalanced").map((message) =>
        message.slice(0, "The EUR balances".length),
      ),
    ).toEqual(["The EUR balances", "The USD balances"]);
  });

  it("shows each part in the aggregating journal's style for the commodity, before a member's", async () => {
    const result = await runSet({
      household: [
        "commodity USD",
        "    format 1,000.00 USD",
        household({ entries: [held("2024-01-31", "3000.00")] }),
      ].join("\n"),
      "member-a": [
        "commodity USD",
        "    format USD1000.00",
        member([share("2024-01-10", "-1000.00")]),
      ].join("\n"),
      "member-b": member([share("2024-01-20", "-1500.00")]),
    });
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")[0]).toContain(
      'they are off by 500.00 USD. This account holds 3,000.00 USD, journal "member-a" -1,000.00 USD and journal "member-b" -1,500.00 USD.',
    );
  });

  it("counts every commodity an elided amount fills", async () => {
    const result = await runSet({
      ...balanced,
      household: household({
        entries: [
          [
            "2024-01-31 Members' funds held",
            "    Assets:Bank:Checking    -300.00 USD",
            "    Assets:Bank:Checking    -20.00 EUR",
            "    Assets:Members:Funds",
            "",
          ].join("\n"),
        ],
      }),
    });
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")).toEqual([
      'The EUR balances of this account and of "Equity:Household:Funds" in the journals it aggregates do not add up to zero; they are off by 20.00 EUR. This account holds 20.00 EUR, journal "member-a" 0.00 EUR and journal "member-b" 0.00 EUR. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });
});

describe("an aggregate a named journal cannot answer for", () => {
  const unbalanced = household({ entries: [held("2024-01-31", "999.00")] });

  it("reports the journal as unknown and checks no total when it is not loaded", async () => {
    const result = await runSet({
      household: unbalanced,
      "member-a": member([share("2024-01-10", "-100.00")]),
    });
    expect(codes(result.diagnostics)).toEqual(["household: unknown-journal"]);
    expect(result.diagnostics[0]?.message).toContain('"member-b"');
  });

  it("checks each journal line's name, and checks no total when one names its own journal", async () => {
    const result = await runSet({
      household: household({
        journals: ["member-a", "household"],
        entries: [held("2024-01-31", "999.00")],
      }),
      "member-a": member([share("2024-01-10", "-100.00")]),
    });
    expect(codes(result.diagnostics)).toEqual(["household: self-reference"]);
  });

  it("reports a loaded journal with nothing under the aggregated account, and the total", async () => {
    const result = await runSet({
      ...balanced,
      "member-b": "account Assets:Bank:Checking\n",
    });
    expect(codes(result.diagnostics)).toEqual([
      "household: missing-remote-account",
      "household: aggregate-unbalanced",
    ]);
    expect(messagesOf(result.diagnostics, "missing-remote-account")[0]).toBe(
      'Journal "member-b" has no account "Equity:Household:Funds" or below it. Check the aggregates tag for a typo, or declare the account there.',
    );
  });
});

describe("aggregates and journal tag checks", () => {
  it("reports an aggregates tag on a declaration without a journal tag", async () => {
    const source = household({ journals: [] });
    const result = await runSet({ household: source });
    expect(codes(result.diagnostics)).toEqual(["household: remote-without-journal"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The aggregates tag here does nothing, because this account has no journal tag. Add a "; journal: <name>" line for each journal it aggregates, or remove the aggregates tag.',
    );
    expect(lineOfDiagnostic(source, result.diagnostics[0])).toBe(lineOfText(source, aggregating));
  });

  it("reports an aggregates tag on a repeated declaration, which the first one shadows", async () => {
    const source = [
      aggregating,
      "",
      aggregating,
      "    ; journal: member-a",
      "    ; aggregates: Equity:Household:Funds",
      "",
    ].join("\n");
    const result = await runSet({ household: source, "member-a": member([]) });
    expect(codes(result.diagnostics)).toEqual(["household: shadowed-journal-tag"]);
    expect(result.diagnostics[0]?.message).toBe(
      "The journal and aggregates tags here have no effect because the account was already declared on line 1. Move them to that declaration.",
    );
  });

  it("reports a second journal line on a declaration that is not an aggregate", async () => {
    const source = household({ aggregates: null, entries: [] });
    const result = await runSet({
      household: source,
      "member-a": member([]),
      "member-b": member([]),
    });
    expect(codes(result.diagnostics)).toEqual(["household: repeated-journal-tag"]);
    expect(result.diagnostics[0]?.message).toBe(
      'This account has 2 journal tags, and only the first, "member-a", counts. Remove the others, or add an "; aggregates: <account>" line naming the account each of these journals keeps.',
    );
    expect(lineOfDiagnostic(source, result.diagnostics[0])).toBe(lineOfText(source, aggregating));
  });

  it("does not report the journal lines of an aggregate as repeated", async () => {
    expect(codes((await runSet(balanced)).diagnostics)).not.toContain(
      "household: repeated-journal-tag",
    );
  });
});

describe("a remote line on an aggregate", () => {
  it("is reported on the declaration, and the total is still checked", async () => {
    const source = household({ declarations: ["    ; remote: Equity:Household:Funds"] });
    const result = await runSet({ ...balanced, household: source });
    expect(codes(result.diagnostics)).toEqual(["household: remote-on-aggregate"]);
    expect(result.diagnostics[0]?.message).toBe(
      "The remote tag here has no effect, because this account aggregates the journals its journal tags name, and an aggregate's postings are not paired. Remove the remote tag.",
    );
    expect(lineOfDiagnostic(source, result.diagnostics[0])).toBe(lineOfText(source, aggregating));
    const off = await runSet({
      ...balanced,
      household: source,
      "member-b": member([share("2024-01-20", "-150.00")]),
    });
    expect(codes(off.diagnostics)).toEqual([
      "household: remote-on-aggregate",
      "household: aggregate-unbalanced",
    ]);
  });
});

describe("a member that also points back at the household", () => {
  const pointingBack = [
    "account Assets:Bank:Checking",
    "account Equity:Household:Funds",
    "    ; journal: household",
    "",
    share("2024-01-10", "-100.00"),
  ].join("\n");

  it("has its postings reported unpaired, since the aggregate's are not journal postings, and the total still holds", async () => {
    const result = await runSet({ ...balanced, "member-a": pointingBack });
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
  });

  it("does not pair with the aggregate's postings through a remote account either", async () => {
    const withRemote = pointingBack.replace(
      "    ; journal: household\n",
      "    ; journal: household\n    ; remote: Assets:Members:Funds\n",
    );
    const sources = {
      household: household({ journals: ["member-a"], entries: [held("2024-01-10", "100.00")] }),
      "member-a": withRemote,
    };
    // An aggregate's postings are not paired, so they are no remote account's candidates either:
    // the member's posting is unpaired, as with no remote account, and the total still holds.
    for (const focus of ["household", "member-a"]) {
      const result = await runSet(sources, focus);
      expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
      expect(result.use(journalReferencesKey).pairs).toEqual([]);
    }
  });
});

/** A household with `count` aggregates over accounts of member-a, and `postings` in each journal spread over them. */
function manyAggregates(count: number, postings: number, shared: boolean): Sources {
  const declarations = ["account Assets:Bank:Checking"];
  const memberDeclarations = ["account Assets:Bank:Checking", "account Equity:Household:Funds"];
  for (let at = 0; at < count; at += 1) {
    declarations.push(
      `account Assets:Members:Funds:A${String(at)}`,
      "    ; journal: member-a",
      `    ; aggregates: Equity:Household:Funds${shared ? "" : `:F${String(at)}`}`,
    );
  }
  const householdEntries = Array.from({ length: postings }, (_, at) =>
    held("2024-01-31", "1.00", "USD", `Assets:Members:Funds:A${String(at % count)}`),
  );
  const memberEntries = Array.from({ length: postings }, (_, at) =>
    share(
      "2024-01-10",
      "-1.00",
      "USD",
      `Equity:Household:Funds${shared ? "" : `:F${String(at % count)}`}`,
    ),
  );
  return {
    household: [...declarations, "", ...householdEntries].join("\n"),
    "member-a": [...memberDeclarations, "", ...memberEntries].join("\n"),
  };
}

describe("aggregates at scale", () => {
  it("checks the total of eighty member journals of fifty entries each", async () => {
    const names = Array.from({ length: 80 }, (_, at) => `member-${String(at)}`);
    const sources: Record<string, string> = {
      household: household({ journals: names, entries: [held("2024-01-31", "4000.00")] }),
    };
    for (const name of names) {
      sources[name] = member(Array.from({ length: 50 }, () => share("2024-01-10", "-1.00")));
    }
    expect(codes((await runSet(sources)).diagnostics)).toEqual([]);
    const off = { ...sources, "member-79": member([share("2024-01-10", "-1.00")]) };
    expect(codes((await runSet(off)).diagnostics)).toEqual(["household: aggregate-unbalanced"]);
  });

  it("checks a thousand aggregates over a thousand postings in each journal", async () => {
    expect(codes((await runSet(manyAggregates(1000, 1000, false))).diagnostics)).toEqual([]);
  });

  it("checks a hundred aggregates of one shared account over sixty-four thousand postings", async () => {
    // Each aggregate counts the whole shared account, so each is off by all but its own share.
    const result = await runSet(manyAggregates(100, 64000, true));
    expect(codes(result.diagnostics)).toHaveLength(100);
    expect(messagesOf(result.diagnostics, "aggregate-unbalanced")[0]).toContain(
      'This account holds 640.00 USD and journal "member-a" -64000.00 USD.',
    );
  });

  it("checks the total of thirty-two thousand postings under one aggregated account", async () => {
    const count = 32000;
    const sources = {
      household: household({
        journals: ["member-a"],
        entries: Array.from({ length: count }, () => held("2024-01-31", "1.00")),
      }),
      "member-a": member(Array.from({ length: count }, () => share("2024-01-10", "-1.00"))),
    };
    expect(codes((await runSet(sources)).diagnostics)).toEqual([]);
  });
});

describe("the aggregate conformance fixtures", () => {
  const directory = join(import.meta.dirname, "../../conformance/fixtures/aggregates");
  const sources = {
    household: readFileSync(join(directory, "household.journal"), "utf8"),
    "member-a": readFileSync(join(directory, "member-a.journal"), "utf8"),
    "member-b": readFileSync(join(directory, "member-b.journal"), "utf8"),
  };

  it("add up to zero, and nothing is reported", async () => {
    expect(codes((await runSet(sources)).diagnostics)).toEqual([]);
  });

  it("warn on the household's declaration when one member's entry is dropped", async () => {
    const dropped = sources["member-b"].replace(
      /\n\d{4}-\d{2}-\d{2} [^\n]*\n(?: {4}[^\n]*\n)+$/u,
      "\n",
    );
    expect(dropped).not.toBe(sources["member-b"]);
    const result = await runSet({ ...sources, "member-b": dropped });
    expect(codes(result.diagnostics)).toEqual(["household: aggregate-unbalanced"]);
  });
});

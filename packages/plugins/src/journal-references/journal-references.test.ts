import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import type {
  DirectiveView,
  JournalSpanIssue,
  JournalTables,
  PostingView,
  TransactionView,
} from "@ledgerlib/core";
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

function journalSet(sources: Sources, focus: string) {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}

function runSet(sources: Sources, focus = "personal") {
  return host.run(journalSet(sources, focus));
}

function codes(diagnostics: readonly JournalSpanIssue[], journal?: string): readonly string[] {
  return diagnostics
    .filter((found) => journal === undefined || found.journal === journal)
    .map((found) => found.code.replace("journal-references/", ""));
}

function transactionsOf(tables: JournalTables): readonly TransactionView[] {
  return tables.transactions;
}

type Spanned = { readonly start: number; readonly end: number };

// A plugin service holds views, which are new objects on every read, so they compare by span.
function spanOf(held: Spanned | undefined): readonly number[] | undefined {
  return held === undefined ? undefined : [held.start, held.end];
}

// Two views are the same row when they share their tables and row.
function expectSameRow(
  actual: { readonly tables: object; readonly row: number } | undefined,
  expected: { readonly tables: object; readonly row: number } | undefined,
): void {
  expect(actual?.tables).toBe(expected?.tables);
  expect(actual?.row).toBe(expected?.row);
}

function postingOf(tables: JournalTables, payee: string, account: string): PostingView {
  const found = transactionsOf(tables)
    .find((transaction) => transaction.payee === payee)
    ?.postings.find((posting) => posting.account === account);
  if (found === undefined) {
    throw new Error(`No posting to ${account} in ${payee}`);
  }
  return found;
}

const personalHeader = [
  "account Assets:Bank:Checking",
  "account Assets:Shared:Household",
  "    ; journal: household",
  "",
].join("\n");

const householdHeader = [
  "account Assets:Bank:Checking",
  "account Equity:Contributions:Personal",
  "    ; journal: personal",
  "",
].join("\n");

function personalContribution(date: string, amount: string, notes = ""): string {
  const amountText = `  ${amount} SGD`;
  return [
    `${date} Contribution`,
    `    Assets:Shared:Household${amountText}`,
    notes === "" ? "" : `        ; ${notes}`,
    "    Assets:Bank:Checking",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function householdContribution(date: string, amount: string, notes = ""): string {
  const amountText = `  ${amount} SGD`;
  return [
    `${date} Contribution`,
    "    Assets:Bank:Checking",
    `    Equity:Contributions:Personal${amountText}`,
    notes === "" ? "" : `        ; ${notes}`,
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function personalSource(...transactions: readonly string[]): string {
  return [personalHeader, ...transactions].join("\n");
}

function householdSource(...transactions: readonly string[]): string {
  return [householdHeader, ...transactions].join("\n");
}

describe("journal references", () => {
  const nested = [
    "account Assets:Shared:Household",
    "    ; journal: household",
    "account Assets:Shared:Household:Savings",
    "account Assets:Shared:Household:Gifts",
    "    ; journal: other",
    "account Assets:Shared:Household:Gifts:Birthday",
    "",
    "2026-05-10 Savings",
    "    Assets:Shared:Household:Savings  250.00 SGD",
    "    Assets:Bank:Checking",
    "",
    "2026-05-11 Gift",
    "    Assets:Shared:Household:Gifts:Birthday  50.00 SGD",
    "    Assets:Bank:Checking",
    "",
    "2026-05-12 Plain",
    "    Assets:Shared:Household  10.00 SGD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  async function nestedService() {
    const sources = { personal: nested, household: "" };
    const set = journalSet(sources, "personal");
    const result = await host.run(set);
    const tables = set.journals.get("personal") as JournalTables;
    return { service: result.use(journalReferencesKey), tables };
  }

  it("is the declaring account for a posting to that account", async () => {
    const { service, tables } = await nestedService();
    const reference = service.referenceOf(postingOf(tables, "Plain", "Assets:Shared:Household"));
    expect(reference).toMatchObject({ account: "Assets:Shared:Household", journal: "household" });
  });

  it("is inherited by a sub-account without a tag", async () => {
    const { service, tables } = await nestedService();
    const reference = service.referenceOf(
      postingOf(tables, "Savings", "Assets:Shared:Household:Savings"),
    );
    expect(reference).toMatchObject({ account: "Assets:Shared:Household", journal: "household" });
  });

  it("goes to the nearest declaration that carries a tag", async () => {
    const { service, tables } = await nestedService();
    const reference = service.referenceOf(
      postingOf(tables, "Gift", "Assets:Shared:Household:Gifts:Birthday"),
    );
    expect(reference).toMatchObject({ account: "Assets:Shared:Household:Gifts", journal: "other" });
  });

  it("is not cancelled by a nearer declaration without a tag", async () => {
    const { service, tables } = await nestedService();
    expect(
      service.referenceOf(postingOf(tables, "Savings", "Assets:Shared:Household:Savings"))?.journal,
    ).toBe("household");
  });

  it("is absent for an ordinary posting", async () => {
    const { service, tables } = await nestedService();
    expect(service.referenceOf(postingOf(tables, "Plain", "Assets:Bank:Checking"))).toBeUndefined();
  });

  it("carries the declaration directive", async () => {
    const { service, tables } = await nestedService();
    const reference = service.referenceOf(postingOf(tables, "Plain", "Assets:Shared:Household"));
    expect(reference?.declaration.argument).toBe("Assets:Shared:Household");
  });

  it("does not know the postings of another journal", async () => {
    const set = journalSet(
      {
        personal: personalSource(personalContribution("2026-01-10", "500.00")),
        household: householdSource(householdContribution("2026-01-10", "-500.00")),
      },
      "personal",
    );
    const result = await host.run(set);
    const household = set.journals.get("household") as JournalTables;
    const remote = postingOf(household, "Contribution", "Equity:Contributions:Personal");
    expect(result.use(journalReferencesKey).referenceOf(remote)).toBeUndefined();
    expect(result.useIn("household", journalReferencesKey).referenceOf(remote)).toMatchObject({
      journal: "personal",
    });
  });
});

function tagged(value: string): string {
  return `account Assets:Shared:Household\n    ; journal: ${value}\n`;
}

describe("journal tag checks", () => {
  const household = "account Assets:Bank:Checking\n";

  it("accepts the name of a journal in the set", async () => {
    const result = await runSet({ personal: tagged("household"), household });
    expect(result.diagnostics).toEqual([]);
  });

  it("reports a name that cannot be a journal name, on the declaration", async () => {
    const source = tagged("house:hold");
    const result = await runSet({ personal: source, household });
    const declaration = parse(source).tables.entries[0] as DirectiveView;
    expect(result.diagnostics).toMatchObject([
      {
        code: "journal-references/invalid-journal-name",
        severity: "warning",
        span: { start: declaration.start, end: declaration.end },
      },
    ]);
  });

  it("reports a name that differs only in case, and says which journal it probably means", async () => {
    const result = await runSet({ personal: tagged("Household"), household });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: "journal-references/journal-name-case",
      severity: "warning",
    });
    expect(result.diagnostics[0]?.message).toContain("Did you mean household?");
  });

  it("reports a name that matches no journal in the set", async () => {
    const result = await runSet({ personal: tagged("nowhere"), household });
    expect(result.diagnostics).toMatchObject([
      { code: "journal-references/unknown-journal", severity: "warning" },
    ]);
  });

  it("reports a tag that names the journal itself", async () => {
    const result = await runSet({ personal: tagged("personal"), household });
    expect(result.diagnostics).toMatchObject([
      { code: "journal-references/self-reference", severity: "warning", journal: "personal" },
    ]);
  });

  it("reports one diagnostic per declaration in the journal that declares it", async () => {
    const result = await runSet({ personal: tagged("nowhere"), household: tagged("elsewhere") });
    expect(result.diagnostics.map((found) => [found.journal, found.code])).toEqual([
      ["personal", "journal-references/unknown-journal"],
      ["household", "journal-references/unknown-journal"],
    ]);
  });
});

describe("pairing by date and amount", () => {
  it("pairs a posting with its counterpart on the same date for the opposite amount", async () => {
    const set = journalSet(
      {
        personal: personalSource(personalContribution("2026-01-10", "500.00")),
        household: householdSource(householdContribution("2026-01-10", "-500.00")),
      },
      "personal",
    );
    const result = await host.run(set);
    expect(result.diagnostics).toEqual([]);
    const personal = set.journals.get("personal") as JournalTables;
    const household = set.journals.get("household") as JournalTables;
    const local = postingOf(personal, "Contribution", "Assets:Shared:Household");
    const remote = postingOf(household, "Contribution", "Equity:Contributions:Personal");
    const counterpart = result.use(journalReferencesKey).counterpartOf(local);
    expect(spanOf(counterpart?.posting)).toEqual(spanOf(remote));
    expect(counterpart?.posting.account).toBe(remote.account);
    expect(counterpart?.journal).toBe("household");
    expect(counterpart?.transaction.payee).toBe("Contribution");
    expect(result.use(journalReferencesKey).pairs).toHaveLength(1);
    expect(spanOf(result.use(journalReferencesKey).pairs[0]?.local.posting)).toEqual(spanOf(local));
  });

  it("agrees from both sides", async () => {
    const set = journalSet(
      {
        personal: personalSource(
          personalContribution("2026-01-10", "500.00"),
          personalContribution("2026-02-10", "300.00"),
        ),
        household: householdSource(
          householdContribution("2026-02-10", "-300.00"),
          householdContribution("2026-01-10", "-500.00"),
        ),
      },
      "personal",
    );
    const result = await host.run(set);
    const fromPersonal = result.useIn("personal", journalReferencesKey);
    const fromHousehold = result.useIn("household", journalReferencesKey);
    expect(fromPersonal.pairs).toHaveLength(2);
    expect(fromHousehold.pairs).toHaveLength(2);
    for (const pair of fromPersonal.pairs) {
      expectSameRow(fromHousehold.counterpartOf(pair.remote.posting)?.posting, pair.local.posting);
    }
    for (const pair of fromHousehold.pairs) {
      expectSameRow(fromPersonal.counterpartOf(pair.remote.posting)?.posting, pair.local.posting);
    }
  });

  it("lists pairs in the local journal order", async () => {
    const set = journalSet(
      {
        personal: personalSource(
          personalContribution("2026-01-10", "500.00"),
          personalContribution("2026-02-10", "300.00"),
        ),
        household: householdSource(
          householdContribution("2026-02-10", "-300.00"),
          householdContribution("2026-01-10", "-500.00"),
        ),
      },
      "personal",
    );
    const result = await host.run(set);
    const dates = (name: string) =>
      result
        .useIn(name, journalReferencesKey)
        .pairs.map((pair) => pair.local.transaction.date.month);
    expect(dates("personal")).toEqual([1, 2]);
    expect(dates("household")).toEqual([2, 1]);
  });

  it("pairs when the elided side is filled from a balanced transaction", async () => {
    const personal = [
      personalHeader,
      "2026-03-10 Contribution",
      "    Assets:Shared:Household",
      "    Assets:Bank:Checking  -300.00 SGD",
      "",
    ].join("\n");
    const household = [
      householdHeader,
      "2026-03-10 Contribution",
      "    Assets:Bank:Checking  300.00 SGD",
      "    Equity:Contributions:Personal",
      "",
    ].join("\n");
    const result = await runSet({ personal, household });
    expect(result.diagnostics).toEqual([]);
    expect(result.use(journalReferencesKey).pairs).toHaveLength(1);
  });

  it("compares amounts exactly, whatever their scale", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.0")),
      household: householdSource(householdContribution("2026-01-10", "-500.00")),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.use(journalReferencesKey).pairs).toHaveLength(1);
  });

  it("reports a miss when the amount differs, on the posting's span, in its own journal only", async () => {
    const personal = personalSource(personalContribution("2026-01-10", "500.00"));
    const result = await runSet({
      personal,
      household: householdSource(householdContribution("2026-01-10", "-400.00")),
    });
    const posting = transactionsOf(parse(personal).tables)[0]?.postings[0] as PostingView;
    expect(result.diagnostics).toMatchObject([
      {
        code: "journal-references/unpaired-journal-posting",
        severity: "warning",
        journal: "personal",
        span: { start: posting.start, end: posting.end },
      },
      { code: "journal-references/unpaired-journal-posting", journal: "household" },
    ]);
    expect(result.diagnostics[0]?.message).toContain("2026-01-10");
    expect(result.diagnostics[0]?.message).toContain('"household"');
  });

  it("reports a miss when the date differs", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.00")),
      household: householdSource(householdContribution("2026-01-11", "-500.00")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });

  it("reports a miss when the commodity differs", async () => {
    const household = [
      householdHeader,
      "2026-01-10 Contribution",
      "    Assets:Bank:Checking",
      "    Equity:Contributions:Personal  -500.00 EUR",
      "",
    ].join("\n");
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.00")),
      household,
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });

  it("does not pair equal amounts of the same sign", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.00")),
      household: householdSource(householdContribution("2026-01-10", "500.00")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });

  it("reports a tie when two postings in the other journal fit, in both journals", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-04-01", "200.00")),
      household: householdSource(
        householdContribution("2026-04-01", "-200.00"),
        householdContribution("2026-04-01", "-200.00"),
      ),
    });
    expect(result.use(journalReferencesKey).pairs).toHaveLength(0);
    const ties = result.diagnostics.filter(
      (found) => found.code === "journal-references/ambiguous-journal-posting",
    );
    expect(ties.map((found) => found.journal)).toEqual(["personal", "household", "household"]);
    expect(ties[0]?.message).toContain('2 postings in journal "household"');
    expect(ties[0]?.message).toContain("link");
  });

  it("reports a tie when the one candidate also fits another posting of this journal", async () => {
    const result = await runSet({
      personal: personalSource(
        personalContribution("2026-04-01", "200.00"),
        personalContribution("2026-04-01", "200.00"),
      ),
      household: householdSource(householdContribution("2026-04-01", "-200.00")),
    });
    expect(result.use(journalReferencesKey).pairs).toHaveLength(0);
    expect(codes(result.diagnostics, "personal")).toEqual([
      "ambiguous-journal-posting",
      "ambiguous-journal-posting",
    ]);
    expect(codes(result.diagnostics, "household")).toEqual(["ambiguous-journal-posting"]);
  });

  it("does not pair a posting without a link with one that has a link", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.00")),
      household: householdSource(householdContribution("2026-01-10", "-500.00", "link: first")),
    });
    expect(result.use(journalReferencesKey).pairs).toHaveLength(0);
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });
});

describe("pairing by link", () => {
  it("tells apart postings that tie by date and amount, with the other journal in reverse order", async () => {
    const set = journalSet(
      {
        personal: personalSource(
          personalContribution("2026-04-01", "200.00", "link: top-up-first"),
          personalContribution("2026-04-01", "200.00", "link: top-up-second"),
        ),
        household: householdSource(
          householdContribution("2026-04-01", "-200.00", "link: top-up-second"),
          householdContribution("2026-04-01", "-200.00", "link: top-up-first"),
        ),
      },
      "personal",
    );
    const result = await host.run(set);
    expect(result.diagnostics).toEqual([]);
    const pairs = result.use(journalReferencesKey).pairs;
    expect(pairs).toHaveLength(2);
    const household = set.journals.get("household") as JournalTables;
    const remoteTransactions = transactionsOf(household);
    expect(spanOf(pairs[0]?.remote.transaction)).toEqual(spanOf(remoteTransactions[1]));
    expect(spanOf(pairs[1]?.remote.transaction)).toEqual(spanOf(remoteTransactions[0]));
    const back = result.useIn("household", journalReferencesKey);
    const personalTransactions = transactionsOf(set.journals.get("personal") as JournalTables);
    expect(back.pairs.map((pair) => spanOf(pair.remote.transaction))).toEqual([
      spanOf(personalTransactions[1]),
      spanOf(personalTransactions[0]),
    ]);
  });

  it("ignores the date when the link matches", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-04-01", "200.00", "link: top-up")),
      household: householdSource(householdContribution("2026-04-09", "-200.00", "link: top-up")),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.use(journalReferencesKey).pairs).toHaveLength(1);
  });

  it("reports a miss when no posting has the link, and names the link", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-04-01", "200.00", "link: top-up")),
      household: householdSource(householdContribution("2026-04-01", "-200.00", "link: other")),
    });
    expect(result.use(journalReferencesKey).pairs).toHaveLength(0);
    const personal = result.diagnostics.filter((found) => found.journal === "personal");
    expect(personal).toHaveLength(1);
    expect(personal[0]?.code).toBe("journal-references/unpaired-journal-posting");
    expect(personal[0]?.message).toContain('"top-up"');
  });

  it("reports a miss when the link matches but the amount does not", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-04-01", "200.00", "link: top-up")),
      household: householdSource(householdContribution("2026-04-01", "-150.00", "link: top-up")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });

  it("reports a tie when several postings share the link and the amount", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-04-01", "200.00", "link: top-up")),
      household: householdSource(
        householdContribution("2026-04-01", "-200.00", "link: top-up"),
        householdContribution("2026-04-02", "-200.00", "link: top-up"),
      ),
    });
    expect(result.use(journalReferencesKey).pairs).toHaveLength(0);
    expect(codes(result.diagnostics, "personal")).toEqual(["ambiguous-journal-posting"]);
  });
});

describe("journals that are not both loaded or not named correctly", () => {
  const personal = personalSource(personalContribution("2026-01-10", "500.00"));

  it("treats a journal posting as ordinary when the other journal is not in the set", async () => {
    const result = await runSet({ personal });
    expect(codes(result.diagnostics)).toEqual(["unknown-journal"]);
    const service = result.use(journalReferencesKey);
    expect(service.pairs).toEqual([]);
  });

  it("still reports the reference of a posting whose journal is not loaded", async () => {
    const set = journalSet({ personal }, "personal");
    const result = await host.run(set);
    const tables = set.journals.get("personal") as JournalTables;
    const posting = postingOf(tables, "Contribution", "Assets:Shared:Household");
    expect(result.use(journalReferencesKey).referenceOf(posting)?.journal).toBe("household");
    expect(result.use(journalReferencesKey).counterpartOf(posting)).toBeUndefined();
  });

  it("gives no pairing diagnostic for a reference whose name differs in case", async () => {
    const wrongCase = personal.replace("journal: household", "journal: Household");
    const result = await runSet({
      personal: wrongCase,
      household: householdSource(householdContribution("2026-01-10", "-500.00")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["journal-name-case"]);
    expect(result.useIn("personal", journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
    expect(codes(result.diagnostics, "household")).toEqual(["unpaired-journal-posting"]);
  });

  it("gives no pairing diagnostic for an invalid or self-referencing tag", async () => {
    const invalid = personal.replace("journal: household", "journal: house:hold");
    const selfReference = personal.replace("journal: household", "journal: personal");
    expect(
      codes((await runSet({ personal: invalid, household: "" })).diagnostics, "personal"),
    ).toEqual(["invalid-journal-name"]);
    expect(
      codes((await runSet({ personal: selfReference, household: "" })).diagnostics, "personal"),
    ).toEqual(["self-reference"]);
  });

  it("does not pair across a reference that names a different journal", async () => {
    const result = await runSet({
      personal: personal.replace("journal: household", "journal: cabin"),
      household: householdSource(householdContribution("2026-01-10", "-500.00")),
      cabin: "account Assets:Bank:Checking\n",
    });
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("personal", journalReferencesKey).pairs).toEqual([]);
  });

  it("does not pair a posting whose amounts are not exactly one amount", async () => {
    const elidedAcrossCommodities = [
      personalHeader,
      "2026-01-11 Elided",
      "    Assets:Shared:Household",
      "    Assets:Bank:Checking  -10.00 SGD",
      "    Assets:Bank:Checking  -20.00 EUR",
      "",
    ].join("\n");
    const result = await runSet({
      personal: elidedAcrossCommodities,
      household: householdSource(householdContribution("2026-01-11", "-10.00")),
    });
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
    expect(codes(result.diagnostics, "personal")).toEqual(["unpairable-journal-posting"]);
  });
});

describe("multi-journal fixtures", () => {
  const directory = join(import.meta.dirname, "../../conformance/fixtures/multi-journal");
  const personal = readFileSync(join(directory, "personal.journal"), "utf8");
  const household = readFileSync(join(directory, "household.journal"), "utf8");

  it("pair the six intended movements and nothing else is reported", async () => {
    const result = await runSet({ personal, household });
    expect(result.diagnostics).toEqual([]);
    const pairs = result.use(journalReferencesKey).pairs;
    expect(
      pairs.map((pair) => ({
        date: pair.local.transaction.date,
        localAccount: pair.local.posting.account,
        remoteAccount: pair.remote.posting.account,
        remotePayee: pair.remote.transaction.payee,
      })),
    ).toEqual([
      {
        date: { year: 2026, month: 1, day: 10 },
        localAccount: "Assets:Shared:Household",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "Contribution received",
      },
      {
        date: { year: 2026, month: 2, day: 10 },
        localAccount: "Assets:Shared:Household",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "Contribution received, amount elided",
      },
      {
        date: { year: 2026, month: 3, day: 10 },
        localAccount: "Assets:Shared:Household",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "Contribution received",
      },
      {
        date: { year: 2026, month: 4, day: 1 },
        localAccount: "Assets:Shared:Household",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "First top-up received",
      },
      {
        date: { year: 2026, month: 4, day: 1 },
        localAccount: "Assets:Shared:Household",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "Second top-up received",
      },
      {
        date: { year: 2026, month: 5, day: 10 },
        localAccount: "Assets:Shared:Household:Savings",
        remoteAccount: "Equity:Contributions:Personal",
        remotePayee: "Savings contribution received",
      },
    ]);
    expect(result.useIn("household", journalReferencesKey).pairs).toHaveLength(6);
  });

  it.each([
    ["personal", { personal }],
    ["household", { household }],
  ])("has only an unknown-journal warning when %s is loaded alone", async (name, sources) => {
    const result = await runSet(sources, name);
    expect(result.diagnostics).toMatchObject([
      { code: "journal-references/unknown-journal", severity: "warning", journal: name },
    ]);
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
  });
});

function repeatedLines(count: number, build: (index: number) => string): string {
  return Array.from({ length: count }, (_unused, index) => build(index)).join("\n");
}

describe("pairing at scale", () => {
  it("pairs four thousand postings on each side", async () => {
    const count = 4000;
    const result = await runSet({
      personal: personalSource(
        repeatedLines(count, (index) => personalContribution("2026-01-10", `${index + 1}.00`)),
      ),
      household: householdSource(
        repeatedLines(count, (index) =>
          householdContribution("2026-01-10", `-${count - index}.000`),
        ),
      ),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.useIn("personal", journalReferencesKey).pairs).toHaveLength(count);
    expect(result.useIn("household", journalReferencesKey).pairs).toHaveLength(count);
  });

  it("reports every tie among thirty-two thousand identical postings on each side", async () => {
    const count = 32000;
    const result = await runSet({
      personal: personalSource(
        repeatedLines(count, () => personalContribution("2026-01-10", "1.00")),
      ),
      household: householdSource(
        repeatedLines(count, () => householdContribution("2026-01-10", "-1.00")),
      ),
    });
    expect(result.diagnostics).toHaveLength(2 * count);
    expect(
      result.diagnostics.every(
        (diagnostic) => diagnostic.code === "journal-references/ambiguous-journal-posting",
      ),
    ).toBe(true);
    expect(result.useIn("personal", journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
  });
});

function untaggedThenTagged(account: string): string {
  return `account ${account}\naccount ${account}\n    ; journal: household\n`;
}

describe("shadowed journal tags", () => {
  it("warns on a tagged repeat declaration after an untagged one, naming the line", async () => {
    const source = untaggedThenTagged("Assets:Shared:Household");
    const result = await runSet({ personal: source, household: "account Assets:Bank:Checking\n" });
    const repeat = parse(source).tables.entries[1] as DirectiveView;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      code: "journal-references/shadowed-journal-tag",
      severity: "warning",
      span: { start: repeat.start, end: repeat.end },
    });
    expect(result.diagnostics[0]?.message).toContain("line 1");
  });

  it("gives the repeat no effect on the reference", async () => {
    const source = [
      untaggedThenTagged("Assets:Shared:Household"),
      "2026-01-10 Contribution",
      "    Assets:Shared:Household  5.00 SGD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const set = journalSet({ personal: source, household: "" }, "personal");
    const result = await host.run(set);
    const posting = postingOf(
      set.journals.get("personal") as JournalTables,
      "Contribution",
      "Assets:Shared:Household",
    );
    expect(result.use(journalReferencesKey).referenceOf(posting)).toBeUndefined();
  });

  it("keeps the first declaration's tag when the repeat names another journal", async () => {
    const source = [
      "account Assets:Shared:Household",
      "    ; journal: household",
      "account Assets:Shared:Household",
      "    ; journal: cabin",
      "2026-01-10 Contribution",
      "    Assets:Shared:Household  5.00 SGD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const set = journalSet({ personal: source, household: "", cabin: "" }, "personal");
    const result = await host.run(set);
    const posting = postingOf(
      set.journals.get("personal") as JournalTables,
      "Contribution",
      "Assets:Shared:Household",
    );
    expect(result.use(journalReferencesKey).referenceOf(posting)?.journal).toBe("household");
    expect(codes(result.diagnostics, "personal")).toContain("shadowed-journal-tag");
  });

  it("uses the first tag when one declaration carries two", async () => {
    const source = [
      "account Assets:Shared:Household",
      "    ; journal: household",
      "    ; journal: cabin",
      "2026-01-10 Contribution",
      "    Assets:Shared:Household  5.00 SGD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const set = journalSet({ personal: source, household: "", cabin: "" }, "personal");
    const result = await host.run(set);
    const posting = postingOf(
      set.journals.get("personal") as JournalTables,
      "Contribution",
      "Assets:Shared:Household",
    );
    expect(result.use(journalReferencesKey).referenceOf(posting)?.journal).toBe("household");
    expect(codes(result.diagnostics, "personal")).not.toContain("shadowed-journal-tag");
    expect(codes(result.diagnostics, "personal")).toContain("repeated-journal-tag");
  });
});

describe("journal postings that cannot be paired", () => {
  const elidedAcrossCommodities = [
    personalHeader,
    "2026-01-11 Elided",
    "    Assets:Shared:Household",
    "    Assets:Bank:Checking  -10.00 SGD",
    "    Assets:Bank:Checking  -20.00 EUR",
    "",
  ].join("\n");

  it("warns in its own journal, and the other side still reports its miss", async () => {
    const result = await runSet({
      personal: elidedAcrossCommodities,
      household: householdSource(householdContribution("2026-01-11", "-10.00")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpairable-journal-posting"]);
    expect(codes(result.diagnostics, "household")).toEqual(["unpaired-journal-posting"]);
    expect(result.diagnostics[0]?.message).toContain("has 2 amounts");
  });

  it("stays quiet when the other journal is not in the set", async () => {
    const result = await runSet({ personal: elidedAcrossCommodities });
    expect(codes(result.diagnostics)).toEqual(["unknown-journal"]);
  });
});

describe("pairing edge cases", () => {
  it("does not pair dates that differ only by year", async () => {
    const result = await runSet({
      personal: personalSource(personalContribution("2026-01-10", "500.00")),
      household: householdSource(householdContribution("2025-01-10", "-500.00")),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["unpaired-journal-posting"]);
  });

  it("reports a linked tie on the local side in both journals", async () => {
    const result = await runSet({
      personal: personalSource(
        personalContribution("2026-04-01", "200.00", "link: x"),
        personalContribution("2026-04-02", "200.00", "link: x"),
      ),
      household: householdSource(householdContribution("2026-04-01", "-200.00", "link: x")),
    });
    expect(result.useIn("personal", journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
    expect(codes(result.diagnostics, "personal")).toEqual([
      "ambiguous-journal-posting",
      "ambiguous-journal-posting",
    ]);
    expect(codes(result.diagnostics, "household")).toEqual(["ambiguous-journal-posting"]);
  });

  it("says that the one candidate is shared when a tie is contested", async () => {
    const result = await runSet({
      personal: personalSource(
        personalContribution("2026-04-01", "200.00"),
        personalContribution("2026-04-01", "200.00"),
      ),
      household: householdSource(householdContribution("2026-04-01", "-200.00")),
    });
    expect(result.diagnostics[0]?.message).toBe(
      'The one posting in journal "household" that fits this one also fits other postings of this journal, so they cannot be told apart. Put the same "link" tag on this posting and on its counterpart, for example "; link: top-up-first".',
    );
  });

  it("pairs nothing when the journal's own name is not a valid journal name", async () => {
    const result = await runSet(
      {
        "per:sonal": personalSource(personalContribution("2026-01-10", "500.00")),
        household: householdSource(householdContribution("2026-01-10", "-500.00")).replace(
          "journal: personal",
          "journal: per:sonal",
        ),
      },
      "per:sonal",
    );
    expect(result.useIn("per:sonal", journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
    expect(codes(result.diagnostics, "per:sonal")).toEqual([]);
    expect(codes(result.diagnostics, "household")).toEqual(["invalid-journal-name"]);
  });

  it("pairs per target journal across three journals, and all three services agree", async () => {
    const personal = [
      "account Assets:Bank:Checking",
      "account Assets:Shared:Household",
      "    ; journal: household",
      "account Assets:Shared:Cabin",
      "    ; journal: cabin",
      "2026-01-10 Household share",
      "    Assets:Shared:Household  100.00 SGD",
      "    Assets:Bank:Checking",
      "2026-01-10 Cabin share",
      "    Assets:Shared:Cabin  100.00 SGD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const result = await runSet({
      personal,
      household: householdSource(householdContribution("2026-01-10", "-100.00")),
      cabin: householdSource(householdContribution("2026-01-10", "-100.00")),
    });
    expect(result.diagnostics).toEqual([]);
    const fromPersonal = result.useIn("personal", journalReferencesKey);
    expect(fromPersonal.pairs.map((pair) => pair.remote.journal)).toEqual(["household", "cabin"]);
    for (const name of ["household", "cabin"]) {
      const remote = result.useIn(name, journalReferencesKey);
      expect(remote.pairs).toHaveLength(1);
      const pair = remote.pairs[0];
      expect(pair?.remote.journal).toBe("personal");
      const remotePosting = pair?.remote.posting;
      expect(remotePosting).toBeDefined();
      if (remotePosting !== undefined) {
        expectSameRow(fromPersonal.counterpartOf(remotePosting)?.posting, pair?.local.posting);
      }
    }
  });
});

function spend(date: string, account: string): string {
  return [`${date} Spend`, `    ${account}  100.00 SGD`, "    Assets:Bank:Checking", ""].join("\n");
}

// No journal tags, so a single-journal run reports nothing else.
function standalone(...transactions: readonly string[]): string {
  return ["account Assets:Bank:Checking", "", ...transactions].join("\n");
}

describe("accounts with a reserved segment", () => {
  const reservedSegmentMessage =
    'The account "Assets:@:Pool" has a segment "@", which ledgerlib reserves for showing resolved journal postings. Rename that segment.';

  const reservedHousehold = householdSource(spend("2026-01-10", "Assets:@:Pool"));

  it("warns in a two-journal set", async () => {
    const result = await runSet({ personal: personalSource(), household: reservedHousehold });
    expect(result.diagnostics).toMatchObject([
      {
        code: "journal-references/reserved-account-segment",
        severity: "warning",
        journal: "household",
        message: reservedSegmentMessage,
      },
    ]);
  });

  it("warns in a single-journal set", async () => {
    const result = await runSet(
      { household: standalone(spend("2026-01-10", "Assets:@:Pool")) },
      "household",
    );
    expect(codes(result.diagnostics)).toEqual(["reserved-account-segment"]);
  });

  it("warns when no journal of the set declares a reference", async () => {
    const result = await runSet({
      personal: `account Assets:Bank:Checking\n${spend("2026-01-10", "Assets:@:Pool")}`,
      household: "account Assets:Bank:Checking\n",
    });
    expect(codes(result.diagnostics)).toEqual(["reserved-account-segment"]);
  });

  it.each([
    ["in the middle", "Assets:@:Pool"],
    ["first", "@:Pool"],
    ["last", "Assets:@"],
  ])("warns when the segment comes %s", async (_position, account) => {
    const result = await runSet(
      { household: standalone(spend("2026-01-10", account)) },
      "household",
    );
    expect(codes(result.diagnostics)).toEqual(["reserved-account-segment"]);
  });

  it("warns on an account declaration alone", async () => {
    const result = await runSet({ household: standalone("account Assets:@:Pool") }, "household");
    expect(codes(result.diagnostics)).toEqual(["reserved-account-segment"]);
  });

  it("warns in a journal other than the one that declares the reference", async () => {
    const result = await runSet({
      personal: personalSource(spend("2026-01-10", "Assets:@:Pool")),
      household: householdSource(),
    });
    expect(codes(result.diagnostics, "personal")).toEqual(["reserved-account-segment"]);
  });

  it("warns once per account however often it is used", async () => {
    const result = await runSet({
      personal: personalSource(),
      household: householdSource(
        spend("2026-01-10", "Assets:@:Pool"),
        spend("2026-01-11", "Assets:@:Pool"),
      ),
    });
    expect(codes(result.diagnostics, "household")).toEqual(["reserved-account-segment"]);
  });

  it("warns once for each different account", async () => {
    const result = await runSet({
      personal: personalSource(),
      household: householdSource(
        spend("2026-01-10", "Assets:@:Pool"),
        spend("2026-01-11", "Expenses:@"),
      ),
    });
    expect(codes(result.diagnostics, "household")).toEqual([
      "reserved-account-segment",
      "reserved-account-segment",
    ]);
  });

  it("sits on the first posting's span", async () => {
    const source = householdSource(
      spend("2026-01-10", "Assets:@:Pool"),
      spend("2026-01-11", "Assets:@:Pool"),
    );
    const result = await runSet({ personal: personalSource(), household: source });
    const first = transactionsOf(parse(source).tables)[0]?.postings[0] as PostingView;
    expect(result.diagnostics).toMatchObject([{ span: { start: first.start, end: first.end } }]);
  });

  it("sits on the declaration when it comes before the first posting", async () => {
    const source = `account Assets:@:Pool\n${householdSource(spend("2026-01-10", "Assets:@:Pool"))}`;
    const result = await runSet({ personal: personalSource(), household: source });
    const declaration = parse(source).tables.entries[0] as DirectiveView;
    expect(result.diagnostics).toMatchObject([
      { span: { start: declaration.start, end: declaration.end } },
    ]);
  });

  it("sits on the posting when it comes before the declaration", async () => {
    const source = [
      householdHeader,
      spend("2026-01-10", "Assets:@:Pool"),
      "account Assets:@:Pool",
      "",
    ].join("\n");
    const result = await runSet({ personal: personalSource(), household: source });
    const posting = transactionsOf(parse(source).tables)[0]?.postings[0] as PostingView;
    expect(result.diagnostics).toMatchObject([
      { span: { start: posting.start, end: posting.end } },
    ]);
  });

  it("does not warn on an at sign inside a longer segment", async () => {
    const result = await runSet({
      personal: personalSource(),
      household: householdSource(
        spend("2026-01-10", "Assets:Pool@Home"),
        spend("2026-01-11", "@Home:Pool"),
      ),
    });
    expect(codes(result.diagnostics)).not.toContain("reserved-account-segment");
  });

  it("does not warn on an empty segment", async () => {
    const result = await runSet({
      personal: personalSource(),
      household: householdSource(
        spend("2026-01-10", "Equity::Misc"),
        spend("2026-01-11", ":Equity"),
        spend("2026-01-12", "Expenses:"),
      ),
    });
    expect(codes(result.diagnostics)).not.toContain("reserved-account-segment");
  });
});

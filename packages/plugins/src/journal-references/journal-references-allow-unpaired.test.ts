import { ConfigOptionsError, createHost, parse } from "@ledgerlib/core";
import type { Config, JournalSpanIssue } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "./journal-references.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

type Sources = Readonly<Record<string, string>>;

async function runSet(sources: Sources, config: Partial<Config> = {}, focus = "member-a") {
  const host = createHost({
    plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
    ...config,
  });
  return host.run(
    journalSetOf(
      new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
      focus,
    ),
  );
}

/** Each journal's diagnostic codes, as `journal: code`. */
function codes(diagnostics: readonly JournalSpanIssue[]): readonly string[] {
  return diagnostics.map((found) => `${found.journal}: ${found.code}`);
}

function allow(names: unknown): Partial<Config> {
  return { options: { "journal-references": { "allow-unpaired": names } } };
}

/** A member's journal whose contribution the household's journal has not recorded. */
const member = [
  "account Assets:Bank:Checking",
  "account Assets:Shared:Household",
  "    ; journal: household",
  "",
  "2024-01-05 Contribution to household",
  "    Assets:Shared:Household    200.00 USD",
  "    Assets:Bank:Checking",
  "",
].join("\n");

/** The household's journal, which records a payment the member's journal has not. */
const household = [
  "account Assets:Pool:Cash",
  "account Equity:Members:A",
  "    ; journal: member-a",
  "",
  "2024-01-09 Paid for member-a",
  "    Equity:Members:A    40.00 USD",
  "    Assets:Pool:Cash",
  "",
].join("\n");

const sources = { "member-a": member, household };

const unpaired = "journal-references/unpaired-journal-posting";

describe("the allow-unpaired option", () => {
  it("reports both journals' unpaired journal postings when it is not set", async () => {
    expect(codes((await runSet(sources)).diagnostics)).toEqual([
      `member-a: ${unpaired}`,
      `household: ${unpaired}`,
    ]);
  });

  it("turns off unpaired-journal-posting for the journals it names, and only for them", async () => {
    const result = await runSet(sources, allow(["household"]));
    expect(codes(result.diagnostics)).toEqual([`member-a: ${unpaired}`]);
  });

  it("names several journals", async () => {
    const result = await runSet(sources, allow(["household", "member-a"]));
    expect(codes(result.diagnostics)).toEqual([]);
  });

  it("gives the same answer whichever journal is the focus", async () => {
    const result = await runSet(sources, allow(["household"]), "household");
    expect(codes(result.diagnostics)).toEqual([`member-a: ${unpaired}`]);
  });

  it("keeps the other warnings of a journal whose unpaired postings it allows", async () => {
    const tie = [
      household,
      "2024-01-09 Paid for member-a again",
      "    Equity:Members:A    40.00 USD",
      "    Assets:Pool:Cash",
      "",
    ].join("\n");
    const memberPaid = [
      member,
      "2024-01-09 Household paid",
      "    Assets:Shared:Household    -40.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    // The household's two payments both fit the member's one, so each is a contested tie.
    const set = { "member-a": memberPaid, household: tie };
    const allowed = codes((await runSet(set, allow(["household"]))).diagnostics);
    expect(allowed).toEqual(codes((await runSet(set)).diagnostics));
    expect(allowed).toContain("household: journal-references/ambiguous-journal-posting");
  });

  it("keeps the claimed-twice, remote-mismatch and unpairable warnings of a journal it allows", async () => {
    // The household and member-b both claim member-a's plain posting; the household's second
    // reference names a remote account member-a's returned posting is not under; and its third
    // posting is elided across two commodities.
    const householdSet = [
      "account Assets:Pool:Cash",
      "account Equity:Members:A",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared",
      "account Equity:Members:B",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared:Only",
      "",
      "2024-02-01 Shared cost",
      "    Equity:Members:A    -40.00 USD",
      "    Assets:Pool:Cash",
      "",
      "2024-02-02 Owed",
      "    Equity:Members:B    -15.00 USD",
      "    Assets:Pool:Cash",
      "",
      "2024-02-03 Split",
      "    Equity:Members:A",
      "    Assets:Pool:Cash    5.00 USD",
      "    Assets:Pool:Cash    3.00 EUR",
      "",
    ].join("\n");
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Owed",
      "    ; journal: household",
      "",
      "2024-02-01 Shared cost",
      "    Assets:Shared:X    40.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-02-02 Owed",
      "    Assets:Owed    15.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const memberB = [
      "account Assets:Bank:Checking",
      "account Assets:Paid",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared",
      "",
      "2024-02-01 Shared cost",
      "    Assets:Paid    -40.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const set = { "member-a": memberA, household: householdSet, "member-b": memberB };
    const allowed = codes((await runSet(set, allow(["household"]))).diagnostics);
    expect(allowed).toEqual(codes((await runSet(set)).diagnostics));
    for (const code of ["claimed-twice", "remote-mismatch", "unpairable-journal-posting"]) {
      expect(allowed).toContain(`household: journal-references/${code}`);
    }
  });

  it("is refused in a journal's option line, which allows nothing", async () => {
    const line = '#ledgerlib option journal-references allow-unpaired ["household"]\n';
    const result = await runSet({ "member-a": member, household: `${line}${household}` });
    // The host reads options before any journal's annotate hook, so its warning comes first.
    expect(codes(result.diagnostics)).toEqual([
      "household: core/frontmatter-config-only-option",
      `member-a: ${unpaired}`,
      `household: ${unpaired}`,
    ]);
  });
});

/** The config issues a value of the option gives, which stop the run. */
async function issuesOf(names: unknown) {
  const failure = await runSet(sources, allow(names)).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ConfigOptionsError);
  return (failure as ConfigOptionsError).issues.map(({ journal, code, message }) => ({
    journal,
    code,
    message,
  }));
}

describe("the allow-unpaired option's value", () => {
  it("must be a list of journal names", async () => {
    const message =
      'The journal-references option "allow-unpaired" must be a list of journal names. Write it as "allow-unpaired": ["household"].';
    expect(await issuesOf("household")).toEqual([
      { journal: "member-a", code: "journal-references/invalid-option", message },
      { journal: "household", code: "journal-references/invalid-option", message },
    ]);
  });

  it("names each journal in quotes", async () => {
    const [issue] = await issuesOf(["household", 3]);
    expect(issue).toEqual({
      journal: "member-a",
      code: "journal-references/invalid-option",
      message:
        'The journal-references option "allow-unpaired" lists 3, which is not a journal name. Write each journal name in quotes, or remove the entry.',
    });
  });

  it("names only journals of the run", async () => {
    const [issue] = await issuesOf(["househld"]);
    expect(issue).toEqual({
      journal: "member-a",
      code: "journal-references/unknown-allowed-journal",
      message:
        'The journal-references option "allow-unpaired" names the journal "househld", which is not in this run. Check the name, or load the journal with --journal.',
    });
  });

  it("reports a name not in the run once, however often it is named", async () => {
    const issues = await issuesOf(["househld", "household", "househld"]);
    expect(issues.filter(({ journal }) => journal === "member-a").map(({ code }) => code)).toEqual([
      "journal-references/unknown-allowed-journal",
    ]);
  });

  it("may be an empty list, which allows nothing", async () => {
    const result = await runSet(sources, allow([]));
    expect(codes(result.diagnostics)).toEqual([`member-a: ${unpaired}`, `household: ${unpaired}`]);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSpanIssue } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import { balanceQuery, summariseBalances } from "../balance/balance.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "./journal-references.js";
import { journalReferencesKey } from "./journal-references-service.js";
import type { JournalReferences } from "./journal-references-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
});

type Sources = Readonly<Record<string, string>>;

async function runSet(sources: Sources, focus: string) {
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

/** The pairs a journal's own service gives, as `local account -> remote journal: remote account`, with each side's payee. */
function pairsOf(references: JournalReferences): readonly string[] {
  return references.pairs.map(
    ({ local, remote }) =>
      `${local.transaction.payee} ${local.posting.account} -> ${remote.journal}: ${remote.transaction.payee} ${remote.posting.account}`,
  );
}

async function pairsFrom(sources: Sources, focus: string): Promise<readonly string[]> {
  return pairsOf((await runSet(sources, focus)).use(journalReferencesKey));
}

function lineOfText(text: string, needle: string): number {
  return text.slice(0, text.indexOf(needle)).split("\n").length;
}

/** A member's journal pointing one-sidedly at the household's contributions account. */
function member({
  remote = "Equity:Contributions:Members",
  journal = "household",
  entries = [contribution("2024-01-05", "200.00")],
}: {
  /** null for a reference with no remote account. */
  readonly remote?: string | null;
  readonly journal?: string;
  readonly entries?: readonly string[];
} = {}): string {
  return [
    "account Assets:Bank:Checking",
    "account Assets:Shared:Household",
    `    ; journal: ${journal}`,
    ...(remote === null ? [] : [`    ; remote: ${remote}`]),
    "",
    ...entries,
  ].join("\n");
}

function contribution(date: string, amount: string, link?: string): string {
  return [
    `${date} Contribution to household`,
    `    Assets:Shared:Household    ${amount} USD`,
    ...(link === undefined ? [] : [`        ; link: ${link}`]),
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

/** The household's journal, which declares no reference to any member. */
function household(entries: readonly string[] = [received("2024-01-05", "200.00")]): string {
  return [
    "account Assets:Pool:Cash",
    "account Equity:Contributions:Members",
    "account Equity:Other",
    "",
    ...entries,
  ].join("\n");
}

function received(
  date: string,
  amount: string,
  account = "Equity:Contributions:Members",
  link?: string,
): string {
  return [
    `${date} Contribution received`,
    `    Assets:Pool:Cash    ${amount} USD`,
    `    ${account}    -${amount} USD`,
    ...(link === undefined ? [] : [`        ; link: ${link}`]),
    "",
  ].join("\n");
}

describe("a journal reference with a remote account, on one side only", () => {
  it("pairs with the other journal's posting to the remote account, though that journal declares nothing", async () => {
    const sources = { "member-a": member(), household: household() };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
  });

  it("gives the pair from the journal that declares nothing too, with no reference of its own", async () => {
    const sources = { "member-a": member(), household: household() };
    const result = await runSet(sources, "household");
    expect(codes(result.diagnostics)).toEqual([]);
    const references = result.use(journalReferencesKey);
    expect(pairsOf(references)).toEqual([
      "Contribution received Equity:Contributions:Members -> member-a: Contribution to household Assets:Shared:Household",
    ]);
    const [pair] = references.pairs;
    expect(pair && references.referenceOf(pair.local.posting)).toBeUndefined();
    expect(pair && references.counterpartOf(pair.local.posting)?.journal).toBe("member-a");
  });

  it("pairs with a posting to a sub-account of the remote account", async () => {
    const sources = {
      "member-a": member(),
      household: household([received("2024-01-05", "200.00", "Equity:Contributions:Members:A")]),
    };
    expect(await pairsFrom(sources, "member-a")).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members:A",
    ]);
  });

  it("does not pair with a posting outside the remote account, and reports the miss", async () => {
    const sources = {
      "member-a": member(),
      household: household([received("2024-01-05", "200.00", "Equity:Other")]),
    };
    const result = await runSet(sources, "member-a");
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
  });

  it("does not pair one side without a remote account with a journal that declares nothing", async () => {
    const sources = { "member-a": member({ remote: null }), household: household() };
    const result = await runSet(sources, "member-a");
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
  });

  it("does not pair with an account that only starts with the remote account's name", async () => {
    const sources = {
      "member-a": member(),
      household: household([received("2024-01-05", "200.00", "Equity:Contributions:MembersFund")]),
    };
    const result = await runSet(sources, "member-a");
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
  });

  it("does not let a reference without a remote account claim what another journal's remote account pairs", async () => {
    // Both members' postings have the household's amount and date; only member-a names a remote account.
    const sources = {
      "member-a": member(),
      "member-b": member({ remote: null }),
      household: household(),
    };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual(["member-b: unpaired-journal-posting"]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
    expect(await pairsFrom(sources, "member-b")).toEqual([]);
  });

  it("gives a sub-account the remote account of the declaration it inherits from", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared:Household",
      "    ; journal: household",
      "    ; remote: Equity:Contributions:Members",
      "account Assets:Shared:Household:Savings",
      "",
      "2024-01-05 Contribution to household",
      "    Assets:Shared:Household:Savings    200.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    expect(await pairsFrom({ "member-a": memberA, household: household() }, "member-a")).toEqual([
      "Contribution to household Assets:Shared:Household:Savings -> household: Contribution received Equity:Contributions:Members",
    ]);
  });

  it("takes the remote account of the nearest declaration with a journal tag", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared",
      "    ; journal: household",
      "    ; remote: Equity:Other",
      "account Assets:Shared:Household",
      "    ; journal: household",
      "    ; remote: Equity:Contributions:Members",
      "",
      contribution("2024-01-05", "200.00"),
    ].join("\n");
    expect(await pairsFrom({ "member-a": memberA, household: household() }, "member-a")).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
  });

  it("pairs by link on a different day", async () => {
    const sources = {
      "member-a": member({ entries: [contribution("2024-01-05", "200.00", "first")] }),
      household: household([
        received("2024-01-09", "200.00", "Equity:Contributions:Members", "first"),
      ]),
    };
    expect(await pairsFrom(sources, "household")).toEqual([
      "Contribution received Equity:Contributions:Members -> member-a: Contribution to household Assets:Shared:Household",
    ]);
  });

  it("reports a tie when two postings of the other journal fit, and pairs neither", async () => {
    const sources = {
      "member-a": member(),
      household: household([received("2024-01-05", "200.00"), received("2024-01-05", "200.00")]),
    };
    const result = await runSet(sources, "member-a");
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(codes(result.diagnostics)).toEqual(["member-a: ambiguous-journal-posting"]);
    expect(await pairsFrom(sources, "household")).toEqual([]);
  });

  it("reports a contested tie when two postings of one journal fit the same posting", async () => {
    const sources = {
      "member-a": member({
        entries: [contribution("2024-01-05", "200.00"), contribution("2024-01-05", "200.00")],
      }),
      household: household(),
    };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([
      "member-a: ambiguous-journal-posting",
      "member-a: ambiguous-journal-posting",
    ]);
    expect(messagesOf(result.diagnostics, "ambiguous-journal-posting")[0]).toContain(
      'The one posting in journal "household" that fits this one also fits other postings of this journal',
    );
  });

  it("is ordinary, with only the unknown journal reported, when the named journal is not loaded", async () => {
    const result = await runSet({ "member-a": member() }, "member-a");
    expect(codes(result.diagnostics)).toEqual(["member-a: unknown-journal"]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
  });
});

describe("a posting two journals claim", () => {
  const sources = {
    "member-a": member(),
    "member-b": member(),
    household: household(),
  };

  it("pairs with neither, and warns on each claiming posting in its own journal", async () => {
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([
      "member-a: claimed-twice",
      "member-b: claimed-twice",
    ]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(await pairsFrom(sources, "member-b")).toEqual([]);
    expect(await pairsFrom(sources, "household")).toEqual([]);
  });

  it("names the other claimant and the posting both fit, by line", async () => {
    const result = await runSet(sources, "member-a");
    const householdLine = lineOfText(household(), "2024-01-05 Contribution received") + 2;
    const memberLine = lineOfText(member(), "    Assets:Shared:Household    200.00 USD");
    expect(messagesOf(result.diagnostics, "claimed-twice")).toEqual([
      `This posting and a posting in journal "member-b" on line ${String(memberLine)} both fit the same posting in journal "household" on line ${String(householdLine)}, so neither is paired. Give each pair its own "link" tag.`,
      `This posting and a posting in journal "member-a" on line ${String(memberLine)} both fit the same posting in journal "household" on line ${String(householdLine)}, so neither is paired. Give each pair its own "link" tag.`,
    ]);
  });

  it("pairs each claimant once their links tell them apart", async () => {
    const linked = {
      "member-a": member({ entries: [contribution("2024-01-05", "200.00", "from-a")] }),
      "member-b": member({ entries: [contribution("2024-01-05", "200.00", "from-b")] }),
      household: household([
        received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-a"),
        received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-b"),
      ]),
    };
    const result = await runSet(linked, "household");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution received Equity:Contributions:Members -> member-a: Contribution to household Assets:Shared:Household",
      "Contribution received Equity:Contributions:Members -> member-b: Contribution to household Assets:Shared:Household",
    ]);
  });
});

describe("two members whose claiming accounts share a name", () => {
  const sources = {
    "member-a": member({ entries: [contribution("2024-01-05", "200.00", "from-a")] }),
    "member-b": member({ entries: [contribution("2024-01-05", "150.00", "from-b")] }),
    household: household([
      received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-a"),
      received("2024-01-05", "150.00", "Equity:Contributions:Members", "from-b"),
    ]),
  };

  it("give the household's side each member's journal before the account, and a member's side the account alone", async () => {
    const fromHousehold = (await runSet(sources, "household")).use(journalReferencesKey);
    expect(fromHousehold.pairs.map(({ remoteAccount }) => remoteAccount)).toEqual([
      "member-a:Assets:Shared:Household",
      "member-b:Assets:Shared:Household",
    ]);
    const memberA = (await runSet(sources, "member-a")).use(journalReferencesKey);
    expect(memberA.pairs.map(({ remoteAccount }) => remoteAccount)).toEqual([
      "Equity:Contributions:Members",
    ]);
  });

  it("keep the two members apart in the household's balance", async () => {
    const result = await runSet(sources, "household");
    const summary = summariseBalances(
      result.use(journalTablesKey),
      {
        tree: result.use(accountTreeKey),
        balanced: result.use(balancedAmountsKey),
        postings: result.use(journalReferencesKey),
      },
      balanceQuery(),
    );
    expect(
      summary.accounts.map(({ account, amounts }) => [
        account,
        amounts.map(
          (amount) => `${String(amount.quantity)}e-${String(amount.scale)} ${amount.commodity}`,
        ),
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["Equity:Contributions:Members:@:member-a:Assets:Shared:Household", ["-20000e-2 USD"]],
        ["Equity:Contributions:Members:@:member-b:Assets:Shared:Household", ["-15000e-2 USD"]],
      ]),
    );
  });
});

describe("the household's register with two members of one account name", () => {
  it("keeps each member's journal when it shortens the resolved account", async () => {
    const withRegister = createHost({
      plugins: [
        commoditiesPlugin,
        accountsPlugin,
        balancingPlugin,
        pricesPlugin,
        tagsPlugin,
        uuidPlugin,
        journalReferencesPlugin,
        registerPlugin,
      ],
    });
    const sources = {
      "member-a": member({ entries: [contribution("2024-01-05", "200.00", "from-a")] }),
      "member-b": member({ entries: [contribution("2024-01-05", "150.00", "from-b")] }),
      household: household([
        received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-a"),
        received("2024-01-05", "150.00", "Equity:Contributions:Members", "from-b"),
      ]),
    };
    const result = await withRegister.run(
      journalSetOf(
        new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
        "household",
      ),
    );
    const lines = result.report("register", ["Contributions"]).text.split("\n");
    expect(lines.filter((line) => line.includes("..:@:member-a:"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("..:@:member-b:"))).toHaveLength(1);
  });
});

describe("a remote account the other journal does not have", () => {
  it("is reported on the declaration when the named journal is loaded", async () => {
    const sources = {
      "member-a": member({ remote: "Equity:Contributions:Elsewhere" }),
      household: household(),
    };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([
      "member-a: missing-remote-account",
      "member-a: unpaired-journal-posting",
    ]);
    expect(messagesOf(result.diagnostics, "missing-remote-account")).toEqual([
      'Journal "household" has no account "Equity:Contributions:Elsewhere" or below it. Check the remote tag for a typo, or declare the account there.',
    ]);
    const [missing] = result.diagnostics;
    expect(missing?.span.start).toBe(member().indexOf("account Assets:Shared:Household"));
  });

  it("finds an account the other journal only declares, or only posts to below it", async () => {
    const declaredOnly = {
      "member-a": member({ remote: "Equity:Other", entries: [] }),
      household: household([]),
    };
    expect(codes((await runSet(declaredOnly, "member-a")).diagnostics)).toEqual([]);
    const usedBelow = {
      "member-a": member({ remote: "Income:Gifts", entries: [] }),
      household: household([received("2024-01-05", "200.00", "Income:Gifts:Members")]),
    };
    expect(codes((await runSet(usedBelow, "member-a")).diagnostics)).toEqual([]);
  });

  it("is not reported when the named journal is not loaded", async () => {
    const result = await runSet(
      { "member-a": member({ remote: "Equity:Contributions:Elsewhere" }) },
      "member-a",
    );
    expect(codes(result.diagnostics)).toEqual(["member-a: unknown-journal"]);
  });
});

/** The household pointing back at member-a from its own contributions account. */
function householdPointingBack(account = "Equity:Contributions:Members"): string {
  return [
    "account Assets:Pool:Cash",
    "account Equity:Contributions:Members",
    ...(account === "Equity:Contributions:Members" ? [] : [`account ${account}`]),
    "    ; journal: member-a",
    "",
    received("2024-01-05", "200.00", account),
  ].join("\n");
}

describe("a remote account on a reference the other journal returns", () => {
  it("pairs as before when the returned posting is under the remote account", async () => {
    const sources = { "member-a": member(), household: householdPointingBack() };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
    expect(await pairsFrom(sources, "household")).toEqual([
      "Contribution received Equity:Contributions:Members -> member-a: Contribution to household Assets:Shared:Household",
    ]);
  });

  it("reports a mismatch on both sides, and pairs nothing, when it is not", async () => {
    const sources = { "member-a": member(), household: householdPointingBack("Equity:Other") };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([
      "member-a: remote-mismatch",
      "household: remote-mismatch",
    ]);
    expect(messagesOf(result.diagnostics, "remote-mismatch")).toEqual([
      'The posting in journal "household" on 2024-01-05 that fits this one is to "Equity:Other", which is not under this reference\'s remote account "Equity:Contributions:Members". Change the remote tag, or the account of that posting.',
      'The posting in journal "member-a" on 2024-01-05 that fits this one names the remote account "Equity:Contributions:Members", which this posting\'s account "Equity:Other" is not under. Change that remote tag, or this posting\'s account.',
    ]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(await pairsFrom(sources, "household")).toEqual([]);
  });
});

describe("remote tag checks", () => {
  it("reports a remote tag on a declaration without a journal tag", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared:Household",
      "    ; remote: Equity:Contributions:Members",
      "",
    ].join("\n");
    const result = await runSet({ "member-a": memberA, household: household() }, "member-a");
    expect(codes(result.diagnostics)).toEqual(["member-a: remote-without-journal"]);
    expect(messagesOf(result.diagnostics, "remote-without-journal")).toEqual([
      'The remote tag here does nothing, because this account has no journal tag. Add a "; journal: <name>" line naming the other journal, or remove the remote tag.',
    ]);
  });

  it("reports a remote tag on a repeated declaration, which the first one shadows", async () => {
    const memberA = [
      "account Assets:Shared:Household",
      "    ; journal: household",
      "account Assets:Shared:Household",
      "    ; remote: Equity:Contributions:Members",
      "",
    ].join("\n");
    const result = await runSet({ "member-a": memberA, household: household() }, "member-a");
    expect(codes(result.diagnostics)).toEqual(["member-a: shadowed-journal-tag"]);
    expect(messagesOf(result.diagnostics, "shadowed-journal-tag")).toEqual([
      "The remote tag here has no effect because the account was already declared on line 1. Move the tag to that declaration.",
    ]);
  });
});

describe("the pairs agree from every journal of the set", () => {
  it("gives each journal's service the same pairs, seen from its own side", async () => {
    const sources = {
      "member-a": member({ entries: [contribution("2024-01-05", "200.00", "from-a")] }),
      "member-b": member({
        entries: [
          contribution("2024-01-05", "200.00", "from-b"),
          contribution("2024-02-05", "50.00"),
        ],
      }),
      household: household([
        received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-a"),
        received("2024-01-05", "200.00", "Equity:Contributions:Members", "from-b"),
        received("2024-02-05", "50.00"),
      ]),
    };
    const seen = new Map<string, readonly string[]>();
    for (const focus of Object.keys(sources)) {
      seen.set(focus, await pairsFrom(sources, focus));
    }
    expect(seen.get("household")).toHaveLength(3);
    expect(seen.get("member-a")).toHaveLength(1);
    expect(seen.get("member-b")).toHaveLength(2);
  });
});

describe("the one-sided conformance fixtures", () => {
  const directory = join(import.meta.dirname, "../../conformance/fixtures/one-sided");
  const sources = {
    member: readFileSync(join(directory, "member.journal"), "utf8"),
    household: readFileSync(join(directory, "household.journal"), "utf8"),
  };

  it("pair the member's two contributions from both sides, and nothing is reported", async () => {
    const result = await runSet(sources, "member");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Household contribution Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
      "Household contribution Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
    expect(await pairsFrom(sources, "household")).toEqual([
      "Contribution received Equity:Contributions:Members -> member: Household contribution Assets:Shared:Household",
      "Contribution received Equity:Contributions:Members -> member: Household contribution Assets:Shared:Household",
    ]);
  });
});

describe("references whose remote accounts do not reach", () => {
  it("does not inherit a remote account past a nearer declaration with a journal tag and none", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared",
      "    ; journal: household",
      "    ; remote: Equity:Other",
      "account Assets:Shared:Household",
      "    ; journal: household",
      "",
      contribution("2024-01-05", "200.00"),
    ].join("\n");
    const sources = {
      "member-a": memberA,
      household: household([received("2024-01-05", "200.00", "Equity:Other")]),
    };
    const result = await runSet(sources, "member-a");
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
  });

  it("reports a posting unpaired, not mismatched, when the posting that points back is another's pair", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared:Household",
      "    ; journal: household",
      "    ; remote: Equity:Contributions:Members",
      "account Assets:Shared:Other",
      "    ; journal: household",
      "    ; remote: Equity:Other",
      "",
      contribution("2024-01-05", "200.00"),
      "2024-01-05 Contribution elsewhere",
      "    Assets:Shared:Other    200.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const sources = {
      "member-a": memberA,
      household: `account Equity:Other\n${householdPointingBack()}`,
    };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual(["member-a: unpaired-journal-posting"]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Contributions:Members",
    ]);
  });

  it("reports a posting unpaired, not mismatched, when two postings that point back both miss its remote account", async () => {
    const pointing = [
      "account Assets:Pool:Cash",
      "account Equity:Contributions:Members",
      "account Equity:Other",
      "    ; journal: member-a",
      "",
      received("2024-01-05", "200.00", "Equity:Other"),
      received("2024-01-05", "200.00", "Equity:Other"),
    ].join("\n");
    const result = await runSet({ "member-a": member(), household: pointing }, "member-a");
    expect(codes(result.diagnostics)).toEqual([
      "member-a: unpaired-journal-posting",
      "household: remote-mismatch",
      "household: remote-mismatch",
    ]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([]);
  });
});

describe("claimants of one amount that remote accounts tell apart", () => {
  it("pairs each sub-account with the posting whose remote account holds it", async () => {
    const memberA = [
      "account Assets:Bank:Checking",
      "account Assets:Shared",
      "    ; journal: household",
      "    ; remote: Equity:Members",
      "",
      "2024-01-05 Share A",
      "    Assets:Shared:A    25.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-01-05 Share B",
      "    Assets:Shared:B    25.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const householdSource = [
      "account Assets:Pool:Cash",
      "account Equity:Members:ForA",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared:A",
      "account Equity:Members:ForB",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared:B",
      "",
      received("2024-01-05", "25.00", "Equity:Members:ForA"),
      received("2024-01-05", "25.00", "Equity:Members:ForB"),
    ].join("\n");
    const sources = { "member-a": memberA, household: householdSource };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Share A Assets:Shared:A -> household: Contribution received Equity:Members:ForA",
      "Share B Assets:Shared:B -> household: Contribution received Equity:Members:ForB",
    ]);
  });
});

describe("a bucket that holds both kinds of counterpart", () => {
  it("does not offer a plain posting to a reference without a remote account", async () => {
    // member-b's remote account makes the household's plain postings targets of the set.
    const householdSource = [
      "account Assets:Pool:Cash",
      "account Equity:Contributions:Members",
      "account Equity:Members:ForA",
      "    ; journal: member-a",
      "    ; remote: Assets:Shared:Household",
      "",
      received("2024-01-05", "200.00", "Equity:Members:ForA"),
      received("2024-01-05", "200.00", "Equity:Contributions:Members"),
      received("2024-01-06", "50.00", "Equity:Contributions:Members"),
    ].join("\n");
    const sources = {
      "member-a": member({ remote: null }),
      "member-b": member({ entries: [contribution("2024-01-06", "50.00")] }),
      household: householdSource,
    };
    const result = await runSet(sources, "member-a");
    expect(codes(result.diagnostics)).toEqual([]);
    expect(pairsOf(result.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Members:ForA",
    ]);
  });

  it("names the earliest claimant of the other journal, whichever remote account it claims through", async () => {
    const memberB = [
      "account Assets:Bank:Checking",
      "account Assets:Shared:One",
      "    ; journal: household",
      "    ; remote: Equity:Contributions",
      "account Assets:Shared:Two",
      "    ; journal: household",
      "    ; remote: Equity:Contributions:Members",
      "",
      "2024-01-05 First claim",
      "    Assets:Shared:One    200.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-01-05 Second claim",
      "    Assets:Shared:Two    200.00 USD",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const sources = { "member-a": member(), "member-b": memberB, household: household() };
    const result = await runSet(sources, "member-a");
    const householdLine = lineOfText(household(), "2024-01-05 Contribution received") + 2;
    const firstLine = lineOfText(memberB, "    Assets:Shared:One    200.00 USD");
    expect(messagesOf(result.diagnostics, "claimed-twice")[0]).toBe(
      `This posting and a posting in journal "member-b" on line ${String(firstLine)} both fit the same posting in journal "household" on line ${String(householdLine)}, so neither is paired. Give each pair its own "link" tag.`,
    );
  });
});

describe("two identical claims of one journal", () => {
  it("name the earlier of them in the other claimant's claimed-twice", async () => {
    const memberB = member({
      entries: [contribution("2024-01-05", "200.00"), contribution("2024-01-05", "200.00")],
    });
    const sources = { "member-a": member(), "member-b": memberB, household: household() };
    const result = await runSet(sources, "member-a");
    const householdLine = lineOfText(household(), "2024-01-05 Contribution received") + 2;
    const earlierLine = lineOfText(memberB, "    Assets:Shared:Household    200.00 USD");
    expect(messagesOf(result.diagnostics, "claimed-twice")[0]).toBe(
      `This posting and a posting in journal "member-b" on line ${String(earlierLine)} both fit the same posting in journal "household" on line ${String(householdLine)}, so neither is paired. Give each pair its own "link" tag.`,
    );
  });
});

describe("a journal that names itself", () => {
  it("takes no part in pairing, with or without a remote account", async () => {
    const householdSource = [
      "account Assets:Pool:Cash",
      "account Equity:Members",
      "account Assets:Self",
      "    ; journal: household",
      "    ; remote: Equity:Members",
      "account Assets:Loop",
      "    ; journal: household",
      "",
      received("2024-01-05", "200.00", "Equity:Members"),
      "2024-01-05 To itself",
      "    Assets:Self    200.00 USD",
      "    Assets:Pool:Cash",
      "",
      "2024-01-06 Round trip",
      "    Assets:Loop    7.00 USD",
      "    Assets:Loop    -7.00 USD",
      "",
    ].join("\n");
    const sources = {
      "member-a": member({ remote: "Equity:Members" }),
      household: householdSource,
    };
    const fromMember = await runSet(sources, "member-a");
    expect(codes(fromMember.diagnostics)).toEqual([
      "household: self-reference",
      "household: self-reference",
    ]);
    expect(pairsOf(fromMember.use(journalReferencesKey))).toEqual([
      "Contribution to household Assets:Shared:Household -> household: Contribution received Equity:Members",
    ]);
    expect(await pairsFrom(sources, "household")).toEqual([
      "Contribution received Equity:Members -> member-a: Contribution to household Assets:Shared:Household",
    ]);
  });
});

/** How many of each diagnostic code, as `journal: code`. */
function countsOf(diagnostics: readonly JournalSpanIssue[]): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const found of codes(diagnostics)) {
    counts[found] = (counts[found] ?? 0) + 1;
  }
  return counts;
}

/** Eighty members of one household, each with fifty contributions of its own amounts. */
function members(oneSided: boolean): Sources {
  const count = 80;
  const each = 50;
  const sources: Record<string, string> = {};
  const declarations: string[] = ["account Assets:Pool:Cash"];
  const counterparts: string[] = [];
  for (let at = 0; at < count; at += 1) {
    const name = `member-${String(at)}`;
    const own = oneSided ? "Equity:Contributions:Members" : `Equity:Contributions:${name}`;
    if (!oneSided) {
      declarations.push(`account ${own}`, `    ; journal: ${name}`);
    }
    const contributions: string[] = [];
    for (let index = 0; index < each; index += 1) {
      const amount = `${String(at * each + index + 1)}.00`;
      contributions.push(contribution("2024-01-05", amount));
      counterparts.push(
        [
          "2024-01-05 Contribution received",
          `    Assets:Pool:Cash    ${amount} USD`,
          `    ${own}    -${amount} USD`,
          "",
        ].join("\n"),
      );
    }
    sources[name] = member({
      remote: oneSided ? "Equity:Contributions:Members" : null,
      entries: contributions,
    });
  }
  if (oneSided) {
    declarations.push("account Equity:Contributions:Members");
  }
  sources.household = [...declarations, "", ...counterparts].join("\n");
  return sources;
}

describe("one-sided pairing at scale", () => {
  it("reports every tie among thirty-two thousand identical one-sided postings and plain counterparts", async () => {
    const count = 32000;
    const entries = Array.from({ length: count }, () => contribution("2024-01-05", "1.00"));
    const counterparts = Array.from({ length: count }, () => received("2024-01-05", "1.00"));
    const result = await runSet(
      { "member-a": member({ entries }), household: household(counterparts) },
      "member-a",
    );
    expect(result.diagnostics).toHaveLength(count);
    expect(
      result.diagnostics.every(
        (diagnostic) => diagnostic.code === "journal-references/ambiguous-journal-posting",
      ),
    ).toBe(true);
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
    expect(result.useIn("household", journalReferencesKey).pairs).toEqual([]);
  });

  // Every claimant of one amount on one date, so a step taken once per claimant over the whole
  // bucket would be quadratic and outlast the test's time limit.
  const thirtyTwoThousand = 32000;

  function identicalSet(
    memberDeclaration: readonly string[],
    householdDeclaration: readonly string[],
    memberAccount: (at: number) => string,
  ): Sources {
    const memberEntries = Array.from({ length: thirtyTwoThousand }, (_, at) =>
      [
        "2024-01-05 Contribution",
        `    ${memberAccount(at)}    1.00 EUR`,
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    const householdEntries = Array.from({ length: thirtyTwoThousand }, () =>
      received("2024-01-05", "1.00", "Equity:Members").replaceAll("USD", "EUR"),
    );
    return {
      "member-a": ["account Assets:Bank:Checking", ...memberDeclaration, "", ...memberEntries].join(
        "\n",
      ),
      household: [
        "account Assets:Pool:Cash",
        ...householdDeclaration,
        "",
        ...householdEntries,
      ].join("\n"),
    };
  }

  it("reports every tie among thirty-two thousand one-sided claims to distinct sub-accounts", async () => {
    const sources = identicalSet(
      [
        "account Assets:Shared:Household",
        "    ; journal: household",
        "    ; remote: Equity:Members",
      ],
      ["account Equity:Members"],
      (at) => `Assets:Shared:Household:S${String(at)}`,
    );
    const result = await runSet(sources, "household");
    expect(countsOf(result.diagnostics)).toEqual({
      "member-a: ambiguous-journal-posting": thirtyTwoThousand,
    });
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
  });

  it("reports every tie among thirty-two thousand two-sided postings, one side with a remote account", async () => {
    const sources = identicalSet(
      ["account Assets:Shared:Household", "    ; journal: household"],
      [
        "account Equity:Members",
        "    ; journal: member-a",
        "    ; remote: Assets:Shared:Household",
      ],
      () => "Assets:Shared:Household",
    );
    const result = await runSet(sources, "household");
    expect(countsOf(result.diagnostics)).toEqual({
      "member-a: ambiguous-journal-posting": thirtyTwoThousand,
      "household: ambiguous-journal-posting": thirtyTwoThousand,
    });
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
  });

  it("reports thirty-two thousand postings that point back outside a remote account unpaired, not mismatched", async () => {
    const sources = identicalSet(
      [
        "account Assets:Shared:Household",
        "    ; journal: household",
        "    ; remote: Equity:Elsewhere",
      ],
      ["account Equity:Members", "    ; journal: member-a"],
      () => "Assets:Shared:Household",
    );
    const result = await runSet(sources, "household");
    expect(countsOf(result.diagnostics)).toEqual({
      "member-a: missing-remote-account": 1,
      "member-a: unpaired-journal-posting": thirtyTwoThousand,
      "household: unpaired-journal-posting": thirtyTwoThousand,
    });
    expect(result.use(journalReferencesKey).pairs).toEqual([]);
  });

  for (const oneSided of [false, true]) {
    it(`pairs four thousand contributions of eighty members with the household, ${oneSided ? "one-sided" : "two-sided"}`, async () => {
      const sources = members(oneSided);
      const result = await runSet(sources, "household");
      expect(result.diagnostics).toEqual([]);
      expect(result.use(journalReferencesKey).pairs).toHaveLength(4000);
      expect(result.useIn("member-79", journalReferencesKey).pairs).toHaveLength(50);
    });
  }
});

import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { anyPayee } from "../account-pattern/account-pattern.js";
import { createPostingNames, selectedPostings } from "./report-selection.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

// Two journals that name each other, written at the same offsets, so their posting rows match.
const mirrored = (other: string, sign: string): string =>
  [
    "account Assets:Link:One",
    `    ; journal: ${other}`,
    "",
    "2026-01-10 Transfer",
    `    Assets:Link:One  ${sign}100.00 SGD`,
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

const everything = {
  span: { begin: undefined, end: undefined },
  payees: anyPayee,
  accounts: () => true,
};

describe("createPostingNames", () => {
  it("resolves only postings of its own tables, whichever journal's pairs it is given", async () => {
    const result = await createHost({
      plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
    }).run(
      journalSetOf(
        new Map([
          ["alpha", parse(mirrored("bravo", " "))],
          ["bravo", parse(mirrored("alpha", "-"))],
        ]),
      ),
    );
    const tables = result.useIn("alpha", journalTablesKey);
    const tree = result.useIn("alpha", accountTreeKey);
    const accountsOf = (journal: string): readonly string[] =>
      selectedPostings(
        createPostingNames(tables, tree, result.useIn(journal, journalReferencesKey)),
        everything,
      ).map(({ name }) => name.account);
    expect(accountsOf("alpha")).toEqual([
      "Assets:Link:One:@:Assets:Link:One",
      "Assets:Bank:Checking",
    ]);
    // Bravo's pairs hold bravo's rows, which alpha's rows would match by number alone.
    expect(accountsOf("bravo")).toEqual(["Assets:Link:One", "Assets:Bank:Checking"]);
  });
});

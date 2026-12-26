import { createHost, parse } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "./register.js";

const shared = "Assets:Shared:Household";
const contributed = "Equity:Contributions:Personal";

const remoteAccounts = new Map([
  ["contribution", contributed],
  ["groceries", "Expenses:Household:Groceries:WeeklyShopping"],
  ["supermarket", "Expenses:Food:SupermarketRunsEveryWeek"],
  ["gift", "Gift"],
]);

/** A posting line followed by the metadata line that links it to a remote account. */
function linked(account: string, amount: string, link: string): readonly string[] {
  return [`  ${account}  ${amount}`, `    ; link: ${link}`];
}

const source = [
  "2024-01-05 Contribution",
  ...linked(shared, "100 SGD", "contribution"),
  "  Assets:Bank:Checking  -100 SGD",
  "",
  "2024-01-06 Deposit",
  `  ${shared}  30 SGD`,
  "  Assets:Bank:Checking  -30 SGD",
  "",
].join("\n");

async function registerOf(text: string, args: readonly string[]): Promise<string> {
  const parsed = parse(text);
  const result = await createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(remoteAccounts),
      pricesPlugin,
      tagsPlugin,
      uuidPlugin,
      registerPlugin,
    ],
  }).run(journalSetOf(parsed));
  return result.report("register", args).text;
}

function lines(text: string): readonly string[] {
  return text.split("\n").filter((line) => line !== "");
}

describe("register with resolved journal postings", () => {
  it("shows the displayed name in the account column and leaves unresolved postings alone", async () => {
    expect(await registerOf(source, [])).toBe(
      [
        "2024-01-05 Contribution         ..:@:ibutions:Personal      100 SGD      100 SGD",
        "                                Assets:Bank:Checking       -100 SGD            0",
        "2024-01-06 Deposit              Asset:Shared:Household       30 SGD       30 SGD",
        "                                Assets:Bank:Checking        -30 SGD            0",
        "",
      ].join("\n"),
    );
  });

  it("matches account patterns against the displayed name", async () => {
    const found = await registerOf(source, [":@:Equity"]);
    expect(lines(found)).toHaveLength(1);
    expect(found).toContain("100 SGD");
  });

  it("does not match the remote part when the posting is unresolved", async () => {
    expect(await registerOf(source.replace("; link: contribution", "; note"), [":@:Equity"])).toBe(
      "",
    );
  });

  it("still matches the local part of a resolved posting", async () => {
    expect(lines(await registerOf(source, ["Household"]))).toHaveLength(2);
  });

  it("matches a sub-account by its own name followed by the remote account", async () => {
    const found = await registerOf(
      [
        "2024-01-05 Contribution",
        ...linked(`${shared}:Savings`, "100 SGD", "contribution"),
        "  Equity:Opening  -100 SGD",
        "",
      ].join("\n"),
      ["Savings:@:Equity"],
    );
    expect(lines(found)).toHaveLength(1);
  });

  it("shows the sub-account name in front of the marker", async () => {
    expect(
      await registerOf(
        [
          "2024-01-05 Gift",
          ...linked(`${shared}:Savings`, "100 SGD", "gift"),
          "  Equity:Opening  -100 SGD",
          "",
        ].join("\n"),
        ["Savings:@:Gift"],
      ),
    ).toBe("2024-01-05 Gift                 As:Sh:Ho:Saving:@:Gift      100 SGD      100 SGD\n");
  });

  it("shows only the rows of the remote account a pattern names, among several under one local account", async () => {
    const found = await registerOf(
      [
        "2024-01-05 Contribution",
        ...linked(shared, "100 SGD", "contribution"),
        "  Equity:Opening  -100 SGD",
        "",
        "2024-01-06 Groceries",
        ...linked(shared, "-40 SGD", "groceries"),
        "  Equity:Opening  40 SGD",
        "",
      ].join("\n"),
      [":@:Expenses"],
    );
    expect(found).toBe(
      "2024-01-06 Groceries            ..:@:es:WeeklyShopping      -40 SGD      -40 SGD\n",
    );
  });

  it("shows the reported name of a local account with an empty segment", async () => {
    const found = await registerOf(
      [
        "2024-01-05 Gift",
        ...linked("Assets::Pool", "100 SGD", "gift"),
        "  Equity:Opening  -100 SGD",
        "",
      ].join("\n"),
      ["Pool:@:Gift"],
    );
    expect(found).toBe(
      "2024-01-05 Gift                 Assets:Pool:@:Gift          100 SGD      100 SGD\n",
    );
  });
});

describe("register with a resolved account too wide for its column", () => {
  it("keeps the row marked as resolved with the tail of a long remote account", async () => {
    expect(
      await registerOf(
        [
          "2024-01-05 Groceries",
          ...linked(shared, "-40 SGD", "groceries"),
          "  Equity:Opening  40 SGD",
          "",
          "2024-01-06 Supermarket",
          ...linked(shared, "-10 SGD", "supermarket"),
          "  Equity:Opening  10 SGD",
          "",
        ].join("\n"),
        [":@:Expenses"],
      ),
    ).toBe(
      [
        "2024-01-05 Groceries            ..:@:es:WeeklyShopping      -40 SGD      -40 SGD",
        "2024-01-06 Supermarket          ..:@:rketRunsEveryWeek      -10 SGD      -50 SGD",
        "",
      ].join("\n"),
    );
  });
});

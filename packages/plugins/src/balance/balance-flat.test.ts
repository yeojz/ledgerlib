import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { balancePlugin } from "./balance.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

const journals = {
  parents: [
    "2024-01-02 Example Employer",
    "    Assets:Bank              1,000.00 USD",
    "    Income:Salary",
    "",
    "2024-01-03 Move to checking",
    "    Assets:Bank:Checking       400.00 USD",
    "    Assets:Bank",
    "",
    "2024-01-04 Move to savings",
    "    Assets:Bank:Savings        100.00 USD",
    "    Assets:Bank",
    "",
    "2024-01-05 Example Grocer",
    "    Expenses:Food:Groceries     20.00 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-01-06 Example Cafe",
    "    Expenses:Food:Dining        30.00 USD",
    "    Expenses:Food:Dining:Tips    5.00 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-01-07 Example Refund",
    "    Assets:Cash                 10.00 USD",
    "    Expenses:Food              -10.00 USD",
    "",
  ].join("\n"),
  names: [
    "2024-01-02 Opening",
    "    Assets:Bank              100.00 USD",
    "    Assets:Bank:Checking    -100.00 USD",
    "",
    "2024-01-03 Example Wallet",
    "    Assets:Cash               50.00 USD",
    "    Assets:Cash              -50.00 USD",
    "    Assets:Cash:Wallet        40.00 USD",
    "    Assets-Old                40.00 USD",
    "    Equity:Opening",
    "",
    "2024-01-04 Example Shop",
    "    Expenses:B                10.00 USD",
    "    Expenses:A                10.00 USD",
    "    Expenses:C                10.00 EUR",
    "    Assets:Bank:Checking     -20.00 USD",
    "    Assets:Bank:Checking     -10.00 EUR",
    "",
  ].join("\n"),
  zeroParent: [
    "2024-01-02 Opening",
    "    Assets:Bank              100.00 USD",
    "    Assets:Bank:Checking    -100.00 USD",
    "",
    "2024-01-03 Example Employer",
    "    Assets:Cash               30.00 USD",
    "    Income:Salary",
    "",
  ].join("\n"),
} as const;

const balance = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await host.run(journalSetOf(parse(journals[journal])))).report("balance", args);

const textOf = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await balance(journal, args)).text;

// Expected text is the output of ledger 3.4.1 `bal` with the same options on the same journal.
describe("balance --flat", () => {
  it("lists each account with postings of its own by its full name, its total rolled up", async () => {
    expect(await textOf("parents", ["--flat"])).toBe(
      [
        "          945.00 USD  Assets:Bank",
        "          345.00 USD  Assets:Bank:Checking",
        "          100.00 USD  Assets:Bank:Savings",
        "           10.00 USD  Assets:Cash",
        "           45.00 USD  Expenses:Food",
        "           35.00 USD  Expenses:Food:Dining",
        "            5.00 USD  Expenses:Food:Dining:Tips",
        "           20.00 USD  Expenses:Food:Groceries",
        "       -1,000.00 USD  Income:Salary",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("leaves out an account with postings of its own whose rolled-up total is zero", async () => {
    expect(await textOf("zeroParent", ["--flat"])).toBe(
      [
        "         -100.00 USD  Assets:Bank:Checking",
        "           30.00 USD  Assets:Cash",
        "          -30.00 USD  Income:Salary",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("keeps the tree's order, one line per commodity, with an account whose own postings cancel", async () => {
    expect(await textOf("names", ["--flat"])).toBe(
      [
        "          -10.00 EUR",
        "          -20.00 USD  Assets:Bank",
        "          -10.00 EUR",
        "         -120.00 USD  Assets:Bank:Checking",
        "           40.00 USD  Assets:Cash",
        "           40.00 USD  Assets:Cash:Wallet",
        "           40.00 USD  Assets-Old",
        "          -80.00 USD  Equity:Opening",
        "           10.00 USD  Expenses:A",
        "           10.00 USD  Expenses:B",
        "           10.00 EUR  Expenses:C",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("sorts the whole list by total, not each level", async () => {
    expect(await textOf("parents", ["--flat", "-S", "-total"])).toBe(
      [
        "          945.00 USD  Assets:Bank",
        "          345.00 USD  Assets:Bank:Checking",
        "          100.00 USD  Assets:Bank:Savings",
        "           45.00 USD  Expenses:Food",
        "           35.00 USD  Expenses:Food:Dining",
        "           20.00 USD  Expenses:Food:Groceries",
        "           10.00 USD  Assets:Cash",
        "            5.00 USD  Expenses:Food:Dining:Tips",
        "       -1,000.00 USD  Income:Salary",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("sorts by the full account name as text", async () => {
    expect(await textOf("names", ["--flat", "-S", "account"])).toBe(
      [
        "           40.00 USD  Assets-Old",
        "          -10.00 EUR",
        "          -20.00 USD  Assets:Bank",
        "          -10.00 EUR",
        "         -120.00 USD  Assets:Bank:Checking",
        "           40.00 USD  Assets:Cash",
        "           40.00 USD  Assets:Cash:Wallet",
        "          -80.00 USD  Equity:Opening",
        "           10.00 USD  Expenses:A",
        "           10.00 USD  Expenses:B",
        "           10.00 EUR  Expenses:C",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("sorts by the full account name descending", async () => {
    expect(await textOf("parents", ["--flat", "-S", "-account"])).toBe(
      [
        "       -1,000.00 USD  Income:Salary",
        "           20.00 USD  Expenses:Food:Groceries",
        "            5.00 USD  Expenses:Food:Dining:Tips",
        "           35.00 USD  Expenses:Food:Dining",
        "           45.00 USD  Expenses:Food",
        "           10.00 USD  Assets:Cash",
        "          100.00 USD  Assets:Bank:Savings",
        "          345.00 USD  Assets:Bank:Checking",
        "          945.00 USD  Assets:Bank",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("keeps the journal's order for totals that tie", async () => {
    expect(await textOf("zeroParent", ["--flat", "-S", "-total"])).toBe(
      [
        "           30.00 USD  Assets:Cash",
        "          -30.00 USD  Income:Salary",
        "         -100.00 USD  Assets:Bank:Checking",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("lists only the matching accounts, not the parent an account pattern leaves out", async () => {
    expect(await textOf("parents", ["--flat", "--", "Dining"])).toBe(
      [
        "           35.00 USD  Expenses:Food:Dining",
        "            5.00 USD  Expenses:Food:Dining:Tips",
        "--------------------",
        "           35.00 USD",
        "",
      ].join("\n"),
    );
  });

  it("selects every posting of a matching payee", async () => {
    expect(await textOf("parents", ["--flat", "--", "@Cafe"])).toBe(
      [
        "          -35.00 USD  Assets:Bank:Checking",
        "           35.00 USD  Expenses:Food:Dining",
        "            5.00 USD  Expenses:Food:Dining:Tips",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("reads the postings of a period", async () => {
    expect(await textOf("names", ["--flat", "-b", "2024-01-04"])).toBe(
      [
        "          -10.00 EUR",
        "          -20.00 USD  Assets:Bank:Checking",
        "           10.00 USD  Expenses:A",
        "           10.00 USD  Expenses:B",
        "           10.00 EUR  Expenses:C",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("prints a single line without the total", async () => {
    expect(await textOf("zeroParent", ["--flat", "--", "Bank"])).toBe(
      "         -100.00 USD  Assets:Bank:Checking\n",
    );
  });

  it("prints nothing when no account is listed", async () => {
    expect(await textOf("zeroParent", ["--flat", "-b", "2024-01-04"])).toBe("");
  });

  it("reads --flat given twice as once", async () => {
    expect(await textOf("parents", ["--flat", "--flat", "--", "Dining"])).toBe(
      await textOf("parents", ["--flat", "--", "Dining"]),
    );
  });

  it("gives each listed account a row with its full name at depth 0, then the total row", async () => {
    expect((await balance("parents", ["--flat", "--", "Bank"])).rows).toEqual([
      {
        kind: "account",
        account: "Assets:Bank",
        depth: 0,
        amounts: [{ commodity: "USD", quantity: "945.00" }],
      },
      {
        kind: "account",
        account: "Assets:Bank:Checking",
        depth: 0,
        amounts: [{ commodity: "USD", quantity: "345.00" }],
      },
      {
        kind: "account",
        account: "Assets:Bank:Savings",
        depth: 0,
        amounts: [{ commodity: "USD", quantity: "100.00" }],
      },
      { kind: "grand-total", amounts: [{ commodity: "USD", quantity: "945.00" }] },
    ]);
  });

  it("refuses --flat with --depth, which ledger reads by hiding the deeper accounts", async () => {
    const run = await host.run(journalSetOf(parse(journals.parents)));
    for (const args of [
      ["--flat", "--depth", "2"],
      ["--depth", "2", "--flat"],
    ]) {
      expect(() => run.report("balance", args)).toThrow(ReportArgsError);
      expect(() => run.report("balance", args)).toThrow(
        'The balance report takes "--flat" or "--depth", not both',
      );
    }
  });

  it.each([
    [["-S", "--flat"], "is not a sort key of the balance report"],
    [["--sort", "--flat", "--flat"], "is not a sort key of the balance report"],
    [["--depth", "--flat"], '"--depth" needs a whole number of 1 or more after it'],
    [["-b", "--flat"], '"-b" needs a date after it'],
    [["-X", "--flat", "--now", "2024-01-01"], '"-X" needs a commodity after it'],
    [["--now", "--flat"], '"--now" needs a date after it'],
  ])(
    "reads --flat after %j as that option's value, with that option's message",
    async (args, message) => {
      const run = await host.run(journalSetOf(parse(journals.parents)));
      expect(() => run.report("balance", args)).toThrow(message);
    },
  );

  it("reads a pattern after -- named --flat as a pattern", async () => {
    expect(await textOf("parents", ["--", "--flat"])).toBe("");
  });
});

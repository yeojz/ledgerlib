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
  a: "2024-01-05 Example Grocer\n    Expenses:Food:Groceries        USD 50.00\n    Assets:Bank:Checking\n\n2024-01-20 Example Cafe\n    Expenses:Food:Dining           USD 20.00\n    Assets:Bank:Checking\n\n2024-02-03 Example Grocer\n    Expenses:Food:Groceries        USD 40.00\n    Assets:Bank:Checking\n\n2024-02-15 Example Employer\n    Assets:Bank:Checking           USD 1000.00\n    Income:Salary\n\n2024-03-31 Example Rail\n    Expenses:Transport             USD 30.00\n    Assets:Bank:Checking\n\n2024-04-01 Example Grocer\n    Expenses:Food:Groceries        USD 60.00\n    Assets:Bank:Checking\n",
  b: "2024-01-05 Example Shop\n    Assets:Wallet                  EUR 10.00\n    Assets:Bank:Checking          USD -12.00\n    Equity:Exchange               EUR -10.00\n    Equity:Exchange                USD 12.00\n\n2024-01-09 Example Shop\n    Assets:Wallet                  EUR -10.00\n    Assets:Bank:Checking           EUR 10.00\n\n2024-02-10 Example Shop\n    Expenses:Food                  USD 5.00\n    Assets:Bank:Checking\n",
} as const;

const balance = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await host.run(journalSetOf(parse(journals[journal])))).report("balance", args);

// Expected text is the output of ledger 3.4.1 `bal` with the same options on the same journal.
describe("balance filters, depth and sort", () => {
  it("keeps postings on or after the begin date", async () => {
    expect((await balance("a", ["-b", "2024-02-01"])).text).toBe(
      "          USD 870.00  Assets:Bank:Checking\n          USD 130.00  Expenses\n          USD 100.00    Food:Groceries\n           USD 30.00    Transport\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("keeps postings before the end date", async () => {
    expect((await balance("a", ["-e", "2024-02-03"])).text).toBe(
      "          USD -70.00  Assets:Bank:Checking\n           USD 70.00  Expenses:Food\n           USD 20.00    Dining\n           USD 50.00    Groceries\n--------------------\n                   0\n",
    );
  });

  it("reads a period expression as its span", async () => {
    expect((await balance("a", ["-p", "2024/02"])).text).toBe(
      "          USD 960.00  Assets:Bank:Checking\n           USD 40.00  Expenses:Food:Groceries\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("lets begin replace the period's begin", async () => {
    expect((await balance("a", ["-p", "2024-02", "-b", "2024-01-01"])).text).toBe(
      "          USD 890.00  Assets:Bank:Checking\n          USD 110.00  Expenses:Food\n           USD 20.00    Dining\n           USD 90.00    Groceries\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("folds every account into its top level at depth 1", async () => {
    expect((await balance("a", ["--depth", "1"])).text).toBe(
      "          USD 800.00  Assets\n          USD 200.00  Expenses\n        USD -1000.00  Income\n--------------------\n                   0\n",
    );
  });

  it("folds accounts below the second level at depth 2", async () => {
    expect((await balance("a", ["--depth", "2"])).text).toBe(
      "          USD 800.00  Assets:Bank\n          USD 200.00  Expenses\n          USD 170.00    Food\n           USD 30.00    Transport\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("shows a matched account at its folded parent", async () => {
    expect((await balance("a", ["--depth", "1", "--", "Groceries"])).text).toBe(
      "          USD 150.00  Expenses\n",
    );
  });

  it("shows the accounts an account pattern matches, with their parents", async () => {
    expect((await balance("a", ["--", "Food"])).text).toBe(
      "          USD 170.00  Expenses:Food\n           USD 20.00    Dining\n          USD 150.00    Groceries\n--------------------\n          USD 170.00\n",
    );
  });

  it("moves every account of a transaction whose payee matches", async () => {
    expect((await balance("a", ["--", "@Grocer"])).text).toBe(
      "         USD -150.00  Assets:Bank:Checking\n          USD 150.00  Expenses:Food:Groceries\n--------------------\n                   0\n",
    );
  });

  it("narrows payees to matching accounts with and", async () => {
    expect((await balance("a", ["--", "Food", "and", "@Grocer"])).text).toBe(
      "          USD 150.00  Expenses:Food:Groceries\n",
    );
  });

  it("sorts siblings by total at every level", async () => {
    expect((await balance("a", ["-S", "total"])).text).toBe(
      "        USD -1000.00  Income:Salary\n          USD 200.00  Expenses\n           USD 30.00    Transport\n          USD 170.00    Food\n           USD 20.00      Dining\n          USD 150.00      Groceries\n          USD 800.00  Assets:Bank:Checking\n--------------------\n                   0\n",
    );
  });

  it("sorts siblings by descending total", async () => {
    expect((await balance("a", ["-S", "-total"])).text).toBe(
      "          USD 800.00  Assets:Bank:Checking\n          USD 200.00  Expenses\n          USD 170.00    Food\n          USD 150.00      Groceries\n           USD 20.00      Dining\n           USD 30.00    Transport\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("sorts by account as it does by default", async () => {
    expect((await balance("a", ["-S", "account"])).text).toBe(
      "          USD 800.00  Assets:Bank:Checking\n          USD 200.00  Expenses\n          USD 170.00    Food\n           USD 20.00      Dining\n          USD 150.00      Groceries\n           USD 30.00    Transport\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("sorts by descending account", async () => {
    expect((await balance("a", ["-S", "-account"])).text).toBe(
      "        USD -1000.00  Income:Salary\n          USD 200.00  Expenses\n           USD 30.00    Transport\n          USD 170.00    Food\n          USD 150.00      Groceries\n           USD 20.00      Dining\n          USD 800.00  Assets:Bank:Checking\n--------------------\n                   0\n",
    );
  });

  it("combines depth, sort and a period", async () => {
    expect((await balance("a", ["--depth", "2", "-S", "-total", "-p", "2024"])).text).toBe(
      "          USD 800.00  Assets:Bank\n          USD 200.00  Expenses\n          USD 170.00    Food\n           USD 30.00    Transport\n        USD -1000.00  Income:Salary\n--------------------\n                   0\n",
    );
  });

  it("gives each account shown and the total as rows", async () => {
    expect((await balance("a", ["--depth", "1", "-b", "2024-04-01"])).rows).toEqual([
      {
        kind: "account",
        account: "Assets",
        depth: 0,
        amounts: [{ commodity: "USD", quantity: "-60.00" }],
      },
      {
        kind: "account",
        account: "Expenses",
        depth: 0,
        amounts: [{ commodity: "USD", quantity: "60.00" }],
      },
      { kind: "grand-total", amounts: [] },
    ]);
  });

  it("folds a parent of 150000 child accounts at a depth", async () => {
    const count = 150_000;
    const lines = Array.from({ length: count }, (_, position) => `    Assets:S${position}  1 USD`);
    const source = [
      "2024-01-01 Example Opening",
      ...lines,
      `    Equity:Opening  -${count} USD`,
      "",
    ].join("\n");
    const run = await host.run(journalSetOf(parse(source)));
    expect(run.report("balance", ["--depth", "1"]).text).toBe(
      [
        "          150000 USD  Assets",
        "         -150000 USD  Equity",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  }, 30_000);

  it.each([
    [["-M"], "The balance report has no intervals"],
    [["-p", "monthly"], "The balance report has no intervals"],
    [["-S", "amount"], '"amount" is not a sort key of the balance report. Use total or account'],
    [["--", "Food", "@Grocer"], 'Put "and" between account patterns and payee patterns'],
  ])("refuses %j", async (args, message) => {
    const run = await host.run(journalSetOf(parse(journals.a)));
    expect(() => run.report("balance", args)).toThrow(ReportArgsError);
    expect(() => run.report("balance", args)).toThrow(message);
  });
});

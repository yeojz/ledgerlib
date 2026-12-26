import { createHost, parse } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { registerPlugin } from "./register.js";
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
    uuidPlugin,
    registerPlugin,
  ],
});

const journals = {
  a: "2024-01-05 Example Grocer\n    Expenses:Food:Groceries        USD 50.00\n    Assets:Bank:Checking\n\n2024-01-20 Example Cafe\n    Expenses:Food:Dining           USD 20.00\n    Assets:Bank:Checking\n\n2024-02-03 Example Grocer\n    Expenses:Food:Groceries        USD 40.00\n    Assets:Bank:Checking\n\n2024-02-15 Example Employer\n    Assets:Bank:Checking           USD 1000.00\n    Income:Salary\n\n2024-03-31 Example Rail\n    Expenses:Transport             USD 30.00\n    Assets:Bank:Checking\n\n2024-04-01 Example Grocer\n    Expenses:Food:Groceries        USD 60.00\n    Assets:Bank:Checking\n",
  b: "2024-01-05 Example Shop\n    Assets:Wallet                  EUR 10.00\n    Assets:Bank:Checking          USD -12.00\n    Equity:Exchange               EUR -10.00\n    Equity:Exchange                USD 12.00\n\n2024-01-09 Example Shop\n    Assets:Wallet                  EUR -10.00\n    Assets:Bank:Checking           EUR 10.00\n\n2024-02-10 Example Shop\n    Expenses:Food                  USD 5.00\n    Assets:Bank:Checking\n",
  d: "2024-01-05 Example Shop\n    Expenses:Zoo                   USD 1.00\n    Assets:Cash\n\n2024-02-05 Example Shop\n    Assets:Bank                    USD 2.00\n    Expenses:Apple                USD -2.00\n\n2024-02-06 Example Shop\n    Expenses:Zoo                   USD 3.00\n    Assets:Cash\n",
  m: "2024-01-05 Example Shop\n    Expenses:Food:Fruit            USD 1.00\n    Assets:Cash                    USD -4.00\n    Expenses:Food:Bread            USD 3.00\n\n2024-01-06 Example Shop\n    Expenses:Food:Fruit            EUR 2.00\n    Expenses:Food:Bread            USD 5.00\n    Assets:Cash                    EUR -2.00\n    Assets:Cash                    USD -5.00\n\n2024-01-07 Example Shop\n    Expenses:Food:Fruit            USD 2.00\n    Expenses:Food:Bread           USD -2.00\n",
  v: "P 2024-01-01 EUR USD 1.00\nP 2024-01-31 EUR USD 2.00\nP 2024-02-01 EUR USD 5.00\nP 2024-02-10 EUR USD 3.00\n\n2024-01-05 Example Shop\n    Expenses:Food                  EUR 10.00\n    Assets:Cash\n\n2024-01-25 Example Shop\n    Expenses:Food                  EUR 10.00\n    Assets:Cash\n\n2024-02-05 Example Shop\n    Expenses:Food                  EUR 10.00\n    Assets:Cash\n",
  fixated:
    "2024-01-05 Example Broker\n    Assets:Brokerage:Main          10 ACME {=USD 20.00}\n    Assets:Bank:Checking          USD -200.00\n\n2024-01-20 Example Broker\n    Assets:Brokerage:Main         -10 ACME {=USD 30.00}\n    Assets:Bank:Checking           USD 300.00\n\n2024-02-10 Example Broker\n    Assets:Brokerage:Main           1 ACME {=USD 25.00}\n    Assets:Bank:Checking           USD -25.00\n\n2024-03-05 Example Broker\n    Assets:Brokerage:Main           5 ACME {=USD 20.00} @ USD 20.00\n    Assets:Bank:Checking          USD -100.00\n    Assets:Brokerage:Side          -5 ACME {=USD 30.00} @ USD 30.00\n    Assets:Bank:Checking           USD 150.00\n\n2024-03-20 Example Broker\n    Assets:Brokerage:Side           2 ACME {=USD 10.00}\n    Assets:Bank:Checking           USD -20.00\n",
} as const;

const register = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await host.run(journalSetOf(parse(journals[journal])))).report("register", args);

// Expected text is the output of ledger 3.4.1 `reg -y %Y-%m-%d` with the same options on the same journal.
describe("register filters, periods, depth and sort", () => {
  it("keeps postings from the begin date to before the end date, the running total starting again", async () => {
    expect((await register("a", ["-b", "2024-02-03", "-e", "2024-03-31"])).text).toBe(
      "2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00    USD 40.00\n                                Assets:Bank:Checking     USD -40.00            0\n2024-02-15 Example Employer     Assets:Bank:Checking    USD 1000.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n",
    );
  });

  it("sums each account by month, in code-point order within the month", async () => {
    expect((await register("a", ["-M"])).text).toBe(
      "2024-01-01 - 2024-01-31         Assets:Bank:Checking     USD -70.00   USD -70.00\n                                Expenses:Food:Dining      USD 20.00   USD -50.00\n                                Expense:Food:Groceries    USD 50.00            0\n2024-02-01 - 2024-02-29         Assets:Bank:Checking     USD 960.00   USD 960.00\n                                Expense:Food:Groceries    USD 40.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n2024-03-01 - 2024-03-31         Assets:Bank:Checking     USD -30.00   USD -30.00\n                                Expenses:Transport        USD 30.00            0\n2024-04-01 - 2024-04-30         Assets:Bank:Checking     USD -60.00   USD -60.00\n                                Expense:Food:Groceries    USD 60.00            0\n",
    );
  });

  it("skips a month with no posting shown and runs the total across months", async () => {
    expect((await register("a", ["-M", "--", "Food"])).text).toBe(
      "2024-01-01 - 2024-01-31         Expenses:Food:Dining      USD 20.00    USD 20.00\n                                Expense:Food:Groceries    USD 50.00    USD 70.00\n2024-02-01 - 2024-02-29         Expense:Food:Groceries    USD 40.00   USD 110.00\n2024-04-01 - 2024-04-30         Expense:Food:Groceries    USD 60.00   USD 170.00\n",
    );
  });

  it("reads a period expression with an interval", async () => {
    expect((await register("a", ["-p", "quarterly", "--", "Food"])).text).toBe(
      "2024-01-01 - 2024-03-31         Expenses:Food:Dining      USD 20.00    USD 20.00\n                                Expense:Food:Groceries    USD 90.00   USD 110.00\n2024-04-01 - 2024-06-30         Expense:Food:Groceries    USD 60.00   USD 170.00\n",
    );
  });

  it("sums by week, starting on Sunday", async () => {
    expect((await register("a", ["-W"])).text).toBe(
      "2023-12-31 - 2024-01-06         Assets:Bank:Checking     USD -50.00   USD -50.00\n                                Expense:Food:Groceries    USD 50.00            0\n2024-01-14 - 2024-01-20         Assets:Bank:Checking     USD -20.00   USD -20.00\n                                Expenses:Food:Dining      USD 20.00            0\n2024-01-28 - 2024-02-03         Assets:Bank:Checking     USD -40.00   USD -40.00\n                                Expense:Food:Groceries    USD 40.00            0\n2024-02-11 - 2024-02-17         Assets:Bank:Checking    USD 1000.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n2024-03-31 - 2024-04-06         Assets:Bank:Checking     USD -90.00   USD -90.00\n                                Expense:Food:Groceries    USD 60.00   USD -30.00\n                                Expenses:Transport        USD 30.00            0\n",
    );
  });

  it("sums by year", async () => {
    expect((await register("a", ["-Y"])).text).toBe(
      "2024-01-01 - 2024-12-31         Assets:Bank:Checking     USD 800.00   USD 800.00\n                                Expenses:Food:Dining      USD 20.00   USD 820.00\n                                Expense:Food:Groceries   USD 150.00   USD 970.00\n                                Expenses:Transport        USD 30.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n",
    );
  });

  it("sums by day", async () => {
    expect((await register("a", ["-D", "--", "Food"])).text).toBe(
      "2024-01-05 - 2024-01-05         Expense:Food:Groceries    USD 50.00    USD 50.00\n2024-01-20 - 2024-01-20         Expenses:Food:Dining      USD 20.00    USD 70.00\n2024-02-03 - 2024-02-03         Expense:Food:Groceries    USD 40.00   USD 110.00\n2024-04-01 - 2024-04-01         Expense:Food:Groceries    USD 60.00   USD 170.00\n",
    );
  });

  it("shows a period's sum in several commodities on one row and hides an account that sums to zero", async () => {
    expect((await register("b", ["-M"])).text).toBe(
      "2024-01-01 - 2024-01-31         Assets:Bank:Checking      EUR 10.00\n                                                         USD -12.00    EUR 10.00\n                                                                      USD -12.00\n                                Equity:Exchange          EUR -10.00\n                                                          USD 12.00            0\n2024-02-01 - 2024-02-29         Assets:Bank:Checking      USD -5.00    USD -5.00\n                                Expenses:Food              USD 5.00            0\n",
    );
  });

  it("folds each posting into its account at the depth", async () => {
    expect((await register("a", ["--depth", "2"])).text).toBe(
      "2024-01-05 Example Grocer       Expenses:Food             USD 50.00    USD 50.00\n                                Assets:Bank              USD -50.00            0\n2024-01-20 Example Cafe         Expenses:Food             USD 20.00    USD 20.00\n                                Assets:Bank              USD -20.00            0\n2024-02-03 Example Grocer       Expenses:Food             USD 40.00    USD 40.00\n                                Assets:Bank              USD -40.00            0\n2024-02-15 Example Employer     Assets:Bank             USD 1000.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n2024-03-31 Example Rail         Assets:Bank              USD -30.00   USD -30.00\n                                Expenses:Transport        USD 30.00            0\n2024-04-01 Example Grocer       Expenses:Food             USD 60.00    USD 60.00\n                                Assets:Bank              USD -60.00            0\n",
    );
  });

  it("merges folded accounts within a period, in the order each first appears in the journal", async () => {
    expect((await register("a", ["-M", "--depth", "1"])).text).toBe(
      "2024-01-01 - 2024-01-31         Expenses                  USD 70.00    USD 70.00\n                                Assets                   USD -70.00            0\n2024-02-01 - 2024-02-29         Expenses                  USD 40.00    USD 40.00\n                                Assets                   USD 960.00  USD 1000.00\n                                Income                 USD -1000.00            0\n2024-03-01 - 2024-03-31         Expenses                  USD 30.00    USD 30.00\n                                Assets                   USD -30.00            0\n2024-04-01 - 2024-04-30         Expenses                  USD 60.00    USD 60.00\n                                Assets                   USD -60.00            0\n",
    );
  });

  it("orders folded period rows by first appearance in the whole journal", async () => {
    expect((await register("d", ["-M", "--depth", "2"])).text).toBe(
      "2024-01-01 - 2024-01-31         Expenses:Zoo               USD 1.00     USD 1.00\n                                Assets:Cash               USD -1.00            0\n2024-02-01 - 2024-02-29         Expenses:Zoo               USD 3.00     USD 3.00\n                                Assets:Cash               USD -3.00            0\n                                Assets:Bank                USD 2.00     USD 2.00\n                                Expenses:Apple            USD -2.00            0\n",
    );
  });

  it("sorts period rows within each period by a key", async () => {
    expect((await register("a", ["-M", "-S", "-amount"])).text).toBe(
      "2024-01-01 - 2024-01-31         Expense:Food:Groceries    USD 50.00    USD 50.00\n                                Expenses:Food:Dining      USD 20.00    USD 70.00\n                                Assets:Bank:Checking     USD -70.00            0\n2024-02-01 - 2024-02-29         Assets:Bank:Checking     USD 960.00   USD 960.00\n                                Expense:Food:Groceries    USD 40.00  USD 1000.00\n                                Income:Salary          USD -1000.00            0\n2024-03-01 - 2024-03-31         Expenses:Transport        USD 30.00    USD 30.00\n                                Assets:Bank:Checking     USD -30.00            0\n2024-04-01 - 2024-04-30         Expense:Food:Groceries    USD 60.00    USD 60.00\n                                Assets:Bank:Checking     USD -60.00            0\n",
    );
  });

  it("sorts rows by descending amount, the running total following", async () => {
    expect((await register("a", ["-S", "-amount", "--", "Expenses"])).text).toBe(
      "2024-04-01 Example Grocer       Expense:Food:Groceries    USD 60.00    USD 60.00\n2024-01-05 Example Grocer       Expense:Food:Groceries    USD 50.00   USD 110.00\n2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00   USD 150.00\n2024-03-31 Example Rail         Expenses:Transport        USD 30.00   USD 180.00\n2024-01-20 Example Cafe         Expenses:Food:Dining      USD 20.00   USD 200.00\n",
    );
  });

  it("sorts rows by payee then descending amount, ties keeping journal order", async () => {
    expect((await register("a", ["-S", "payee, -amount", "--", "Expenses"])).text).toBe(
      "2024-01-20 Example Cafe         Expenses:Food:Dining      USD 20.00    USD 20.00\n2024-04-01 Example Grocer       Expense:Food:Groceries    USD 60.00    USD 80.00\n2024-01-05 Example Grocer       Expense:Food:Groceries    USD 50.00   USD 130.00\n2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00   USD 170.00\n2024-03-31 Example Rail         Expenses:Transport        USD 30.00   USD 200.00\n",
    );
  });

  it("sorts rows by date", async () => {
    expect((await register("a", ["-S", "-date", "--", "Expenses"])).text).toBe(
      "2024-04-01 Example Grocer       Expense:Food:Groceries    USD 60.00    USD 60.00\n2024-03-31 Example Rail         Expenses:Transport        USD 30.00    USD 90.00\n2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00   USD 130.00\n2024-01-20 Example Cafe         Expenses:Food:Dining      USD 20.00   USD 150.00\n2024-01-05 Example Grocer       Expense:Food:Groceries    USD 50.00   USD 200.00\n",
    );
  });

  it("shows every posting of a transaction whose payee matches", async () => {
    expect((await register("a", ["--", "@Grocer"])).text).toBe(
      "2024-01-05 Example Grocer       Expense:Food:Groceries    USD 50.00    USD 50.00\n                                Assets:Bank:Checking     USD -50.00            0\n2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00    USD 40.00\n                                Assets:Bank:Checking     USD -40.00            0\n2024-04-01 Example Grocer       Expense:Food:Groceries    USD 60.00    USD 60.00\n                                Assets:Bank:Checking     USD -60.00            0\n",
    );
  });

  it("narrows payees to matching accounts with and", async () => {
    expect((await register("a", ["--", "Food", "and", "@Grocer"])).text).toBe(
      "2024-01-05 Example Grocer       Expense:Food:Groceries    USD 50.00    USD 50.00\n2024-02-03 Example Grocer       Expense:Food:Groceries    USD 40.00    USD 90.00\n2024-04-01 Example Grocer       Expense:Food:Groceries    USD 60.00   USD 150.00\n",
    );
  });

  it("merges a transaction's postings to each folded account, in several commodities, hiding a zero sum", async () => {
    expect((await register("m", ["--depth", "2"])).text).toBe(
      "2024-01-05 Example Shop         Expenses:Food              USD 4.00     USD 4.00\n                                Assets:Cash               USD -4.00            0\n2024-01-06 Example Shop         Expenses:Food              EUR 2.00\n                                                           USD 5.00     EUR 2.00\n                                                                        USD 5.00\n                                Assets:Cash               EUR -2.00\n                                                          USD -5.00            0\n",
    );
  });

  it("runs the total over merged rows of the matching accounts", async () => {
    expect((await register("m", ["--depth", "2", "--", "Food"])).text).toBe(
      "2024-01-05 Example Shop         Expenses:Food              USD 4.00     USD 4.00\n2024-01-06 Example Shop         Expenses:Food              EUR 2.00\n                                                           USD 5.00     EUR 2.00\n                                                                        USD 9.00\n",
    );
  });

  it("gives each posting as a row with its uuid, amounts and running total", async () => {
    expect((await register("a", ["-b", "2024-04-01"])).rows).toEqual([
      {
        kind: "posting",
        date: "2024-04-01",
        payee: "Example Grocer",
        uuid: null,
        account: "Expenses:Food:Groceries",
        amounts: [{ commodity: "USD", quantity: "60.00" }],
        total: [{ commodity: "USD", quantity: "60.00" }],
      },
      {
        kind: "posting",
        date: "2024-04-01",
        payee: "Example Grocer",
        uuid: null,
        account: "Assets:Bank:Checking",
        amounts: [{ commodity: "USD", quantity: "-60.00" }],
        total: [],
      },
    ]);
  });

  it("gives each posting row its own transaction's uuid when sorting interleaves transactions", async () => {
    const source = [
      "2024-01-05 Example Grocer",
      "    ; UUID: 11111111-1111-4111-8111-111111111111",
      "    Expenses:Food  USD 30.00",
      "    Assets:Bank:Checking",
      "",
      "2024-01-06 Example Rail",
      "    Expenses:Transport  USD 20.00",
      "    Assets:Bank:Checking",
      "",
      "2024-01-07 Example Cafe",
      "    ; UUID: 22222222-2222-4222-8222-222222222222",
      "    Expenses:Food  USD 10.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const run = await host.run(journalSetOf(parse(source)));
    const { rows } = run.report("register", ["-S", "amount"]);
    expect(rows.map((row) => [row["payee"], row["uuid"]])).toEqual([
      ["Example Grocer", "11111111-1111-4111-8111-111111111111"],
      ["Example Rail", null],
      ["Example Cafe", "22222222-2222-4222-8222-222222222222"],
      ["Example Cafe", "22222222-2222-4222-8222-222222222222"],
      ["Example Rail", null],
      ["Example Grocer", "11111111-1111-4111-8111-111111111111"],
    ]);
  });

  it("gives each period and account as a row, the end the day after the period", async () => {
    expect((await register("b", ["-M", "--", "Checking"])).rows).toEqual([
      {
        kind: "period",
        begin: "2024-01-01",
        end: "2024-02-01",
        account: "Assets:Bank:Checking",
        amounts: [
          { commodity: "EUR", quantity: "10.00" },
          { commodity: "USD", quantity: "-12.00" },
        ],
        total: [
          { commodity: "EUR", quantity: "10.00" },
          { commodity: "USD", quantity: "-12.00" },
        ],
      },
      {
        kind: "period",
        begin: "2024-02-01",
        end: "2024-03-01",
        account: "Assets:Bank:Checking",
        amounts: [{ commodity: "USD", quantity: "-5.00" }],
        total: [
          { commodity: "EUR", quantity: "10.00" },
          { commodity: "USD", quantity: "-17.00" },
        ],
      },
    ]);
  });

  // ledger 3.4.1 `reg -M -V --now 2024-03-01 Food` values January's EUR 20.00 at USD 2.00, the price at the start of
  // 31 January, and February's EUR 10.00 at USD 3.00, the price on 29 February, with a running total of USD 90; it also
  // prints an <Adjustment> row, which ledgerlib leaves out.
  it("values a period's sum and the running total at the start of the period's last day", async () => {
    const valued = await register("v", ["-M", "-V", "--now", "2024-03-01", "--", "Food"]);
    expect(valued.text).toBe(
      [
        "2024-01-01 - 2024-01-31         Expenses:Food                 USD40        USD40",
        "2024-02-01 - 2024-02-29         Expenses:Food                 USD30        USD90",
        "",
      ].join("\n"),
    );
  });

  // ledger 3.4.1 values a sum whose fixated lots cancel in quantity at what the fixed prices leave, and carries it
  // into the running total; without valuation it hides the sum, as it hides any zero.
  it("keeps a period whose quantity cancels but whose fixed prices leave a value, and its running total", async () => {
    const args = ["-M", "-V", "--now", "2024-04-01", "--", "Brokerage"];
    expect((await register("fixated", args)).text).toBe(
      "2024-01-01 - 2024-01-31         Assets:Brokerage:Main   USD -100.00  USD -100.00\n2024-02-01 - 2024-02-29         Assets:Brokerage:Main     USD 25.00   USD -75.00\n2024-03-01 - 2024-03-31         Assets:Brokerage:Main    USD 100.00    USD 25.00\n                                Assets:Brokerage:Side   USD -130.00  USD -105.00\n",
    );
    expect((await register("fixated", ["-M", "--", "Brokerage"])).text).toBe(
      "2024-02-01 - 2024-02-29         Assets:Brokerage:Main        1 ACME       1 ACME\n2024-03-01 - 2024-03-31         Assets:Brokerage:Main        5 ACME       6 ACME\n                                Assets:Brokerage:Side       -3 ACME       3 ACME\n",
    );
  });

  it("keeps a folded row whose quantity cancels but whose fixed prices leave a value, and its running total", async () => {
    const args = ["--depth", "2", "-V", "--now", "2024-04-01", "--", "Brokerage"];
    expect((await register("fixated", args)).text).toBe(
      "2024-01-05 Example Broker       Assets:Brokerage         USD 200.00   USD 200.00\n2024-01-20 Example Broker       Assets:Brokerage        USD -300.00  USD -100.00\n2024-02-10 Example Broker       Assets:Brokerage          USD 25.00   USD -75.00\n2024-03-05 Example Broker       Assets:Brokerage         USD -50.00  USD -125.00\n2024-03-20 Example Broker       Assets:Brokerage          USD 20.00  USD -105.00\n",
    );
    expect((await register("fixated", ["--depth", "2", "--", "Brokerage"])).text).toBe(
      "2024-01-05 Example Broker       Assets:Brokerage            10 ACME      10 ACME\n2024-01-20 Example Broker       Assets:Brokerage           -10 ACME            0\n2024-02-10 Example Broker       Assets:Brokerage             1 ACME       1 ACME\n2024-03-20 Example Broker       Assets:Brokerage             2 ACME       3 ACME\n",
    );
  });

  it.each([
    [["-M", "-S", "date"], '"date" is not a sort key of the register by period'],
    [["-S", "total"], '"total" is not a sort key of the register'],
    [["-M", "-b", "2024-01-10"], "does not begin a month"],
    [["--", "Food", "@Grocer"], 'Put "and" between account patterns and payee patterns'],
  ])("refuses %j", async (args, message) => {
    const run = await host.run(journalSetOf(parse(journals.a)));
    expect(() => run.report("register", args)).toThrow(ReportArgsError);
    expect(() => run.report("register", args)).toThrow(message);
  });
});

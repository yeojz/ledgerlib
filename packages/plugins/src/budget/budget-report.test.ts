import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { budgetPlugin } from "./budget.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    budgetPlugin,
  ],
});

const journals = {
  // A monthly and a yearly budget, a sub-account of a budgeted account and an unbudgeted account.
  plan: [
    "~ monthly",
    "    Expenses:Food          USD 400.00",
    "    Expenses:Rent          USD 1000.00",
    "    Assets:Bank:Checking",
    "",
    "~ yearly",
    "    Expenses:Travel        USD 1200.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Grocer",
    "    Expenses:Food:Fruit    USD 150.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-10 Landlord",
    "    Expenses:Rent          USD 1000.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-03 Grocer",
    "    Expenses:Food          USD 500.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-20 Cinema",
    "    Expenses:Fun           USD 30.00",
    "    Assets:Bank:Checking",
    "",
    "2024-03-15 Airline",
    "    Expenses:Travel        USD 300.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A weekly budget and a monthly one that begins mid-month.
  anchored: [
    "~ weekly",
    "    Expenses:Food          USD 100.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-01-15",
    "    Expenses:Rent          USD 1000.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-01-31 until 2024-04",
    "    Expenses:Books         USD 10.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-02 Grocer",
    "    Expenses:Food          USD 10.00",
    "    Assets:Bank:Checking",
    "",
    "2024-03-30 Grocer",
    "    Expenses:Food          USD 10.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // Two budgets on one account, and a parent with a budget of its own.
  parent: [
    "~ monthly",
    "    Expenses:Food   USD 100",
    "    Assets:Bank:Checking",
    "",
    "~ monthly",
    "    Expenses:Food   USD 50",
    "    Expenses   USD 30",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Grocer",
    "    Expenses:Food   USD 20",
    "    Expenses:Misc   USD 5",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // Percents that fall exactly half way, in four months.
  halves: [
    "~ monthly",
    "    Expenses:Food   USD 100",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Grocer",
    "    Expenses:Food   USD 3.5",
    "    Assets:Bank:Checking",
    "",
    "2024-02-05 Grocer",
    "    Expenses:Food   USD 4.5",
    "    Assets:Bank:Checking",
    "",
    "2024-03-05 Grocer",
    "    Expenses:Food   USD 0.5",
    "    Assets:Bank:Checking",
    "",
    "2024-04-05 Grocer",
    "    Expenses:Food   USD -2.5",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget of zero, and a budget in another commodity than its actual.
  odd: [
    "~ monthly",
    "    Expenses:Gift    USD 0",
    "    Expenses:Books   EUR 50.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Shop",
    "    Expenses:Gift    USD 10.00",
    "    Expenses:Books   USD 5.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget whose period is bounded, and a yearly one, beside actuals outside them.
  bounded: [
    "~ yearly",
    "    Expenses:Travel        USD 1200",
    "    Assets:Bank:Checking",
    "",
    "~ monthly until 2024-03",
    "    Expenses:Books         USD 10",
    "    Assets:Bank:Checking",
    "",
    "~ monthly",
    "    Expenses:Food          USD 100",
    "    Assets:Bank:Checking",
    "",
    "2024-02-05 Airline",
    "    Expenses:Travel        USD 300",
    "    Assets:Bank:Checking",
    "",
    "2024-05-05 Shop",
    "    Expenses:Books         USD 7",
    "    Expenses:Food:Fruit    USD 3",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget for February alone and one from March, beside postings either side of their bounds.
  spans: [
    "~ monthly from 2024-02-01 to 2024-03-01",
    "    Expenses:Food   USD 1000",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-04-01",
    "    Expenses:Food   USD 50",
    "    Assets:Bank:Checking",
    "",
    "2024-01-31 Grocer",
    "    Expenses:Food   USD 1",
    "    Assets:Bank:Checking",
    "",
    "2024-02-01 Grocer",
    "    Expenses:Food   USD 2",
    "    Assets:Bank:Checking",
    "",
    "2024-02-29 Grocer",
    "    Expenses:Food:Fruit   USD 4",
    "    Assets:Bank:Checking",
    "",
    "2024-03-01 Grocer",
    "    Expenses:Food   USD 8",
    "    Assets:Bank:Checking",
    "",
    "2024-04-01 Grocer",
    "    Expenses:Food   USD 16",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // Two budgets of one family, the parent's entry listed first.
  nested: [
    "~ monthly",
    "    Expenses:Food   USD 300.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly",
    "    Expenses:Food:Dining   USD 100.00",
    "    Assets:Bank:Checking",
    "",
    "2024-03-01 Cafe",
    "    Expenses:Food:Dining:Cafe   USD 5.00",
    "    Expenses:Food:Dining   USD 15.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget all year above a child's budget for March and April alone, the child spending either side of it.
  climbs: [
    "~ monthly",
    "    Expenses:Food   USD 300.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-03-01 to 2024-05-01",
    "    Expenses:Food:Dining   USD 100.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-10 Cafe",
    "    Expenses:Food:Dining   USD 20.00",
    "    Assets:Bank:Checking",
    "",
    "2024-04-10 Cafe",
    "    Expenses:Food:Dining   USD 40.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-06-01",
    "    Expenses:Food:Dining   USD 50.00",
    "    Assets:Bank:Checking",
    "",
    "2024-05-10 Cafe",
    "    Expenses:Food:Dining   USD 15.00",
    "    Assets:Bank:Checking",
    "",
    "2024-06-10 Cafe",
    "    Expenses:Food:Dining   USD 25.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget of Dining from mid-February to mid-May beneath one of Food, Dining spending either side of it.
  straddle: [
    "~ monthly",
    "    Expenses:Food   USD 300.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-02-15 to 2024-05-15",
    "    Expenses:Food:Dining   USD 100.00",
    "    Assets:Bank:Checking",
    "",
    ...[
      ["2024-01-10", "1.00"],
      ["2024-02-01", "2.00"],
      ["2024-02-20", "4.00"],
      ["2024-05-10", "8.00"],
      ["2024-05-20", "16.00"],
      ["2024-07-10", "32.00"],
    ].flatMap(([date, amount]) => [
      `${date} Cafe`,
      `    Expenses:Food:Dining   USD ${amount}`,
      "    Assets:Bank:Checking",
      "",
    ]),
  ].join("\n"),
  // Budgets of Food from June and of Dining for March and April, with spending in February.
  inactive: [
    "~ monthly from 2024-06-01",
    "    Expenses:Food   USD 300.00",
    "    Assets:Bank:Checking",
    "",
    "~ monthly from 2024-03-01 to 2024-05-01",
    "    Expenses:Food:Dining   USD 100.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-10 Cafe",
    "    Expenses:Food:Dining:Cafe   USD 1",
    "    Expenses:Food:Dining   USD 2",
    "    Expenses:Food:Fruit   USD 4",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A budget that begins mid-month, with spending either side of its begin.
  midMonth: [
    "~ monthly from 2024-01-15",
    "    Expenses:Food   USD 100",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Shop",
    "    Expenses:Food   USD 10",
    "    Assets:Bank:Checking",
    "",
    "2024-01-20 Shop",
    "    Expenses:Food   USD 20",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // A parent whose own budget and actual cancel its child's.
  zeroParent: [
    "~ monthly",
    "    Expenses:Food:Fruit   USD 50",
    "    Expenses:Food   USD -50",
    "",
    "2024-01-05 Grocer",
    "    Expenses:Food:Fruit   USD 10",
    "    Expenses:Food   USD -10",
    "",
  ].join("\n"),
  // An unbudgeted account whose postings net to zero.
  netZero: [
    "~ monthly",
    "    Expenses:Food   USD 100",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Shop",
    "    Expenses:Misc   USD 10",
    "    Expenses:Food   USD 20",
    "    Assets:Bank:Checking",
    "",
    "2024-01-20 Shop",
    "    Expenses:Misc   USD -10",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  noBudget: ["2024-01-05 Grocer", "    Expenses:Food   USD 3", "    Assets:Bank:Checking", ""].join(
    "\n",
  ),
  // Two months of spending and no periodic transaction.
  unplanned: [
    "2024-01-05 Shop",
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-02-05 Landlord",
    "    Expenses:Rent  100 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // Neither a transaction nor a budget.
  nothing: "",
  // The same spending with a transaction dated years ahead.
  unplannedAhead: [
    "2024-01-05 Shop",
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
    "2030-06-15 Shop",
    "    Expenses:Food  5 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  // The same spending with a first budget, a yearly one.
  firstBudget: [
    "~ yearly",
    "    Expenses:Travel  1200 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Shop",
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-02-05 Landlord",
    "    Expenses:Rent  100 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
} as const;

const budget = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await host.run(journalSetOf(parse(journals[journal])))).report("budget", args);

const textOf = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await budget(journal, args)).text;

const spanOf = async (journal: keyof typeof journals, args: readonly string[]) =>
  (await budget(journal, args)).rows.map(({ begin, end }) => `${begin} ${end}`);

const lines = (...text: readonly string[]): string => text.map((line) => `${line}\n`).join("");

const usd = (quantity: string) => ({ commodity: "USD", quantity });

// Expected text is ledger 3.4.1's `budget` with the same options on the same journal, except
// that ledgerlib leaves the percent blank where ledger prints 0 for a budget of zero.
describe("budget report text", () => {
  it("covers exactly the period given, a budget each month and the yearly one in its first month", async () => {
    expect(await textOf("plan", ["-p", "2024-02"])).toBe(
      lines(
        " USD -530.00 USD -1400.00   USD 870.00   38%  Assets:Bank:Checking",
        "  USD 500.00  USD 1400.00  USD -900.00   36%  Expenses",
        "  USD 500.00   USD 400.00   USD 100.00  125%    Food",
        "           0  USD 1000.00 USD -1000.00     0    Rent",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
      ),
    );
  });

  it("without a period covers the first to the last transaction, each budget aligned to its own interval", async () => {
    // As ledger with --now 2024-03-20: three months of the monthly budget and the whole yearly one.
    expect(await textOf("plan", [])).toBe(
      lines(
        "USD -1980.00 USD -5400.00  USD 3420.00   37%  Assets:Bank:Checking",
        " USD 1950.00  USD 5400.00 USD -3450.00   36%  Expenses",
        "  USD 650.00  USD 1200.00  USD -550.00   54%    Food",
        " USD 1000.00  USD 3000.00 USD -2000.00   33%    Rent",
        "  USD 300.00  USD 1200.00  USD -900.00   25%    Travel",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
      ),
    );
  });

  it("extends the span to --now when it is given", async () => {
    expect(await textOf("plan", ["--now", "2024-05-10"])).toBe(
      lines(
        "USD -1980.00 USD -8200.00  USD 6220.00   24%  Assets:Bank:Checking",
        " USD 1950.00  USD 8200.00 USD -6250.00   24%  Expenses",
        "  USD 650.00  USD 2000.00 USD -1350.00   32%    Food",
        " USD 1000.00  USD 5000.00 USD -4000.00   20%    Rent",
        "  USD 300.00  USD 1200.00  USD -900.00   25%    Travel",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
      ),
    );
  });

  it("does not extend the span when --now falls before the last transaction", async () => {
    expect(await textOf("plan", ["--now", "2024-01-20"])).toBe(await textOf("plan", []));
  });

  it("reports the budget of a period with no transactions, where ledger prints nothing", async () => {
    expect(await textOf("plan", ["-p", "2025"])).toBe(
      lines(
        "           0 USD -18000.00 USD 18000.00     0  Assets:Bank:Checking",
        "           0 USD 18000.00 USD -18000.00     0  Expenses",
        "           0  USD 4800.00 USD -4800.00     0    Food",
        "           0 USD 12000.00 USD -12000.00     0    Rent",
        "           0  USD 1200.00 USD -1200.00     0    Travel",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
  });

  it("dates a weekly budget on Sundays and a budget that begins mid-month on its begin, then on each first", async () => {
    expect(await textOf("anchored", ["-p", "2024-01"])).toBe(
      lines(
        "  USD -10.00 USD -1410.00  USD 1400.00    1%  Assets:Bank:Checking",
        "   USD 10.00  USD 1410.00 USD -1400.00    1%  Expenses",
        "           0    USD 10.00   USD -10.00     0    Books",
        "   USD 10.00   USD 400.00  USD -390.00    2%    Food",
        "           0  USD 1000.00 USD -1000.00     0    Rent",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
    expect(await textOf("anchored", ["-p", "2024-02", "Rent", "Books"])).toBe(
      lines(
        "           0  USD 1010.00 USD -1010.00     0  Expenses",
        "           0    USD 10.00   USD -10.00     0    Books",
        "           0  USD 1000.00 USD -1000.00     0    Rent",
        "------------ ------------ ------------ -----",
        "           0  USD 1010.00 USD -1010.00     0",
      ),
    );
  });

  it("adds two budgets of one account and folds an unbudgeted child into a parent with a budget", async () => {
    expect(await textOf("parent", ["-p", "2024-01"])).toBe(
      lines(
        "     USD -25     USD -180      USD 155   14%  Assets:Bank:Checking",
        "      USD 25      USD 180     USD -155   14%  Expenses",
        "      USD 20      USD 150     USD -130   13%    Food",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
  });

  it("rounds a percent that falls half way to the even integer", async () => {
    const percents = await Promise.all(
      ["2024-01", "2024-02", "2024-03", "2024-04"].map(async (period) =>
        (await textOf("halves", ["-p", period, "Food"])).slice(39, 44),
      ),
    );
    expect(percents).toEqual(["   4%", "   4%", "    0", "  -2%"]);
  });

  it("counts an account budgeted in any periodic transaction, whatever the period", async () => {
    expect(await textOf("bounded", ["-p", "2024-02"])).toBe(
      lines(
        "    USD -300     USD -110     USD -190  273%  Assets:Bank:Checking",
        "     USD 300      USD 110      USD 190  273%  Expenses",
        "           0       USD 10      USD -10     0    Books",
        "           0      USD 100     USD -100     0    Food",
        "     USD 300            0      USD 300          Travel",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
  });

  it("selects budgets by account pattern too, so a child of a budget the patterns leave out is unbudgeted", async () => {
    expect(await textOf("bounded", ["-p", "2024-05", "Fruit"])).toBe("");
    expect(await textOf("bounded", ["-p", "2024-05", "Food"])).toBe(
      lines("       USD 3      USD 100      USD -97    3%  Expenses:Food"),
    );
  });

  it("folds accounts below the depth into their ancestor", async () => {
    expect(await textOf("plan", ["--depth", "1"])).toBe(
      lines(
        "USD -1980.00 USD -5400.00  USD 3420.00   37%  Assets",
        " USD 1950.00  USD 5400.00 USD -3450.00   36%  Expenses",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
      ),
    );
  });

  it("lists accounts flat by their full names", async () => {
    expect(await textOf("plan", ["--flat"])).toBe(
      lines(
        "USD -1980.00 USD -5400.00  USD 3420.00   37%  Assets:Bank:Checking",
        "  USD 650.00  USD 1200.00  USD -550.00   54%  Expenses:Food",
        " USD 1000.00  USD 3000.00 USD -2000.00   33%  Expenses:Rent",
        "  USD 300.00  USD 1200.00  USD -900.00   25%  Expenses:Travel",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
      ),
    );
  });

  it("adds unbudgeted accounts with an empty budget under --add-budget", async () => {
    expect(await textOf("plan", ["--add-budget"])).toBe(
      lines(
        "USD -1980.00 USD -5400.00  USD 3420.00   37%  Assets:Bank:Checking",
        " USD 1980.00  USD 5400.00 USD -3420.00   37%  Expenses",
        "  USD 650.00  USD 1200.00  USD -550.00   54%    Food",
        "   USD 30.00            0    USD 30.00          Fun",
        " USD 1000.00  USD 3000.00 USD -2000.00   33%    Rent",
        "  USD 300.00  USD 1200.00  USD -900.00   25%    Travel",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
  });

  it("shows only unbudgeted accounts under --unbudgeted", async () => {
    expect(await textOf("plan", ["--unbudgeted"])).toBe(
      lines("   USD 30.00            0    USD 30.00        Expenses:Fun"),
    );
  });

  it("leaves the percent blank for a budget of zero and for a budget in another commodity", async () => {
    expect(await textOf("odd", ["-p", "2024-01", "--flat", "Gift", "Books"])).toBe(
      lines(
        "    USD 5.00    EUR 50.00   EUR -50.00",
        "                              USD 5.00        Expenses:Books",
        "   USD 10.00            0    USD 10.00        Expenses:Gift",
        "------------ ------------ ------------ -----",
        "   USD 15.00    EUR 50.00   EUR -50.00",
        "                             USD 15.00",
      ),
    );
  });

  it("gives a block of rows per interval, each headed by its dates", async () => {
    expect(
      await textOf("plan", ["--monthly", "-p", "from 2024-01 to 2024-04", "Food", "Travel"]),
    ).toBe(
      lines(
        "2024-01-01 - 2024-01-31",
        "  USD 150.00  USD 1600.00 USD -1450.00    9%  Expenses",
        "  USD 150.00   USD 400.00  USD -250.00   38%    Food",
        "           0  USD 1200.00 USD -1200.00     0    Travel",
        "------------ ------------ ------------ -----",
        "  USD 150.00  USD 1600.00 USD -1450.00    9%",
        "",
        "2024-02-01 - 2024-02-29",
        "  USD 500.00   USD 400.00   USD 100.00  125%  Expenses:Food",
        "",
        "2024-03-01 - 2024-03-31",
        "  USD 300.00   USD 400.00  USD -100.00   75%  Expenses",
        "           0   USD 400.00  USD -400.00     0    Food",
        "  USD 300.00            0   USD 300.00          Travel",
        "------------ ------------ ------------ -----",
        "  USD 300.00   USD 400.00  USD -100.00   75%",
      ),
    );
  });

  it("is empty for a journal with no budget", async () => {
    expect(await textOf("noBudget", [])).toBe("");
  });

  const unplanned = lines(
    "    -110 USD            0     -110 USD        Assets:Bank:Checking",
    "     110 USD            0      110 USD        Expenses",
    "      10 USD            0       10 USD          Food",
    "     100 USD            0      100 USD          Rent",
    "------------ ------------ ------------ -----",
    "           0            0            0",
  );

  it.each([["--add-budget"], ["--unbudgeted"]])(
    "shows every account of a journal with no budget against a budget of 0 under %s",
    async (flag) => {
      expect(await textOf("unplanned", [flag])).toBe(unplanned);
    },
  );

  it.each([
    [
      ["--add-budget", "--flat"],
      lines(
        "    -110 USD            0     -110 USD        Assets:Bank:Checking",
        "      10 USD            0       10 USD        Expenses:Food",
        "     100 USD            0      100 USD        Expenses:Rent",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    ],
    [
      ["--unbudgeted", "--depth", "1"],
      lines(
        "    -110 USD            0     -110 USD        Assets",
        "     110 USD            0      110 USD        Expenses",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    ],
    [
      ["--add-budget", "Expenses"],
      lines(
        "     110 USD            0      110 USD        Expenses",
        "      10 USD            0       10 USD          Food",
        "     100 USD            0      100 USD          Rent",
        "------------ ------------ ------------ -----",
        "     110 USD            0      110 USD",
      ),
    ],
    [
      ["--unbudgeted", "-b", "2024-02-01"],
      lines(
        "    -100 USD            0     -100 USD        Assets:Bank:Checking",
        "     100 USD            0      100 USD        Expenses:Rent",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    ],
    [
      ["--add-budget", "-e", "2024-02-01"],
      lines(
        "     -10 USD            0      -10 USD        Assets:Bank:Checking",
        "      10 USD            0       10 USD        Expenses:Food",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    ],
  ])("shows a journal with no budget under %j as ledger does", async (args, text) => {
    expect(await textOf("unplanned", args)).toBe(text);
  });

  it.each([[[]], [["-p", "2024"]], [["--monthly"]], [["Expenses"]]])(
    "stays empty for a journal with no budget under %j without --add-budget or --unbudgeted",
    async (args) => {
      expect(await textOf("unplanned", args)).toBe("");
    },
  );

  it("prints nothing for a journal with no budget over a period without a transaction", async () => {
    expect(await textOf("unplanned", ["--add-budget", "-p", "2025"])).toBe("");
  });

  it.each([["--add-budget"], ["--unbudgeted"]])(
    "shows the accounts of a journal whose budgets the patterns select none of against 0 under %s",
    async (flag) => {
      expect(await textOf("plan", [flag, "Fun"])).toBe(
        lines("   USD 30.00            0    USD 30.00        Expenses:Fun"),
      );
    },
  );

  it("counts a posting against its nearest named account in every block, the spans setting only the budgets", async () => {
    // May falls after the end of Dining's first budget and before its second, so Dining shows its spending against a
    // budget of 0. Ledger 3.4.1 reads Food's entry first in the file and so counts May against Food.
    expect(
      await textOf("climbs", ["--monthly", "-p", "from 2024-04-01 to 2024-07-01", "Expenses"]),
    ).toBe(
      lines(
        "2024-04-01 - 2024-04-30",
        "   USD 40.00   USD 400.00  USD -360.00   10%  Expenses:Food",
        "   USD 40.00   USD 100.00   USD -60.00   40%    Dining",
        "------------ ------------ ------------ -----",
        "   USD 40.00   USD 400.00  USD -360.00   10%",
        "",
        "2024-05-01 - 2024-05-31",
        "   USD 15.00   USD 300.00  USD -285.00    5%  Expenses:Food",
        "   USD 15.00            0    USD 15.00          Dining",
        "------------ ------------ ------------ -----",
        "   USD 15.00   USD 300.00  USD -285.00    5%",
        "",
        "2024-06-01 - 2024-06-30",
        "   USD 25.00   USD 350.00  USD -325.00    7%  Expenses:Food",
        "   USD 25.00    USD 50.00   USD -25.00   50%    Dining",
        "------------ ------------ ------------ -----",
        "   USD 25.00   USD 350.00  USD -325.00    7%",
      ),
    );
  });

  it("counts every posting of a period against an account budgeted anywhere in it, before its begin and after its end", async () => {
    // Ledger cuts this period after the first posting past the end, 1 March here, and so counts USD 7 of the 15.
    expect(await textOf("spans", ["-p", "from 2024-01-01 to 2024-04-01", "Expenses"])).toBe(
      lines("      USD 15     USD 1000     USD -985    2%  Expenses:Food"),
    );
  });

  it("counts a posting in a block where no budget of its account runs against the account, with no budget", async () => {
    expect(await textOf("spans", ["-p", "2024-01", "Expenses"])).toBe(
      lines("       USD 1            0        USD 1        Expenses:Food"),
    );
    expect(
      await textOf("spans", ["-p", "from 2024-01-01 to 2024-05-01", "--monthly", "Expenses"]),
    ).toBe(
      lines(
        "2024-01-01 - 2024-01-31",
        "       USD 1            0        USD 1        Expenses:Food",
        "",
        "2024-02-01 - 2024-02-29",
        "       USD 6     USD 1000     USD -994    1%  Expenses:Food",
        "",
        "2024-03-01 - 2024-03-31",
        "       USD 8            0        USD 8        Expenses:Food",
        "",
        "2024-04-01 - 2024-04-30",
        "      USD 16       USD 50      USD -34   32%  Expenses:Food",
      ),
    );
  });

  it("leaves unbudgeted only a posting no periodic transaction names an account at or above", async () => {
    expect(
      await textOf("spans", ["-p", "from 2024-01-01 to 2024-05-01", "--unbudgeted", "Expenses"]),
    ).toBe("");
  });

  it("counts a posting against its nearest named account when no budget runs in its block", async () => {
    // Both budgets have yet to start or have ended in February: Cafe folds into Dining, Fruit into Food. Ledger,
    // reading the periodic transactions in file order, counts all three against Expenses:Food.
    expect(await textOf("inactive", ["-p", "2024-02", "Expenses"])).toBe(
      lines(
        "    USD 7.00            0     USD 7.00        Expenses:Food",
        "    USD 3.00            0     USD 3.00          Dining",
        "------------ ------------ ------------ -----",
        "    USD 7.00            0     USD 7.00",
      ),
    );
  });

  it("counts a posting before a budget's begin within the month it begins in", async () => {
    expect(await textOf("midMonth", ["-p", "2024-01", "Expenses"])).toBe(
      lines("      USD 30      USD 100      USD -70   30%  Expenses:Food"),
    );
  });

  it("counts a posting against a budget that runs in part of its block, the begin's own interval included", async () => {
    // As ledger 3.4.1 prints each quarter with -p.
    expect(await textOf("straddle", ["-p", "from 2024-01-01 to 2024-04-01", "Expenses"])).toBe(
      lines(
        "    USD 7.00  USD 1100.00 USD -1093.00    1%  Expenses:Food",
        "    USD 7.00   USD 200.00  USD -193.00    4%    Dining",
        "------------ ------------ ------------ -----",
        "    USD 7.00  USD 1100.00 USD -1093.00    1%",
      ),
    );
    // Dining's budget runs in none of the third quarter, so its spending shows against a budget of 0. Ledger 3.4.1
    // reads Food's entry first in the file and so counts it against Food.
    expect(await textOf("straddle", ["-p", "from 2024-07-01 to 2024-10-01", "Expenses"])).toBe(
      lines(
        "   USD 32.00   USD 900.00  USD -868.00    4%  Expenses:Food",
        "   USD 32.00            0    USD 32.00          Dining",
        "------------ ------------ ------------ -----",
        "   USD 32.00   USD 900.00  USD -868.00    4%",
      ),
    );
    expect(await textOf("straddle", ["-p", "2024-05", "Expenses"])).toBe(
      lines(
        "   USD 24.00   USD 400.00  USD -376.00    6%  Expenses:Food",
        "   USD 24.00   USD 100.00   USD -76.00   24%    Dining",
        "------------ ------------ ------------ -----",
        "   USD 24.00   USD 400.00  USD -376.00    6%",
      ),
    );
  });

  it("counts a posting in a block where its account has no budget running against the account, with a budget of 0", async () => {
    // As ledger 3.4.1 prints both months of the same journal with Dining's entries first in the file.
    expect(await textOf("climbs", ["-p", "2024-02", "Expenses"])).toBe(
      lines(
        "   USD 20.00   USD 300.00  USD -280.00    7%  Expenses:Food",
        "   USD 20.00            0    USD 20.00          Dining",
        "------------ ------------ ------------ -----",
        "   USD 20.00   USD 300.00  USD -280.00    7%",
      ),
    );
    expect(await textOf("climbs", ["-p", "2024-04", "Expenses"])).toBe(
      lines(
        "   USD 40.00   USD 400.00  USD -360.00   10%  Expenses:Food",
        "   USD 40.00   USD 100.00   USD -60.00   40%    Dining",
        "------------ ------------ ------------ -----",
        "   USD 40.00   USD 400.00  USD -360.00   10%",
      ),
    );
  });

  it("counts a posting against its nearest budgeted ancestor, whatever the order of the periodic transactions", async () => {
    // Ledger 3.4.1 takes the first budgeted ancestor in file order, here Expenses:Food, and so shows Dining USD 15.00 (15%).
    expect(await textOf("nested", ["-p", "2024-03", "Expenses"])).toBe(
      lines(
        "   USD 20.00   USD 400.00  USD -380.00    5%  Expenses:Food",
        "   USD 20.00   USD 100.00   USD -80.00   20%    Dining",
        "------------ ------------ ------------ -----",
        "   USD 20.00   USD 400.00  USD -380.00    5%",
      ),
    );
  });

  it("prints a parent with amounts of its own and a total of zero when a child of it shows", async () => {
    expect(await textOf("zeroParent", ["-p", "2024-01", "Expenses"])).toBe(
      lines(
        "           0            0            0        Expenses:Food",
        "      USD 10       USD 50      USD -40   20%    Fruit",
        "------------ ------------ ------------ -----",
        "           0            0            0",
      ),
    );
  });

  it("leaves out of a flat list a parent whose own amounts cancel its child's", async () => {
    expect(await textOf("zeroParent", ["-p", "2024-01", "--flat", "Expenses"])).toBe(
      lines("      USD 10       USD 50      USD -40   20%  Expenses:Food:Fruit"),
    );
  });

  it("leaves out of a flat list an account whose postings net to zero", async () => {
    expect(await textOf("netZero", ["-p", "2024-01", "--flat", "--add-budget", "Expenses"])).toBe(
      lines("      USD 20      USD 100      USD -80   20%  Expenses:Food"),
    );
  });

  it("runs without the journal-references plugin, which it reads only when loaded", async () => {
    const alone = createHost({
      plugins: [commoditiesPlugin, balancingPlugin, accountsPlugin, budgetPlugin],
    });
    const result = await alone.run(journalSetOf(parse(journals.plan)));
    expect(result.report("budget", ["-p", "2024-02"]).text).toBe(
      await textOf("plan", ["-p", "2024-02"]),
    );
  });
});

describe("a budget of a decimal comma journal", () => {
  it("prints amounts without a commodity in the journal's mark, as ledger does", async () => {
    const source = [
      "--decimal-comma",
      "",
      "~ monthly",
      "    Expenses:Food    400,5",
      "    Assets:Bank:Checking",
      "",
      "2024-01-05 Grocer",
      "    Expenses:Food    120,25",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const result = await host.run(journalSetOf(parse(source)));
    // ledger 3.4.1's `budget -b 2024/01/01 -e 2024/02/01 Expenses` on the same journal.
    expect(result.report("budget", ["-b", "2024-01-01", "-e", "2024-02-01", "Expenses"]).text).toBe(
      "      120,25        400,5      -280,25   30%  Expenses:Food\n",
    );
  });
});

describe("budget report rows", () => {
  it("gives a budget-account row per account and a budget-total row, with the interval's dates", async () => {
    const { rows } = await budget("plan", ["-p", "2024-02", "Food", "Rent"]);
    const span = { begin: "2024-02-01", end: "2024-03-01" };
    expect(rows).toEqual([
      {
        kind: "budget-account",
        account: "Expenses",
        depth: 0,
        ...span,
        actual: [usd("500.00")],
        budget: [usd("1400.00")],
        difference: [usd("-900.00")],
        percent: 36,
      },
      {
        kind: "budget-account",
        account: "Expenses:Food",
        depth: 1,
        ...span,
        actual: [usd("500.00")],
        budget: [usd("400.00")],
        difference: [usd("100.00")],
        percent: 125,
      },
      {
        kind: "budget-account",
        account: "Expenses:Rent",
        depth: 1,
        ...span,
        actual: [],
        budget: [usd("1000.00")],
        difference: [usd("-1000.00")],
        percent: 0,
      },
      {
        kind: "budget-total",
        ...span,
        actual: [usd("500.00")],
        budget: [usd("1400.00")],
        difference: [usd("-900.00")],
        percent: 36,
      },
    ]);
  });

  it("gives the report period's dates when no interval is asked for", async () => {
    const { rows } = await budget("plan", ["Travel"]);
    expect(rows.at(-1)).toMatchObject({
      kind: "budget-total",
      begin: "2024-01-01",
      end: "2025-01-01",
    });
  });

  it("gives no difference where the actual meets the budget", async () => {
    const { rows } = await budget("plan", ["-e", "2024-02", "Rent"]);
    expect(rows.at(-1)).toMatchObject({ actual: [usd("1000.00")], difference: [], percent: 100 });
  });

  it("is empty when the period given begins after the journal's last interval", async () => {
    expect((await budget("plan", ["-b", "2024-06", "Food"])).rows).toEqual([]);
  });

  it("gives a null percent for a budget of zero and for a budget in another commodity", async () => {
    const { rows } = await budget("odd", ["-p", "2024-01", "--flat", "Gift", "Books"]);
    expect(rows.map((row) => row.percent)).toEqual([null, null, null]);
  });

  it("gives every interval a budget-total row, over the whole interval of a yearly budget", async () => {
    const { rows } = await budget("plan", ["--quarterly", "Travel"]);
    expect(rows.filter((row) => row.kind === "budget-total").map((row) => row.begin)).toEqual([
      "2024-01-01",
      "2024-04-01",
      "2024-07-01",
      "2024-10-01",
    ]);
  });

  it("leaves out a periodic transaction the patterns select nothing of, and the period it would set", async () => {
    const { rows } = await budget("plan", ["--monthly", "Food"]);
    expect(rows.filter((row) => row.kind === "budget-total").map((row) => row.end)).toEqual([
      "2024-02-01",
      "2024-03-01",
      "2024-04-01",
    ]);
  });
});

describe("budget report rows with nothing budgeted", () => {
  it("spans the journal's first transaction to the day after its last", async () => {
    const { rows } = await budget("unplanned", ["--add-budget", "--flat"]);
    expect(rows).toEqual([
      {
        kind: "budget-account",
        account: "Assets:Bank:Checking",
        depth: 0,
        begin: "2024-01-05",
        end: "2024-02-06",
        actual: [usd("-110")],
        budget: [],
        difference: [usd("-110")],
        percent: null,
      },
      {
        kind: "budget-account",
        account: "Expenses:Food",
        depth: 0,
        begin: "2024-01-05",
        end: "2024-02-06",
        actual: [usd("10")],
        budget: [],
        difference: [usd("10")],
        percent: null,
      },
      {
        kind: "budget-account",
        account: "Expenses:Rent",
        depth: 0,
        begin: "2024-01-05",
        end: "2024-02-06",
        actual: [usd("100")],
        budget: [],
        difference: [usd("100")],
        percent: null,
      },
      {
        kind: "budget-total",
        begin: "2024-01-05",
        end: "2024-02-06",
        actual: [],
        budget: [],
        difference: [],
        percent: null,
      },
    ]);
  });

  it.each([
    [["--unbudgeted"], "2024-01-05 2024-02-06"],
    [["--add-budget", "--now", "2024-01-20"], "2024-01-05 2024-02-06"],
    [["--add-budget", "--now", "2024-04-10"], "2024-01-05 2024-04-11"],
    [["--add-budget", "-b", "2024-01-20"], "2024-01-20 2024-02-06"],
    [["--add-budget", "-e", "2024-02-01"], "2024-01-05 2024-02-01"],
    [["--add-budget", "-p", "2024"], "2024-01-01 2025-01-01"],
  ])("takes a bound asked for in place of the journal's, under %j", async (args, span) => {
    expect((await spanOf("unplanned", args)).at(-1)).toBe(span);
  });

  it.each([[["--add-budget"]], [["--unbudgeted", "--monthly"]], [["--add-budget", "-p", "2024"]]])(
    "gives no rows for a journal with no transaction under %j",
    async (args) => {
      expect(await budget("nothing", args)).toMatchObject({ text: "", rows: [] });
    },
  );

  it("runs to a transaction dated years ahead, never to today's date", async () => {
    expect((await spanOf("unplannedAhead", ["--add-budget"])).at(-1)).toBe("2024-01-05 2030-06-16");
  });

  it.each([
    [["--add-budget", "-b", "2025-01-01"]],
    [["--add-budget", "-p", "2025"]],
    [["--add-budget", "-p", "from 2024-01-10 to 2024-02-01"]],
    [["--unbudgeted", "Income"]],
    [["--add-budget", "--monthly", "Income"]],
  ])("gives no rows when %j selects no posting", async (args) => {
    expect(await budget("unplanned", args)).toMatchObject({ text: "", rows: [] });
  });

  it("gives an interval after the last transaction a total row alone when --now runs on to it", async () => {
    const { text, rows } = await budget("unplanned", [
      "--add-budget",
      "--monthly",
      "--now",
      "2024-04-10",
      "--flat",
    ]);
    expect(rows.map((row) => [row.kind, row.begin, row.end, row.account, row.actual])).toEqual([
      ["budget-account", "2024-01-01", "2024-02-01", "Assets:Bank:Checking", [usd("-10")]],
      ["budget-account", "2024-01-01", "2024-02-01", "Expenses:Food", [usd("10")]],
      ["budget-total", "2024-01-01", "2024-02-01", undefined, []],
      ["budget-account", "2024-02-01", "2024-03-01", "Assets:Bank:Checking", [usd("-100")]],
      ["budget-account", "2024-02-01", "2024-03-01", "Expenses:Rent", [usd("100")]],
      ["budget-total", "2024-02-01", "2024-03-01", undefined, []],
      ["budget-total", "2024-03-01", "2024-04-01", undefined, []],
      ["budget-total", "2024-04-01", "2024-05-01", undefined, []],
    ]);
    expect(text.split("\n\n").map((block) => block.split("\n")[0])).toEqual([
      "2024-01-01 - 2024-01-31",
      "2024-02-01 - 2024-02-29",
      "2024-03-01 - 2024-03-31",
      "2024-04-01 - 2024-04-30",
    ]);
  });

  it("spans a first budget's own intervals once the journal has one", async () => {
    expect((await spanOf("firstBudget", ["--add-budget"])).at(-1)).toBe("2024-01-01 2025-01-01");
  });
});

describe("budget report accounts budgeted whatever the patterns select", () => {
  // Food:Fruit is budgeted through Food's periodic posting, so it is never unbudgeted; without Food's posting selected,
  // its spending has no budget line to show on. Ledger 3.4.1 prints the same.
  it.each([
    [["Fruit"]],
    [["--add-budget", "Fruit"]],
    [["--unbudgeted", "Fruit"]],
    [["--add-budget", "--flat", "Fruit"]],
    [["--add-budget", "--depth", "1", "Fruit"]],
  ])("gives no rows under %j, the sub-account's budget not selected", async (args) => {
    expect(await budget("plan", args)).toMatchObject({ text: "", rows: [] });
  });

  it("shows nothing unbudgeted beside a selected budget when the other account is budgeted", async () => {
    const { text, rows } = await budget("plan", ["--unbudgeted", "Travel", "Fruit"]);
    expect(text).toBe("");
    expect(rows.map((row) => [row.kind, row.actual])).toEqual([["budget-total", []]]);
  });

  it.each([["--add-budget"], ["--unbudgeted"]])(
    "shows only the unbudgeted account beside a budgeted one whose budget is not selected, under %s",
    async (flag) => {
      const { text, rows } = await budget("plan", [flag, "Fruit", "Fun"]);
      expect(text).toBe(lines("   USD 30.00            0    USD 30.00        Expenses:Fun"));
      expect(rows.map((row) => [row.kind, row.account, row.actual])).toEqual([
        ["budget-account", "Expenses:Fun", [usd("30.00")]],
        ["budget-total", undefined, [usd("30.00")]],
      ]);
    },
  );

  it("leaves a budgeted sub-account out beside a selected budget of another account", async () => {
    expect(await textOf("plan", ["--add-budget", "Travel", "Fruit"])).toBe(
      lines("  USD 300.00  USD 1200.00  USD -900.00   25%  Expenses:Travel"),
    );
  });
});

describe("budget report arguments", () => {
  it.each([
    [["--flat", "--depth", "1"], '"--flat" or "--depth"'],
    [["-S", "total"], '"-S"'],
    [["-V"], '"-V"'],
    [["--now", "2024-13-01"], '"--now"'],
    [["--add-budget", "--unbudgeted"], '"--add-budget" or "--unbudgeted"'],
    [["@Grocer"], "no payee pattern"],
  ])("refuses %j", async (args, named) => {
    const run = await host.run(journalSetOf(parse(journals.plan)));
    expect(() => run.report("budget", args)).toThrow(ReportArgsError);
    expect(() => run.report("budget", args)).toThrow(named);
  });
});

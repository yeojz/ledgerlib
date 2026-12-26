import { createHost, parse } from "@ledgerlib/core";
import type { Amount, CalendarDate } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { formatDate } from "../calendar-date/format-date.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { budgetPlugin } from "./budget.js";
import { alignedRange, instanceDates } from "./budget-instances.js";
import type { BudgetEntry } from "./budget-instances.js";
import { budgetPercent } from "./budget-percent.js";
import {
  amountBound,
  blockCount,
  instanceBound,
  maxBudgetRows,
  rowBound,
} from "./budget-summary.js";
import { ReportTooLongError } from "../report-args/report-too-long-error.js";
import { addDays } from "../calendar-date/calendar-arithmetic.js";

const day = (text: string): CalendarDate => {
  const [year = 0, month = 0, date = 0] = text.split("-").map(Number);
  return { year, month, day: date };
};

const entry = (interval: BudgetEntry["interval"], begin?: string, end?: string): BudgetEntry => ({
  interval,
  begin: begin === undefined ? undefined : day(begin),
  end: end === undefined ? undefined : day(end),
  postings: [],
});

const datesOf = (budget: BudgetEntry, begin: string, end: string): readonly string[] =>
  instanceDates(budget, { begin: day(begin), end: day(end) }).map(formatDate);

describe("instanceDates", () => {
  it("dates each interval on its first day, weeks on Sunday", () => {
    expect(datesOf(entry("month"), "2024-01-01", "2024-04-01")).toEqual([
      "2024-01-01",
      "2024-02-01",
      "2024-03-01",
    ]);
    expect(datesOf(entry("week"), "2024-01-01", "2024-02-01")).toEqual([
      "2024-01-07",
      "2024-01-14",
      "2024-01-21",
      "2024-01-28",
    ]);
    expect(datesOf(entry("quarter"), "2024-02-01", "2025-01-01")).toEqual([
      "2024-04-01",
      "2024-07-01",
      "2024-10-01",
    ]);
    expect(datesOf(entry("day"), "2024-02-28", "2024-03-02")).toEqual([
      "2024-02-28",
      "2024-02-29",
      "2024-03-01",
    ]);
  });

  it("dates the first budget on a begin within an interval, then on each interval's first day", () => {
    expect(datesOf(entry("month", "2024-01-31"), "2024-01-01", "2024-04-01")).toEqual([
      "2024-01-31",
      "2024-02-01",
      "2024-03-01",
    ]);
    expect(datesOf(entry("week", "2024-01-03"), "2024-01-01", "2024-01-15")).toEqual([
      "2024-01-03",
      "2024-01-07",
      "2024-01-14",
    ]);
  });

  it("dates nothing before a begin that falls after the range starts, nor once on a begin before it", () => {
    expect(datesOf(entry("month", "2024-01-15"), "2024-02-10", "2024-04-01")).toEqual([
      "2024-03-01",
    ]);
    expect(datesOf(entry("month", "2024-01-01"), "2024-01-01", "2024-03-01")).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
  });

  it("stops before the entry's end and the range's end, whichever comes first", () => {
    expect(datesOf(entry("month", undefined, "2024-03-01"), "2024-01-01", "2024-06-01")).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
    expect(datesOf(entry("month", undefined, "2024-09-01"), "2024-01-01", "2024-03-01")).toEqual([
      "2024-01-01",
      "2024-02-01",
    ]);
  });

  it("dates nothing when the entry begins where the range ends", () => {
    expect(datesOf(entry("month", "2024-04-01"), "2024-01-01", "2024-04-01")).toEqual([]);
  });

  it("dates nothing when the entry's bounds leave none of the range", () => {
    expect(datesOf(entry("month", "2025-01-01"), "2024-01-01", "2024-06-01")).toEqual([]);
    expect(datesOf(entry("month", undefined, "2024-01-01"), "2024-01-01", "2024-06-01")).toEqual(
      [],
    );
  });
});

describe("alignedRange", () => {
  it("runs from the start of the interval holding the first day to the end of the one holding the last", () => {
    const range = alignedRange("quarter", day("2024-02-10"), day("2024-05-20"));
    expect([formatDate(range.begin), formatDate(range.end)]).toEqual(["2024-01-01", "2024-07-01"]);
    const year = alignedRange("year", day("2024-12-31"), day("2024-12-31"));
    expect([formatDate(year.begin), formatDate(year.end)]).toEqual(["2024-01-01", "2025-01-01"]);
  });
});

const usd = (quantity: bigint, scale = 2): Amount => ({ commodity: "USD", quantity, scale });

describe("budgetPercent", () => {
  it("divides exactly before rounding half to even, whatever the scales", () => {
    expect(budgetPercent([usd(25n, 0)], [usd(10_00n)])).toBe(250);
    expect(budgetPercent([usd(125n, 1)], [usd(100_00n)])).toBe(12);
    expect(budgetPercent([usd(135n, 1)], [usd(100_00n)])).toBe(14);
    expect(budgetPercent([usd(-1n, 0)], [usd(300n, 0)])).toBe(0);
    expect(budgetPercent([usd(-2n, 0)], [usd(300n, 0)])).toBe(-1);
    expect(budgetPercent([usd(1n, 0)], [usd(-300n, 0)])).toBe(0);
    expect(budgetPercent([usd(-15n, 0)], [usd(-1000n, 0)])).toBe(2);
  });

  it("is 0 for nothing spent against a budget", () => {
    expect(budgetPercent([], [usd(100n)])).toBe(0);
  });

  it("is null without a budget to divide by", () => {
    const eur: Amount = { commodity: "EUR", quantity: 100n, scale: 0 };
    expect(budgetPercent([usd(1n)], [])).toBeNull();
    expect(budgetPercent([usd(1n)], [usd(0n)])).toBeNull();
    expect(budgetPercent([usd(1n)], [usd(1n), eur])).toBeNull();
    expect(budgetPercent([usd(1n), eur], [usd(1n)])).toBeNull();
    expect(budgetPercent([eur], [usd(1n)])).toBeNull();
  });
});

describe("a budget beside resolved journal postings", () => {
  const shared = "Assets:Shared:Household";
  const host = createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(new Map([["groceries", "Expenses:Food"]])),
      budgetPlugin,
    ],
  });
  const journal = [
    "~ monthly",
    `    ${shared}  100 SGD`,
    "    Assets:Bank:Checking",
    "",
    "~ monthly",
    "    Assets:Bank  10 SGD",
    "    Equity:Plan",
    "",
    "2024-01-05 Groceries",
    `    ${shared}  30 SGD`,
    "    ; link: groceries",
    "    Assets:Bank:Checking",
    "",
    "2024-01-06 Groceries",
    "    Assets:Trip  20 SGD",
    "    ; link: groceries",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
  const accountsOf = async (args: readonly string[]) => {
    const run = await host.run(journalSetOf(parse(journal)));
    return run
      .report("budget", args)
      .rows.filter((row) => row.kind === "budget-account")
      .map((row) => [row.account, row.actual]);
  };

  it("counts a resolved posting against the nearest budgeted account above its local account", async () => {
    expect(await accountsOf(["--flat", "Shared"])).toEqual([
      [shared, [{ commodity: "SGD", quantity: "30" }]],
    ]);
  });

  it("shows an unbudgeted resolved posting under its displayed name", async () => {
    // No periodic transaction names Assets:Trip or an account above it.
    expect(await accountsOf(["--unbudgeted", "--flat", "Food", "Plan"])).toEqual([
      ["Assets:Trip:@:Expenses:Food", [{ commodity: "SGD", quantity: "20" }]],
    ]);
  });

  it("keeps a resolved posting budgeted when the patterns leave out its local account's budget", async () => {
    expect(await accountsOf(["--add-budget", "--flat", "Household:.:Expenses"])).toEqual([]);
  });
});

const usdFields = (quantity: string) => [{ commodity: "USD", quantity }];

describe("resolved journal postings in the budget report's tree", () => {
  const shared = "Assets:Shared:Household";
  const host = createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(
        new Map([
          ["groceries", "Expenses:Food"],
          ["rent", "Expenses:Rent"],
        ]),
      ),
      budgetPlugin,
    ],
  });
  const journal = [
    "~ monthly",
    "    Expenses:Misc  10 SGD",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Groceries",
    `    ${shared}  30 SGD`,
    "    ; link: groceries",
    "    Assets:Bank:Checking",
    "",
    "2024-01-06 Rent",
    `    ${shared}  40 SGD`,
    "    ; link: rent",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it.each([
    ["--add-budget", 1, "    Shared:Household\n"],
    ["--unbudgeted", 0, "  Assets:Shared:Household\n"],
  ])(
    "keeps each remote account one segment under %s, as the balance prints it",
    async (flag, depth, label) => {
      const report = (await host.run(journalSetOf(parse(journal)))).report("budget", [
        "-p",
        "2024-01",
        flag,
      ]);
      const shown = report.rows
        .filter((row) => row.kind === "budget-account")
        .map((row) => [row["account"], row["depth"]])
        .filter(([account]) => String(account).startsWith("Assets:Shared"));
      expect(shown).toEqual([
        [shared, depth],
        [`${shared}:@:Expenses:Food`, depth + 1],
        [`${shared}:@:Expenses:Rent`, depth + 1],
      ]);
      const indent = " ".repeat(2 * depth + 2);
      expect(report.text).toContain(label);
      expect(report.text).toContain(`${indent}@:Expenses:Food\n`);
      expect(report.text).toContain(`${indent}@:Expenses:Rent\n`);
    },
  );
});

describe("the budget report's period without one given", () => {
  const host = createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(new Map()),
      budgetPlugin,
    ],
  });

  it("takes the earliest begin and the latest end of the entries' spans, whatever their order", async () => {
    // The monthly span runs from March to April, the yearly one over 2024, so the union is the year.
    const journal = [
      "~ monthly",
      "    Expenses:Food  USD 100",
      "    Assets:Bank:Checking",
      "",
      "~ yearly",
      "    Expenses:Travel  USD 1200",
      "    Assets:Bank:Checking",
      "",
      "2024-03-15 Grocer",
      "    Expenses:Food  USD 10",
      "    Assets:Bank:Checking",
      "",
      "2024-04-10 Grocer",
      "    Expenses:Food  USD 20",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const rows = (await host.run(journalSetOf(parse(journal)))).report("budget", [
      "--monthly",
      "Expenses",
    ]).rows;
    const totals = rows.filter((row) => row.kind === "budget-total");
    expect(totals).toHaveLength(12);
    expect(totals[0]).toMatchObject({
      begin: "2024-01-01",
      end: "2024-02-01",
      budget: usdFields("1200"),
    });
    expect(totals.at(-1)).toMatchObject({ begin: "2024-12-01", end: "2025-01-01", budget: [] });
    expect(totals[2]).toMatchObject({ begin: "2024-03-01", budget: usdFields("100") });
    expect(totals[4]).toMatchObject({ begin: "2024-05-01", budget: [] });
  });
});

describe("the budget report's span", () => {
  const plan = [
    "~ monthly",
    "    Expenses:Food  USD 100",
    "    Assets:Bank:Checking",
    "",
    "~ biweekly",
    "    Expenses:Rent  USD 500",
    "    Assets:Bank:Checking",
    "",
  ];
  const spending = [
    "2024-01-05 Grocer",
    "    Expenses:Food  USD 10",
    "    Assets:Bank:Checking",
    "",
    "2024-03-05 Grocer",
    "    Expenses:Food  USD 20",
    "    Assets:Bank:Checking",
    "",
  ];
  const lowered = createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(new Map()),
      budgetPlugin,
    ],
    rules: {
      "budget/unsupported-period": "warning",
      "budget/no-interval": "off",
      "budget/empty-posting": "off",
    },
  });
  const totalsOf = async (lines: readonly string[], args: readonly string[]) => {
    const run = await lowered.run(journalSetOf(parse(lines.join("\n"))));
    return run
      .report("budget", ["Food", "Rent", ...args])
      .rows.filter((row) => row.kind === "budget-total")
      .map((row) => [row.begin, row.end, row.budget]);
  };

  it("takes the bound a period leaves out from the journal", async () => {
    expect(await totalsOf([...plan, ...spending], ["-b", "2024-02"])).toEqual([
      ["2024-02-01", "2024-04-01", usdFields("200")],
    ]);
    expect(await totalsOf([...plan, ...spending], ["-e", "2024-02"])).toEqual([
      ["2024-01-01", "2024-02-01", usdFields("100")],
    ]);
  });

  it("reads --now alone when the journal has no transaction", async () => {
    expect(await totalsOf(plan, ["--now", "2024-03-10"])).toEqual([
      ["2024-03-01", "2024-04-01", usdFields("100")],
    ]);
    expect(await totalsOf(plan, [])).toEqual([]);
  });

  it("budgets nothing for a period with no interval that a lowered rule lets through", async () => {
    const noInterval = [
      "~ from 2024-01",
      "    Expenses:Food  USD 7",
      "    Assets:Bank:Checking",
      "",
    ];
    expect(await totalsOf([...plan, ...noInterval, ...spending], [])).toEqual([
      ["2024-01-01", "2024-04-01", usdFields("300")],
    ]);
  });

  it("makes the account of a lowered empty posting budgeted, with nothing budgeted", async () => {
    const empty = ["~ monthly", "    Expenses:Rent", ""];
    const run = await lowered.run(
      journalSetOf(
        parse(
          [
            ...plan,
            ...empty,
            "2024-01-09 Landlord",
            "    Expenses:Rent:Deposit  USD 40",
            "    Assets:Bank:Checking",
            "",
          ].join("\n"),
        ),
      ),
    );
    const rows = run.report("budget", ["--flat", "Rent"]).rows;
    expect(rows.map((row) => [row.kind, row.account, row.actual, row.budget])).toEqual([
      ["budget-account", "Expenses:Rent", usdFields("40"), []],
      ["budget-total", undefined, usdFields("40"), []],
    ]);
  });

  it("budgets nothing for a period a lowered rule lets through unread", async () => {
    expect(await totalsOf([...plan, ...spending], [])).toEqual([
      ["2024-01-01", "2024-04-01", usdFields("300")],
    ]);
  });
});

const daysAfter1400 = (count: number) => formatDate(addDays(day("1400-01-01"), count));

// A posting to an account the budget does not name, on a given day.
const other = (date: string) =>
  [`${date} Shop`, "    Expenses:Other  USD 1", "    Assets:Bank:Checking", ""].join("\n");

describe("the cap on rows", () => {
  it.each([
    // A total row per block, and at most two account rows for each account a block holds amounts for.
    [10, 30, 2, 50],
    [10, 15, 2, 40],
    [1, 0, 0, 1],
  ])(
    "bounds %i blocks over %i amounts of %i accounts at %i rows",
    (blocks, amounts, accounts, rows) => {
      expect(rowBound(blocks, amounts, accounts)).toBe(rows);
    },
  );

  it.each([
    ["hide", 21],
    ["add", 21],
    ["only", 5],
  ] as const)(
    "bounds the amounts under %s, each entry's budgets at most once a block",
    (unbudgeted, amounts) => {
      const entries = [
        { instances: 3, postings: 2 },
        { instances: 40, postings: 1 },
      ];
      expect(amountBound(10, entries, unbudgeted, 5)).toBe(amounts);
    },
  );

  it.each([
    ["day", undefined, undefined, "2024-01-01", "2024-01-11", 10],
    ["day", "2024-01-05", undefined, "2024-01-01", "2024-01-11", 6],
    ["day", undefined, "2024-01-05", "2024-01-01", "2024-01-11", 4],
    ["day", "2023-12-01", "2025-01-01", "2024-01-01", "2024-01-11", 10],
    ["month", "2024-01-15", undefined, "2024-01-01", "2024-04-01", 3],
    ["day", "2024-02-01", undefined, "2024-01-01", "2024-01-11", 0],
    ["day", undefined, "2024-01-01", "2024-01-01", "2024-01-11", 0],
    ["month", undefined, "2024-01-15", "2024-01-15", "2024-03-01", 0],
  ] as const)(
    "bounds a %s budget from %s until %s over %s to %s at %i dates",
    (interval, begin, end, from, until, count) => {
      const bounded = {
        interval,
        begin: begin === undefined ? undefined : day(begin),
        end: end === undefined ? undefined : day(end),
      };
      const range = { begin: day(from), end: day(until) };
      expect(instanceBound(bounded, range)).toBe(count);
      expect(instanceDates({ ...bounded, postings: [] }, range).length).toBeLessThanOrEqual(count);
    },
  );

  const capHost = createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(new Map()),
      budgetPlugin,
    ],
  });
  const daily = ["~ daily", "    Expenses:Food  USD 1", "    Assets:Bank:Checking", ""].join("\n");
  // Each day of a daily budget over two accounts bounds five rows: its total, and two for each account.
  const days = maxBudgetRows / 5;

  it("builds a report whose bound is the cap, leaving out a posting after its period", async () => {
    const run = await capHost.run(journalSetOf(parse(`${daily}\n${other(daysAfter1400(days))}`)));
    const rows = run.report("budget", [
      "--daily",
      "-p",
      `from 1400-01-01 to ${daysAfter1400(days)}`,
    ]).rows;
    expect(rows.filter((row) => row.kind === "budget-total")).toHaveLength(days);
  });

  it("counts the postings the report reads, and their accounts, towards the bound", async () => {
    // Two postings, one to a third account, add four rows to the bound: past the cap by four.
    const run = await capHost.run(journalSetOf(parse(`${daily}\n${other("1400-01-01")}`)));
    expect(() =>
      run.report("budget", ["--daily", "-p", `from 1400-01-01 to ${daysAfter1400(days)}`]),
    ).toThrow(`could give up to ${(maxBudgetRows + 4).toLocaleString("en-GB")} rows`);
  });

  it("refuses a report whose bound passes the cap before building any block, as an answer too long", async () => {
    const run = await capHost.run(journalSetOf(parse(daily)));
    const started = Date.now();
    const asked = () =>
      run.report("budget", ["--daily", "-p", `from 1400-01-01 to ${daysAfter1400(days + 1)}`]);
    expect(asked).toThrow(ReportTooLongError);
    expect(asked).toThrow(
      `The budget report could give up to ${(maxBudgetRows + 5).toLocaleString("en-GB")} rows, more than the ${maxBudgetRows.toLocaleString("en-GB")} it builds in one answer, so it builds none. Ask for fewer rows, with account patterns, a shorter period or a longer interval.`,
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("leaves the budgets out of the bound when it shows unbudgeted accounts alone", async () => {
    const run = await capHost.run(journalSetOf(parse(daily)));
    const rows = run.report("budget", [
      "--daily",
      "--unbudgeted",
      "-p",
      `from 1400-01-01 to ${daysAfter1400(days + 1)}`,
    ]).rows;
    expect(rows).toHaveLength(days + 1);
  });

  it("refuses at once a daily budget over ten accounts and a thousand years", async () => {
    const accounts = Array.from({ length: 10 }, (_, index) => `    Expenses:Item${index}  USD 1`);
    const journal = [
      "~ daily",
      ...accounts,
      "    Assets:Bank:Checking",
      "",
      "2000-01-01 Shop",
      "    Expenses:Item0  USD 5",
      "    Assets:Bank:Checking",
      "",
      "3000-01-01 Shop",
      "    Expenses:Item0  USD 5",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const run = await capHost.run(journalSetOf(parse(journal)));
    const started = Date.now();
    expect(() => run.report("budget", ["--daily"])).toThrow(ReportTooLongError);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it.each([
    [undefined, "2024-01-15", "2031-06-02", 1],
    ["day", "2024-01-15", "2024-01-16", 1],
    ["day", "2024-02-28", "2024-03-02", 3],
    ["week", "2024-01-10", "2024-01-14", 1],
    ["week", "2024-01-10", "2024-01-15", 2],
    ["month", "2024-01-15", "2024-02-01", 1],
    ["month", "2024-01-15", "2024-02-02", 2],
    ["month", "2023-11-01", "2025-03-01", 16],
    ["quarter", "2024-02-15", "2024-04-01", 1],
    ["quarter", "2024-02-15", "2024-04-02", 2],
    ["year", "2024-06-01", "2026-01-01", 2],
    ["year", "2024-06-01", "2026-01-02", 3],
  ] as const)(
    "counts the %s blocks from %s to %s as %i without listing them",
    (interval, begin, end, blocks) => {
      expect(blockCount({ begin: day(begin), end: day(end) }, interval)).toBe(blocks);
    },
  );

  it.each([
    ["--daily", "from 2024-01-01 to 2024-03-01", 60],
    ["--weekly", "from 2023-12-31 to 2024-03-03", 9],
    ["--monthly", "from 2024-01 to 2025-03", 14],
    ["--quarterly", "from 2024-01 to 2025-04", 5],
    ["--yearly", "from 2020 to 2025", 5],
  ])("counts the blocks of %s %s as %i", async (flag, period, blocks) => {
    const run = await capHost.run(journalSetOf(parse(daily)));
    const totals = run.report("budget", [flag, "-p", period]).rows;
    expect(totals.filter((row) => row.kind === "budget-total")).toHaveLength(blocks);
  });
});

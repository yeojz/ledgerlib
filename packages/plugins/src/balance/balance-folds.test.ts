import { createHost, parse } from "@ledgerlib/core";
import type { RunResult } from "@ledgerlib/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as CommodityTotals from "../commodity-totals/commodity-totals.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { balancePlugin } from "./balance.js";

// Count the postings the balance report measures, and the walks that collect its commodities.
const counted = vi.hoisted(() => ({ postings: 0, commodityWalks: 0 }));

vi.mock("../commodity-totals/commodity-totals.js", async (importOriginal) => {
  const totals = await importOriginal<typeof CommodityTotals>();
  return {
    ...totals,
    measuredAmountsOfPosting: (...rest: Parameters<typeof totals.measuredAmountsOfPosting>) => {
      counted.postings += 1;
      return totals.measuredAmountsOfPosting(...rest);
    },
    measuredCommodities: (...rest: Parameters<typeof totals.measuredCommodities>) => {
      counted.commodityWalks += 1;
      return totals.measuredCommodities(...rest);
    },
  };
});

const source = [
  "P 2024-01-01 EUR USD 1.10",
  "P 2024-03-01 EUR USD 1.20",
  "",
  "2024-01-05 Example Grocer",
  "    Expenses:Food:Groceries        USD 50.00",
  "    Assets:Bank:Checking",
  "",
  "2024-01-20 Example Cafe",
  "    Expenses:Food:Dining           EUR 20.00 @ USD 1.10",
  "    Assets:Bank:Checking",
  "",
  "2024-02-03 Example Grocer",
  "    Assets:Shared:Household        USD 40.00",
  "    ; link: groceries",
  "    Assets:Bank:Checking",
  "",
  "2024-02-15 Example Employer",
  "    Assets:Bank:Checking           USD 1000.00",
  "    Income:Salary",
  "",
  "2024-03-31 Example Rail",
  "    Expenses:Transport             USD 30.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const postingCount = 10;

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    journalReferencesTestPlugin(new Map([["groceries", "Expenses:Food"]])),
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

async function freshRun(): Promise<RunResult> {
  const run = await host.run(journalSetOf(parse(source)));
  counted.postings = 0;
  counted.commodityWalks = 0;
  return run;
}

/**
 * A run whose first balance is already asked, over a period with no posting, so the requests a
 * test makes are kept as every request after a run's first is.
 */
async function spentRun(): Promise<RunResult> {
  const run = await freshRun();
  folded(run, ["-b", "2030-01-01"]);
  return run;
}

/** The postings measured and the commodity walks made while answering `args` on `run`. */
function folded(run: RunResult, args: readonly string[]): { postings: number; walks: number } {
  counted.postings = 0;
  counted.commodityWalks = 0;
  run.report("balance", args);
  return { postings: counted.postings, walks: counted.commodityWalks };
}

/** The text and rows of `args` on `run`, as one string to compare byte for byte. */
function answered(run: RunResult, args: readonly string[]): string {
  const { text, rows } = run.report("balance", args);
  return JSON.stringify({ text, rows });
}

const now = ["--now", "2024-06-30"];

beforeEach(() => {
  counted.postings = 0;
  counted.commodityWalks = 0;
});

describe("a run's first balance", () => {
  it("measures every posting once", async () => {
    const run = await freshRun();
    expect(folded(run, [])).toEqual({ postings: postingCount, walks: 1 });
  });

  // As on main, so a command-line run, which asks one balance, does no more than it did.
  it("measures only the postings its account patterns match", async () => {
    const run = await freshRun();
    expect(folded(run, ["^Expenses"])).toEqual({ postings: 3, walks: 1 });
  });

  it("keeps nothing", async () => {
    const run = await freshRun();
    folded(run, []);
    expect(folded(run, [])).toEqual({ postings: postingCount, walks: 1 });
  });

  it("is counted per run, whatever its selection", async () => {
    const run = await freshRun();
    folded(run, ["-b", "2024-03-01"]);
    // The second request of the run folds the whole selection, every account, and keeps it.
    expect(folded(run, ["^Expenses"])).toEqual({ postings: postingCount, walks: 1 });
    expect(folded(run, ["^Expenses"])).toEqual({ postings: 0, walks: 0 });
    expect(folded(run, [])).toEqual({ postings: 0, walks: 0 });
  });

  it("starts again in every run", async () => {
    const first = await freshRun();
    folded(first, []);
    folded(first, []);
    expect(folded(await freshRun(), ["^Expenses"]).postings).toBe(3);
  });
});

describe("the balance fold held for a run", () => {
  it("folds no posting for another balance over the same selection", async () => {
    const run = await spentRun();
    expect(folded(run, [])).toEqual({ postings: postingCount, walks: 1 });
    expect(folded(run, [])).toEqual({ postings: 0, walks: 0 });
  });

  it("folds again for a different selection", async () => {
    const run = await spentRun();
    folded(run, []);
    expect(folded(run, ["-b", "2024-02-01"]).postings).toBeGreaterThan(0);
  });

  // Each pair differs in one field of the selection, so the second request is not answered from the first.
  it.each<[string, readonly string[], readonly string[]]>([
    ["a begin date", [], ["-b", "2024-02-01"]],
    ["another begin date", ["-b", "2024-02-01"], ["-b", "2024-03-01"]],
    ["an end date", [], ["-e", "2024-03-01"]],
    ["another end date", ["-e", "2024-03-01"], ["-e", "2024-04-01"]],
    ["a period", [], ["-p", "2024-02"]],
    ["another period", ["-p", "2024-02"], ["-p", "2024-03"]],
    ["a payee pattern", [], ["@Grocer"]],
    ["another payee pattern", ["@Grocer"], ["@Cafe"]],
    ["payee patterns after and", ["Food", "and", "@Grocer"], ["Food", "and", "@Cafe"]],
    ["the basis", [], ["-B"]],
    ["the basis under valuation", ["-V", ...now], ["-B", "-V", ...now]],
  ])("misses on %s", async (_field, first, second) => {
    const run = await spentRun();
    folded(run, first);
    const alone = folded(await spentRun(), second).postings;
    expect(alone).toBeGreaterThan(0);
    expect(folded(run, second).postings).toBe(alone);
    // Once folded, the second selection is held beside the first.
    expect(folded(run, second).postings).toBe(0);
    expect(folded(run, first).postings).toBe(0);
  });

  // Each pair differs only in what is applied after the fold, so the second request folds nothing.
  it.each<[string, readonly string[], readonly string[]]>([
    ["an account pattern", [], ["Expenses"]],
    ["another account pattern", ["Expenses"], ["Assets"]],
    ["a resolved account's pattern", [], ["Household:@:Expenses"]],
    ["a depth", [], ["--depth", "1"]],
    ["a sort", [], ["-S", "total"]],
    ["a flat list", [], ["--flat"]],
    ["a flat list's pattern and sort", ["--flat"], ["--flat", "-S", "-total", "Expenses"]],
    ["a market valuation", [], ["-V", ...now]],
    ["another valuation date", ["-V", ...now], ["-V", "--now", "2024-02-01"]],
    ["an exchange commodity", ["-V", ...now], ["-X", "USD", ...now]],
    ["a period written as its bounds", ["-p", "2024-02"], ["-b", "2024-02-01", "-e", "2024-03-01"]],
    ["account patterns before and", ["Food", "and", "@Grocer"], ["Assets", "and", "@Grocer"]],
    ["a basis report's pattern", ["-B"], ["-B", "Assets"]],
  ])("hits on %s", async (_field, first, second) => {
    const run = await spentRun();
    folded(run, first);
    expect(folded(run, second)).toEqual({ postings: 0, walks: 0 });
    // Answered from the first request's fold, as a run that folds for it alone answers it.
    expect(answered(run, second)).toBe(answered(await freshRun(), second));
  });
});

describe("a resolved account in the fold kept", () => {
  // Matched on its shown name, `Local:@:Remote`, not on the local account's alone.
  it("is shown when an account pattern names its remote account", async () => {
    const run = await spentRun();
    folded(run, []);
    expect(folded(run, ["Household:@:Expenses"])).toEqual({ postings: 0, walks: 0 });
    expect(run.report("balance", ["Household:@:Expenses"]).text).toBe(
      "           USD 40.00  Assets:Shared:Household:@:Expenses:Food\n",
    );
  });
});

describe("the selections kept", () => {
  const selections = [[], ["-b", "2024-01-10"], ["-b", "2024-01-25"], ["-b", "2024-02-10"]];
  const fifth = ["-b", "2024-03-01"];

  it("keeps four selections", async () => {
    const run = await spentRun();
    for (const args of selections) {
      folded(run, args);
    }
    for (const args of selections) {
      expect(folded(run, args).postings, args.join(" ")).toBe(0);
    }
  });

  it("drops the least recently used selection for a fifth", async () => {
    const run = await spentRun();
    for (const args of selections) {
      folded(run, args);
    }
    folded(run, fifth);
    expect(folded(run, selections[1] ?? []).postings).toBe(0);
    expect(folded(run, selections[0] ?? []).postings).toBe(postingCount);
  });

  it("counts a hit as a use", async () => {
    const run = await spentRun();
    for (const args of selections) {
      folded(run, args);
    }
    folded(run, selections[0] ?? []);
    folded(run, fifth);
    expect(folded(run, selections[0] ?? []).postings).toBe(0);
    expect(folded(run, selections[1] ?? []).postings).toBeGreaterThan(0);
  });
});

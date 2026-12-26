import { createHost, parse } from "@ledgerlib/core";
import type * as Columns from "@ledgerlib/core/columns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { balancingPlugin } from "./balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

/*
 * Balancing walks the transactions table's rows and makes a transaction's view only to fill an
 * elided posting, to report a transaction, or to redo one with bigints. Counted by wrapping the
 * `transaction` of `viewsOf`, which every plugin makes a transaction's view with.
 */

const made = vi.hoisted(() => ({ views: 0 }));

vi.mock("@ledgerlib/core/columns", async (importOriginal) => {
  const columns = await importOriginal<typeof Columns>();
  return {
    ...columns,
    viewsOf: (tables: Parameters<typeof columns.viewsOf>[0]) => {
      const views = columns.viewsOf(tables);
      return {
        ...views,
        transaction: (row: number) => {
          made.views += 1;
          return views.transaction(row);
        },
      };
    },
  };
});

beforeEach(() => {
  made.views = 0;
});

function entry(payee: string, ...postings: readonly string[]): string {
  return [`2026-01-01 ${payee}`, ...postings.map((posting) => `    ${posting}`), ""].join("\n");
}

const groceries = entry("Groceries", "Expenses:Food  20 SGD", "Assets:Bank:Checking  -20 SGD");
const rent = entry("Rent", "Expenses:Rent  1000 SGD", "Assets:Bank:Checking  -1000 SGD");
const bought = entry(
  "Bought",
  "Assets:Brokerage  4 ABC @ 25 SGD",
  "Assets:Bank:Checking  -100 SGD",
);
const elided = entry("Fuel", "Expenses:Transport  50 SGD", "Assets:Bank:Checking");
const unbalanced = entry("Typo", "Expenses:Food  20 SGD", "Assets:Bank:Checking  -15 SGD");
const large = entry(
  "Large",
  "Assets:Bank:Checking  1234567890123456789 SGD",
  "Equity:Opening  -1234567890123456789 SGD",
);

async function viewsMade(...entries: readonly string[]) {
  const host = createHost({ plugins: [commoditiesPlugin, balancingPlugin] });
  const result = await host.run(journalSetOf(parse(entries.join("\n"))));
  return { views: made.views, codes: result.diagnostics.map((found) => found.code) };
}

describe("transaction views balancing makes", () => {
  it("makes none for a journal whose amounts are written and balance", async () => {
    expect(await viewsMade(groceries, rent, bought, groceries)).toEqual({ views: 0, codes: [] });
  });

  it("makes one for each transaction whose elided posting it fills", async () => {
    expect(await viewsMade(groceries, elided, rent, elided)).toEqual({ views: 2, codes: [] });
  });

  it("makes one for each transaction it reports", async () => {
    expect(await viewsMade(groceries, unbalanced, rent)).toEqual({
      views: 1,
      codes: ["balancing/unbalanced"],
    });
  });

  it("makes one each time it redoes a transaction with bigints, in annotate and in validate", async () => {
    expect(await viewsMade(groceries, large, rent)).toEqual({ views: 2, codes: [] });
  });

  it("counts a view made through viewsOf, so a zero above is not a miss", async () => {
    const { viewsOf } = await import("@ledgerlib/core/columns");
    const views = viewsOf(parse(rent).tables);
    expect(views.transaction(0).payee).toBe("Rent");
    expect(made.views).toBe(1);
  });
});

import { createHost, parse } from "@ledgerlib/core";
import type { ReportOutput, ReportPage, RunResult } from "@ledgerlib/core";
import { beforeAll, describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { registerPlugin } from "./register.js";

const plugins = [
  commoditiesPlugin,
  balancingPlugin,
  accountsPlugin,
  unresolvedJournalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
  uuidPlugin,
  registerPlugin,
];

const accounts = [
  "Expenses:Food:Groceries",
  "Expenses:Food:Dining",
  "Expenses:Transport",
  "Assets:Brokerage",
  "Assets:Bank:Savings",
];
const payees = ["Example Grocer", "Example Cafe", "Example Rail", "Example Broker"];

/**
 * An invented journal with what changes a register's rows: dates out of order, several
 * commodities, a cost whose unit price never ends, holdings valued through prices of many
 * decimals that the text rounds, a transaction whose postings to one folded account cancel, and
 * transactions that leave postings out of the account patterns.
 */
function journal(): string {
  const entries: string[] = [
    "P 2024-01-15 ACME USD 1.23456",
    "P 2024-03-01 ACME USD 1.31579",
    "P 2024-02-01 EUR USD 1.0875",
  ];
  for (let index = 0; index < 60; index += 1) {
    const month = String((index % 5) + 1).padStart(2, "0");
    const day = String(((index * 7) % 27) + 1).padStart(2, "0");
    const date = `2024-${month}-${day}`;
    const payee = payees[index % payees.length] ?? "Example";
    const account = accounts[index % accounts.length] ?? "Expenses:Food";
    const lines = [`${date} ${payee} ${String(index)}`];
    if (index % 9 === 0) {
      lines.push("    Assets:Brokerage  3 ACME @@ USD 10.00", "    Assets:Bank:Checking");
    } else if (index % 11 === 0) {
      lines.push(
        "    Expenses:Food:Groceries  USD 4.00",
        "    Expenses:Food:Dining  USD -4.00",
        "    Expenses:Transport  EUR 2.50",
        "    Assets:Bank:Checking  EUR -2.50",
      );
    } else if (index % 4 === 0) {
      lines.push(`    ${account}  EUR ${String(index)}.75`, "    Assets:Bank:Checking");
    } else {
      lines.push(
        `    ${account}  USD ${String(index + 1)}.25`,
        `    Expenses:Transport  USD 1.10`,
        "    Assets:Bank:Checking",
      );
    }
    entries.push(lines.join("\n"));
  }
  return `${entries.join("\n\n")}\n`;
}

let run: RunResult;
const report = (args: readonly string[], page?: ReportPage): ReportOutput =>
  run.report("register", args, page);

beforeAll(async () => {
  run = await createHost({ plugins }).run(journalSetOf(parse(journal())));
});

/** The register shapes a page must reproduce: plain, folded, valued, sorted, by interval, and their mixes. */
const shapes: readonly (readonly string[])[] = [
  [],
  ["--depth", "1"],
  ["--depth", "2"],
  ["-B"],
  ["-V", "--now", "2024-06-01"],
  ["-X", "USD", "--now", "2024-06-01"],
  ["-X", "EUR", "--now", "2024-06-01"],
  ["--sort", "amount"],
  ["--depth", "1", "--sort", "amount"],
  ["--sort", "-date, payee"],
  ["--sort", "account", "--depth", "2"],
  ["--sort", "payee", "-V", "--now", "2024-06-01"],
  ["--monthly"],
  ["--daily"],
  ["--weekly", "--depth", "1"],
  ["--monthly", "--sort", "amount"],
  ["--monthly", "-V", "--now", "2024-06-01"],
  ["--period", "2024-02"],
  ["--begin", "2024-02-10", "--end", "2024-04-01", "--", "Food", "Transport"],
  ["--", "@Cafe"],
  ["--", "Expenses", "and", "@Grocer"],
];

describe("register pages", () => {
  it.each(shapes)(
    "join in order into the whole register %j, rows and text byte for byte",
    (...args) => {
      const whole = report(args);
      expect(whole.rows.length).toBeGreaterThan(2);
      for (const limit of [1, 2, 3, 7, 50]) {
        const rows: unknown[] = [];
        let text = "";
        for (let offset = 0; offset < whole.rows.length; offset += limit) {
          const page = report(args, { offset, limit });
          expect(page.rowCount).toBe(whole.rows.length);
          rows.push(...page.rows);
          text += page.text;
        }
        expect(rows).toEqual(whole.rows);
        expect(text).toBe(whole.text);
      }
    },
  );

  it.each(shapes)(
    "give the same page for a negative offset as for the offset it counts to, %j",
    (...args) => {
      const count = report(args).rows.length;
      for (const back of [1, 3, count, count + 5]) {
        for (const limit of [1, 4]) {
          const start = Math.max(count - back, 0);
          expect(report(args, { offset: -back, limit })).toEqual(
            report(args, { offset: start, limit }),
          );
        }
      }
    },
  );

  it("carries on page N the running total the whole register shows on that row", () => {
    const whole = report(["-V", "--now", "2024-06-01"]).rows;
    const middle = Math.floor(whole.length / 2);
    const page = report(["-V", "--now", "2024-06-01"], { offset: middle, limit: 3 }).rows;
    expect(page.map((row) => row["total"])).toEqual(
      whole.slice(middle, middle + 3).map((row) => row["total"]),
    );
  });

  it("keeps rows exact where the text rounds to the display precision", () => {
    // Converting into EUR divides by the EUR price, so some values have decimals that never end.
    const valued = report(["-X", "EUR", "--now", "2024-06-01"], { offset: 0, limit: 200 });
    const fractions = JSON.stringify(valued.rows).match(/"fraction"/g) ?? [];
    expect(fractions.length).toBeGreaterThan(0);
    expect(valued.rows).toEqual(report(["-X", "EUR", "--now", "2024-06-01"]).rows);
  });

  it("answers each selection from its own index when pages of several are asked in turn", () => {
    const selections = shapes.map((args) => ({ args, whole: report(args).rows }));
    for (let offset = 0; offset < 40; offset += 5) {
      for (const { args, whole } of selections) {
        expect(report(args, { offset, limit: 5 }).rows).toEqual(whole.slice(offset, offset + 5));
      }
    }
  });

  it("gives an empty page past the end, and the row count alone for a limit of 0", () => {
    const count = report([]).rows.length;
    expect(report([], { offset: count, limit: 5 })).toEqual({
      text: "",
      rows: [],
      rowCount: count,
    });
    expect(report([], { limit: 0 })).toEqual({ text: "", rows: [], rowCount: count });
  });

  it("gives no row count without a page, as before", () => {
    expect(report([])).not.toHaveProperty("rowCount");
  });

  it("refuses a page that is not whole numbers", () => {
    expect(() => report([], { offset: 0.5 })).toThrow(ReportArgsError);
    expect(() => report([], { limit: -1 })).toThrow(ReportArgsError);
  });

  it("refuses words it cannot read before it builds anything for a page", () => {
    expect(() => report(["--sort", "nonsense"], { limit: 5 })).toThrow(ReportArgsError);
  });
});

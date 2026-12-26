import { createHost, parse } from "@ledgerlib/core";
import type { Plugin, ReportOutput, ReportPage, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { createLotsPlugin, lotsPlugin } from "./lots.js";
import type { LotsObserver } from "./lots.js";

const pluginsWith = (lots: Plugin): readonly Plugin[] => [
  accountsPlugin,
  commoditiesPlugin,
  balancingPlugin,
  tagsPlugin,
  uuidPlugin,
  lots,
];

const accounts = `account Assets:Broker:Fifo
    ; booking: fifo
account Assets:Broker:Lifo
    ; booking: lifo
account Assets:Broker:Strict
    ; booking: strict
account Assets:Cash
account Equity:Opening
`;

/**
 * An invented journal of lots bought and sold in three accounts under each booking method: lot
 * prices written and fixated, a lot bought and sold for a commodity no amount is written in, sales with a
 * price and one without, whose gain is unknown, and uuids on some transactions.
 */
function holdings(): string {
  const entries: string[] = [
    "2024-01-01 Opening\n    Assets:Cash  USD 100,000.00\n    Equity:Opening",
  ];
  for (let index = 0; index < 18; index += 1) {
    const day = String((index % 27) + 2).padStart(2, "0");
    const account = ["Fifo", "Lifo", "Strict"][index % 3] ?? "Fifo";
    const commodity = index % 4 === 0 ? "BETA" : "ACME";
    const uuid =
      index % 5 === 0
        ? `\n    ; uuid: 00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
        : "";
    const quantity = 2 + (index % 3);
    const cents = (10 + index) * 100 + (index % 6 === 0 ? 0 : 50);
    const unit = `${String(Math.trunc(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
    const price = index % 6 === 0 ? `{=USD ${unit}}` : `{USD ${unit}}`;
    const paid = quantity * cents;
    const cash = `USD -${String(Math.trunc(paid / 100))}.${String(paid % 100).padStart(2, "0")}`;
    entries.push(
      `2024-02-${day} Example Broker ${String(index)}${uuid}\n    Assets:Broker:${account}  ${String(quantity)} ${commodity} ${price}\n    Assets:Cash  ${cash}`,
    );
  }
  entries.push(
    "2024-03-01 Example Broker GBP\n    Assets:Broker:Fifo  4 GAMMA @ GBP 5\n    Assets:Cash",
    "2024-04-02 Example Sale\n    Assets:Broker:Fifo  -3 ACME @ USD 30.00\n    Assets:Cash",
    "2024-04-03 Example Sale\n    ; uuid: 00000000-0000-4000-8000-000000000099\n    Assets:Broker:Lifo  -2 ACME @ USD 31.25\n    Assets:Cash",
    "2024-04-04 Example Sale\n    Assets:Broker:Fifo  -2 GAMMA @ GBP 7\n    Assets:Cash",
    "2024-04-05 Example Sale\n    Assets:Broker:Fifo  -1 BETA\n    Equity:Opening  1 BETA",
    "2024-04-06 Example Sale\n    Assets:Broker:Lifo  -1 BETA @ USD 25.00\n    Assets:Cash",
  );
  return `${accounts}\n${entries.join("\n\n")}\n`;
}

/** Every lot bought and sold again, so there are no open lots. */
const allSold = `${accounts}
2024-01-01 Opening
    Assets:Cash  USD 1,000.00
    Equity:Opening

2024-02-01 Example Broker
    Assets:Broker:Fifo  2 ACME {USD 10.00}
    Assets:Cash  USD -20.00

2024-02-02 Example Broker
    Assets:Broker:Fifo  1 ACME {USD 11.00}
    Assets:Cash  USD -11.00

2024-03-01 Example Sale
    Assets:Broker:Fifo  -3 ACME @ USD 12.00
    Assets:Cash
`;

/** Lots bought and none sold. */
const noneSold = `${accounts}
2024-01-01 Opening
    Assets:Cash  USD 1,000.00
    Equity:Opening

2024-02-01 Example Broker
    Assets:Broker:Fifo  2 ACME {USD 10.00}
    Assets:Cash  USD -20.00

2024-02-02 Example Broker
    Assets:Broker:Lifo  1 BETA {USD 11.00}
    Assets:Cash  USD -11.00
`;

/** No lots at all. */
const noLots = `${accounts}
2024-01-01 Opening
    Assets:Cash  USD 1,000.00
    Equity:Opening
`;

const runOf = (source: string, lots: Plugin = lotsPlugin): Promise<RunResult> =>
  createHost({ plugins: pluginsWith(lots) }).run(journalSetOf(parse(source)));

/** The pages of `limit` rows from the first, joined in order, and the row counts they gave. */
function joined(run: RunResult, args: readonly string[], limit: number) {
  const rows: unknown[] = [];
  let text = "";
  const rowCounts = new Set<number | undefined>();
  // A report that ignored the page would give every row each time; the bound stops the walk there.
  for (let offset = 0; offset <= 100_000; offset += limit) {
    const page = run.report("lots", args, { offset, limit });
    rowCounts.add(page.rowCount);
    rows.push(...page.rows);
    text += page.text;
    if (page.rows.length < limit) {
      return { rows, text, rowCounts };
    }
  }
  throw new Error("The pages never came to an end.");
}

const kinds = (output: ReportOutput) => output.rows.map((row) => row.kind);

describe("lots pages", () => {
  const journals: readonly (readonly [string, string, readonly string[]])[] = [
    ["holdings", holdings(), []],
    ["holdings, one account", holdings(), ["Fifo"]],
    ["holdings, two accounts", holdings(), ["Lifo", "Strict"]],
    ["every lot sold", allSold, []],
    ["no lot sold", noneSold, []],
    ["no lots", noLots, []],
  ];

  it.each(journals)(
    "join in order into the whole report of %s, rows and text byte for byte",
    async (_name, source, args) => {
      const run = await runOf(source);
      const whole = run.report("lots", args);
      expect(whole.rowCount).toBeUndefined();
      for (const limit of [1, 2, 3, 7, 50]) {
        const pages = joined(run, args, limit);
        expect([...pages.rowCounts]).toStrictEqual([whole.rows.length]);
        expect(pages.rows).toStrictEqual(whole.rows);
        expect(pages.text).toBe(whole.text);
      }
    },
  );

  it("count every open lot and disposal and the realised gain, which comes last", async () => {
    const run = await runOf(holdings());
    expect(run.diagnostics).toStrictEqual([]);
    const whole = run.report("lots", []);
    const counted = kinds(whole);
    expect(counted.at(-1)).toBe("realised-gain");
    expect(counted.filter((kind) => kind === "realised-gain")).toHaveLength(1);
    expect(counted.indexOf("disposal")).toBeGreaterThan(counted.lastIndexOf("lot"));
    expect(run.report("lots", [], { offset: 0, limit: 0 }).rowCount).toBe(whole.rows.length);
  });

  it("give each row the text written since the row before it", async () => {
    const run = await runOf(holdings());
    const whole = run.report("lots", []);
    const pieces = whole.rows.map(
      (_row, offset) => run.report("lots", [], { offset, limit: 1 }).text,
    );
    expect(pieces.join("")).toBe(whole.text);
    const firstDisposal = kinds(whole).indexOf("disposal");
    expect(pieces[0]).toMatch(/^Open lots\nAssets:Broker:Fifo {2}ACME\n {2}Lot date/u);
    expect(pieces[firstDisposal]).toMatch(/^\nDisposals\nDate {2,}Account/u);
    expect(pieces.at(-1)).toMatch(/^\nRealised gain\n/u);
    // One heading for each account and commodity that has open lots, three commodities in one account among them.
    expect(whole.text.match(/^Assets:Broker:Fifo {2}[A-Z]+$/gmu)).toStrictEqual([
      "Assets:Broker:Fifo  ACME",
      "Assets:Broker:Fifo  BETA",
      "Assets:Broker:Fifo  GAMMA",
    ]);
    // Every other row is its own line alone, apart from the first of each group, which carries its heading.
    for (const [offset, piece] of pieces.entries()) {
      expect(piece.endsWith("\n")).toBe(true);
      if (offset !== 0 && offset !== firstDisposal && offset !== pieces.length - 1) {
        expect(piece.split("\n").length === 2 || piece.split("\n").length === 4).toBe(true);
      }
    }
  });

  it("give a group's heading and header to the first lot of the group, before its line", async () => {
    const run = await runOf(holdings());
    const whole = run.report("lots", []);
    const headings = /^Assets:[A-Za-z:]+ {2}[A-Z]+$/u;
    let opened = 0;
    for (const [offset, row] of whole.rows.entries()) {
      if (row.kind !== "lot") {
        continue;
      }
      const before = whole.rows[offset - 1];
      const opensGroup =
        before?.kind !== "lot" ||
        before["account"] !== row["account"] ||
        before["commodity"] !== row["commodity"];
      const lines = run.report("lots", [], { offset, limit: 1 }).text.split("\n").slice(0, -1);
      const heading = `${String(row["account"])}  ${String(row["commodity"])}`;
      if (opensGroup) {
        opened += 1;
        // The heading, then the column header, then the lot's own line, last.
        const at = lines.indexOf(heading);
        expect(at).toBe(lines.length - 3);
        expect(lines[at + 1]).toMatch(/^ {2}Lot date/u);
      } else {
        expect(lines).toHaveLength(1);
        expect(lines.some((line) => headings.test(line))).toBe(false);
      }
    }
    expect(opened).toBeGreaterThan(3);
  });

  it("give the empty sections' lines to the next row there is", async () => {
    const sold = await runOf(allSold);
    const soldPieces = sold
      .report("lots", [])
      .rows.map((_row, offset) => sold.report("lots", [], { offset, limit: 1 }).text);
    expect(soldPieces[0]).toMatch(/^Open lots\n {2}No open lots\.\n\nDisposals\n/u);
    // Each section's title is written once, whichever row it goes with.
    for (const source of [allSold, noneSold, noLots, holdings()]) {
      const { text } = (await runOf(source)).report("lots", []);
      for (const title of ["Open lots", "Disposals", "Realised gain"]) {
        expect(text.split("\n").filter((line) => line === title)).toHaveLength(1);
      }
    }
    const kept = await runOf(noneSold);
    const keptRows = kept.report("lots", []).rows;
    expect(kept.report("lots", [], { offset: keptRows.length - 1, limit: 1 }).text).toMatch(
      /^\nDisposals\n {2}No disposals\.\n\nRealised gain\n/u,
    );
  });

  it("give a report with no lots one row, the realised gain, whose page is the whole text", async () => {
    const run = await runOf(noLots);
    const whole = run.report("lots", []);
    expect(kinds(whole)).toStrictEqual(["realised-gain"]);
    const page = run.report("lots", [], { offset: 0, limit: 10 });
    expect(page).toStrictEqual({ ...whole, rowCount: 1 });
  });

  it("start within a group without its heading, each row naming its account and commodity", async () => {
    const run = await runOf(holdings());
    const whole = run.report("lots", []);
    const page = run.report("lots", [], { offset: 1, limit: 1 });
    expect(page.rows).toStrictEqual(whole.rows.slice(1, 2));
    expect(page.text).not.toContain("Lot date");
    expect(page.rows[0]).toMatchObject({
      kind: "lot",
      account: "Assets:Broker:Fifo",
      commodity: "ACME",
    });
  });

  it("give the realised gain alone in the styles of the whole report", async () => {
    const run = await runOf(holdings());
    const whole = run.report("lots", []);
    expect(whole.text).toMatch(/GBP/u);
    const last = run.report("lots", [], { offset: -1, limit: 1 });
    expect(last.rows).toStrictEqual(whole.rows.slice(-1));
    expect(whole.text.endsWith(last.text)).toBe(true);
  });

  it("answer the edges as every paged report does", async () => {
    const run = await runOf(holdings());
    const whole = run.report("lots", []);
    const count = whole.rows.length;
    for (const offset of [count, count + 5]) {
      expect(run.report("lots", [], { offset, limit: 3 })).toStrictEqual({
        text: "",
        rows: [],
        rowCount: count,
      });
    }
    expect(run.report("lots", [], { offset: 2, limit: 0 })).toStrictEqual({
      text: "",
      rows: [],
      rowCount: count,
    });
    const last = run.report("lots", [], { offset: -3 });
    expect(last.rows).toStrictEqual(whole.rows.slice(-3));
    expect(run.report("lots", [], { offset: -(count + 10), limit: 2 }).rows).toStrictEqual(
      whole.rows.slice(0, 2),
    );
  });

  it("refuse an offset or a limit that is not a whole number", async () => {
    const run = await runOf(holdings());
    const pages: readonly ReportPage[] = [{ offset: 1.5 }, { limit: -1 }, { limit: 2.5 }];
    for (const page of pages) {
      expect(() => run.report("lots", [], page)).toThrow(/whole number/u);
    }
  });

  it("read the report kept for its patterns on every later page, and make it again once dropped", async () => {
    const made: string[] = [];
    const observer: LotsObserver = {
      booked: () => undefined,
      kept: (patterns) => {
        made.push(patterns.join(" ") || "(all)");
      },
    };
    const run = await runOf(holdings(), createLotsPlugin(observer));
    for (const offset of [0, 3, 6, -1]) {
      run.report("lots", [], { offset, limit: 3 });
      run.report("lots", ["Fifo"], { offset, limit: 3 });
    }
    expect(made).toStrictEqual(["(all)", "Fifo"]);
    // An unpaged report keeps nothing.
    run.report("lots", ["Lifo"]);
    expect(made).toStrictEqual(["(all)", "Fifo"]);
    for (const patterns of [["Lifo"], ["Strict"], ["Cash"]]) {
      run.report("lots", patterns, { offset: 0, limit: 3 });
    }
    // A fifth set of patterns drops the one asked for longest ago, so asking for it again makes it again.
    run.report("lots", [], { offset: 0, limit: 3 });
    expect(made).toStrictEqual(["(all)", "Fifo", "Lifo", "Strict", "Cash", "(all)"]);
  });

  it("book each account once in a run, however many pages it is asked for", async () => {
    const passes: string[] = [];
    const observer: LotsObserver = {
      booked: (pass, booked) => {
        passes.push(`${pass}: ${booked.join(", ")}`);
      },
    };
    const run = await runOf(holdings(), createLotsPlugin(observer));
    const before = passes.length;
    run.report("lots", [], { offset: 0, limit: 5 });
    const afterFirst = passes.length;
    for (const offset of [5, 10, 15, 20, -1]) {
      run.report("lots", [], { offset, limit: 5 });
    }
    run.report("lots", ["Fifo"], { offset: 0, limit: 5 });
    run.report("lots", ["Fifo"], { offset: 5, limit: 5 });
    expect(passes.length).toBe(afterFirst);
    expect(afterFirst - before).toBeLessThanOrEqual(1);
  });
});

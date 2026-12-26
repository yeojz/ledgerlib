import { readFileSync } from "node:fs";
import {
  accountsPlugin,
  balancingPlugin,
  commoditiesPlugin,
  pricesPlugin,
  uuidPlugin,
} from "@ledgerlib/plugins";
import { beforeAll, describe, expect, it } from "vitest";
import { buildTraceData } from "./trace-data.ts";
import { columnValues, key, movedTo, reportLinks, rowsOfLines, trace } from "./trace-links.ts";
import type { TraceData } from "./trace-types.ts";

let data: TraceData;

beforeAll(async () => {
  data = await buildTraceData({
    file: "home.journal",
    source: readFileSync(new URL("home.journal", import.meta.url), "utf8"),
    pluginsPage: readFileSync(new URL("../../plugins/index.md", import.meta.url), "utf8"),
    herePage: readFileSync(new URL("plugins-here.md", import.meta.url), "utf8"),
    now: "2024-03-01",
  });
});

const nameIndex = (name: string): number => data.tables.names.indexOf(name);
const columnOf = (plugin: string): number =>
  columnValues(data).findIndex((value) => value.plugin === plugin);

describe("rowsOfLines", () => {
  const usd = { commodity: "USD", quantity: "1" };
  const eur = { commodity: "EUR", quantity: "1" };

  it("gives each row a line for each commodity of its widest amount list, at least one", () => {
    const rows = [
      { kind: "account", amounts: [usd, eur] },
      { kind: "posting", amounts: [usd], total: [usd, eur] },
      { kind: "account", amounts: [] },
      { kind: "budget-account", actual: [usd], budget: [usd, eur], difference: [eur, usd, usd] },
    ];
    expect(rowsOfLines(8, rows)).toEqual([0, 0, 1, 1, 2, 3, 3, 3]);
  });

  it("puts a rule line before a grand total or a budget total of several rows, which is a row of its own", () => {
    const usdRow = { kind: "account", amounts: [usd] };
    expect(rowsOfLines(4, [usdRow, usdRow, { kind: "grand-total", amounts: [] }])).toEqual([
      0,
      1,
      null,
      2,
    ]);
    const budgetRow = { kind: "budget-account", actual: [usd] };
    expect(rowsOfLines(4, [budgetRow, budgetRow, { kind: "budget-total", actual: [usd] }])).toEqual(
      [0, 1, null, 2],
    );
  });

  it("prints no total, and no rule, for a report of one row", () => {
    expect(
      rowsOfLines(1, [
        { kind: "account", amounts: [usd] },
        { kind: "grand-total", amounts: [usd] },
      ]),
    ).toEqual([0]);
    expect(
      rowsOfLines(1, [
        { kind: "budget-account", actual: [usd] },
        { kind: "budget-total", actual: [usd] },
      ]),
    ).toEqual([0]);
  });

  it("gives nothing when the lines do not add up", () => {
    expect(rowsOfLines(2, [{ kind: "account", amounts: [usd] }])).toBeNull();
    expect(rowsOfLines(1, [{ kind: "account", amounts: [usd, eur] }])).toBeNull();
  });
});

describe("reportLinks", () => {
  it("links each balance row to the postings of its account and the accounts under it", () => {
    const links = reportLinks(data, data.reports.balance);
    expect(links.postingsOfRow).toEqual([[1, 2, 3], [1, 3], [2], [0], [0, 1, 2, 3]]);
    expect(links.lines.map((line) => line.row)).toEqual([0, 0, 1, 2, 3, null, 4, 4]);
  });

  it("links each register row to the posting in its place", () => {
    const links = reportLinks(data, data.reports.register);
    expect(links.postingsOfRow).toEqual([[0], [1], [2], [3]]);
    expect(links.lines.map((line) => line.row)).toEqual([0, 1, 2, 3, 3]);
  });

  it("links no printed line when the lines do not add up", () => {
    const report = { ...data.reports.balance, output: `${data.reports.balance.output}extra\n` };
    expect(reportLinks(data, report).lines.every((line) => line.row === null)).toBe(true);
  });

  it("links no register row whose account is not its posting's", () => {
    const rows = data.reports.register.rows.map((row) => ({ ...row, account: "Elsewhere" }));
    const links = reportLinks(data, { ...data.reports.register, rows });
    expect(links.postingsOfRow).toEqual([[], [], [], []]);
  });
});

describe("trace", () => {
  it("traces the posting whose amount was left out to its filled value and report rows", () => {
    const traced = trace(data, "balance", key.posting(1));
    const filled = columnOf(balancingPlugin.name);
    for (const lit of [
      key.transaction(0),
      key.name(nameIndex("Assets:Bank:Checking")),
      key.reportRow(0),
      key.reportRow(1),
      key.reportRow(4),
      key.column(filled),
      key.plugin(balancingPlugin.name),
      key.tree(data.tables.postings[1]?.row ?? -1),
    ]) {
      expect(traced.lit).toContain(lit);
    }
    expect(traced.lit).not.toContain(key.reportRow(2));
    expect(traced.focus).toEqual(new Set([key.posting(1)]));
    expect(traced.caption).toEqual(
      expect.objectContaining({
        type: "posting",
        amount: null,
        date: "2024-02-01",
        payee: "Example Grocer",
        written: [expect.objectContaining({ plugin: balancingPlugin.name, text: "-45.00 SGD" })],
        reportRows: [
          { index: 0, account: "Assets" },
          { index: 1, account: "Assets:Bank:Checking" },
        ],
      }),
    );
  });

  it("traces a posting to its register row in the register", () => {
    const traced = trace(data, "register", key.posting(2));
    expect(traced.lit).toContain(key.reportRow(2));
    expect(traced.lit).not.toContain(key.reportRow(3));
    expect(traced.caption).toEqual(
      expect.objectContaining({ reportRows: [{ index: 2, account: "Assets:Brokerage" }] }),
    );
  });

  it("traces a plugin to the directives it claims and the rows it wrote", () => {
    const balancing = trace(data, "balance", key.plugin(balancingPlugin.name));
    expect(balancing.lit).toContain(key.posting(1));
    expect(balancing.lit).toContain(key.column(columnOf(balancingPlugin.name)));
    for (const required of balancingPlugin.requires) {
      expect(balancing.lit).toContain(key.plugin(required));
    }
    expect(trace(data, "balance", key.plugin(accountsPlugin.name)).lit).toContain(key.directive(0));
    expect(trace(data, "balance", key.plugin(commoditiesPlugin.name)).caption).toEqual(
      expect.objectContaining({ type: "plugin" }),
    );
  });

  it("traces a directive to the plugin that claims it and its price", () => {
    const traced = trace(data, "balance", key.directive(1));
    expect(traced.lit).toContain(key.plugin(pricesPlugin.name));
    expect(traced.lit).toContain(key.amount(0));
    expect(traced.caption).toEqual({
      type: "directive",
      index: 1,
      keyword: "P",
      claimedBy: [pricesPlugin.name],
    });
  });

  it("traces the uuid token to the value the uuid plugin wrote", () => {
    const comment = data.tables.tree.findIndex(
      (row) => !row.branch && row.kind === "comment" && row.start > data.source.indexOf("UUID") - 4,
    );
    const traced = trace(data, "balance", key.tree(comment));
    expect(traced.lit).toContain(key.column(columnOf(uuidPlugin.name)));
    expect(traced.lit).toContain(key.plugin(uuidPlugin.name));
    expect(traced.caption).toEqual(
      expect.objectContaining({ type: "tree", owner: { table: "transaction", index: 0 } }),
    );
    const value = trace(data, "balance", key.column(columnOf(uuidPlugin.name)));
    expect(value.lit).toContain(key.tree(comment));
    expect(value.focus).toContain(key.transaction(0));
  });

  it("traces an amount to the posting or directive that holds it, in its role", () => {
    expect(trace(data, "balance", key.amount(3)).caption).toEqual(
      expect.objectContaining({ type: "amount", role: "cost", of: 2, text: "20.00 SGD" }),
    );
    expect(trace(data, "balance", key.amount(0)).caption).toEqual(
      expect.objectContaining({ role: "price", of: 1 }),
    );
    const number = data.tables.tree.findIndex(
      (row, index) => row.kind === "number" && index > (data.tables.amounts[4]?.row ?? 0),
    );
    expect(trace(data, "balance", key.tree(number)).focus).toContain(key.amount(4));
  });

  it("traces a name to every row that refers to it", () => {
    const traced = trace(data, "balance", key.name(nameIndex("SGD")));
    expect(traced.caption).toEqual(expect.objectContaining({ type: "name", uses: 4 }));
    expect(traced.lit).toContain(key.amount(4));
  });

  it("traces the grand total to every posting", () => {
    const traced = trace(data, "balance", key.reportRow(4));
    for (const posting of [0, 1, 2, 3]) {
      expect(traced.lit).toContain(key.posting(posting));
    }
    expect(traced.caption).toEqual(
      expect.objectContaining({ type: "report-row", postings: [0, 1, 2, 3] }),
    );
  });
});

describe("movedTo", () => {
  const items = [
    { key: "a", line: 1 },
    { key: "b", line: 1 },
    { key: "c", line: 2 },
    { key: "d", line: 3 },
  ];

  it("moves along a line, between lines and to either end", () => {
    expect(movedTo(items, "a", "next")).toBe("b");
    expect(movedTo(items, "a", "previous")).toBe("a");
    expect(movedTo(items, "b", "down")).toBe("c");
    expect(movedTo(items, "d", "up")).toBe("c");
    expect(movedTo(items, "d", "down")).toBe("d");
    expect(movedTo(items, "c", "first")).toBe("a");
    expect(movedTo(items, "a", "last")).toBe("d");
    expect(movedTo(items, "z", "next")).toBe("b");
  });
});

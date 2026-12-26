import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { JournalTables, columnsOf } from "./journal-tables.js";
import { BRANCH_KIND, isBranchKind } from "./row-kinds.js";
import type { EntryView } from "./views.js";

const parameters = propertyParameters(process.env);

/** The tree row an entry view stands for: its table row's tree row, or its own row. */
function treeRowOf(tables: JournalTables, entry: EntryView): number {
  const columns = columnsOf(tables);
  switch (entry.table) {
    case "transaction":
      return columns.transactions.row[entry.row] ?? -1;
    case "directive":
      return columns.directives.row[entry.row] ?? -1;
    case "periodic-transaction":
      return columns.periodics.row[entry.row] ?? -1;
    case "tree":
      return entry.row;
  }
}

/** The branch rows that are children of the journal row, in row order. */
function entryRowsOf(tables: JournalTables): number[] {
  const { tree } = columnsOf(tables);
  const rows: number[] = [];
  const end = tree.next[0] ?? 0;
  for (let row = 1; row < end; row = tree.next[row] ?? end) {
    if (isBranchKind(tree.kind[row] ?? 0)) {
      rows.push(row);
    }
  }
  return rows;
}

const tableOfKind: Readonly<Record<EntryView["kind"], EntryView["table"]>> = {
  transaction: "transaction",
  directive: "directive",
  "periodic-transaction": "periodic-transaction",
  comment: "tree",
  "comment-block": "tree",
  invalid: "tree",
};

/** Every entry view sits on its kind's table, over its entry's branch row, in row order. */
function expectEntryRows(source: string): void {
  const { tables } = parse(source);
  const { entries } = tables;

  // Each view sits on the table its kind belongs to, over the tree row of its entry, in tree order.
  const { tree, transactions, directives } = columnsOf(tables);
  expect(entries.map((entry) => entry.table)).toEqual(
    entries.map((entry) => tableOfKind[entry.kind]),
  );
  const rows = entries.map((entry) => treeRowOf(tables, entry));
  expect(rows).toEqual(entryRowsOf(tables));
  for (const [index, entry] of entries.entries()) {
    expect(tree.kind[rows[index] ?? 0]).toBe(BRANCH_KIND[entry.kind]);
    expect(entry.tables).toBe(tables);
  }

  // The n-th transaction and directive entries are rows n of their tables.
  const rowsOfKind = (kind: EntryView["kind"]): number[] =>
    entries.filter((entry) => entry.kind === kind).map((entry) => entry.row);
  expect(rowsOfKind("transaction")).toEqual(Array.from(transactions.row.keys()));
  expect(rowsOfKind("directive")).toEqual(Array.from(directives.row.keys()));

  // An invalid entry has a tree row and no transactions or directives row.
  const tableTreeRows = new Set([...transactions.row, ...directives.row]);
  for (const row of rowsOfKind("invalid")) {
    expect(tableTreeRows.has(row)).toBe(false);
  }
}

describe("journal tables' entries", () => {
  it.each(fixtures)("sit on their rows for %s", (path) => {
    expectEntryRows(readFixture(path));
  });

  it.each(edgeCases)("sit on their rows for %s", (_, source) => {
    expectEntryRows(source);
  });

  it.each([
    ["tabs", "2024-01-15\tGrocer\n\tExpenses:Food\t$20.00\n\tAssets:Bank:Checking\n"],
    ["tabs before a comment", "\t; indented with a tab\n; top level\n"],
    [
      "every kind with CRLF",
      [
        "; a comment entry",
        "account Assets:Bank:Checking",
        "",
        "2024-01-15 Grocer",
        "    Expenses:Food    $20.00",
        "    Assets:Bank:Checking",
        "",
        "=== not an entry",
        "",
        "comment about",
        "  text",
        "end comment",
        "P 2024-01-15 ACME $20.00",
        "",
      ].join("\r\n"),
    ],
  ])("sit on their rows with %s", (_, source) => {
    expectEntryRows(source);
  });

  it("sit on their rows on generated journals", async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expectEntryRows(readableSource);
        expectEntryRows(mixedSource);
      }),
      parameters,
    );
  });

  it("sit on their rows on corrupted journals", async () => {
    await fc.assert(fc.property(corruptedJournals, expectEntryRows), parameters);
  });
});

const source = [
  "; opening note",
  "account Assets:Bank:Checking",
  "",
  "2024-01-15 Grocer",
  "    Expenses:Food    $20.00",
  "    Assets:Bank:Checking",
  "",
  "2024-02-30 Invalid date",
  "    Expenses:Food    $20.00",
  "    Assets:Bank:Checking",
  "",
  "2024-01-16 Broker",
  "    Assets:Brokerage    10 ACME @ $20.00",
  "    Assets:Bank:Checking",
  "",
  "comment about",
  "  text",
  "end comment",
  "account Expenses:Food",
  "",
].join("\n");

describe("journal tables' entry list", () => {
  const { tables } = parse(source);

  it("lists every entry in file order, with its table and row", () => {
    const { tree } = columnsOf(tables);
    expect(
      tables.entries.map((entry) => ({ kind: entry.kind, table: entry.table, row: entry.row })),
    ).toEqual([
      { kind: "comment", table: "tree", row: 1 },
      { kind: "directive", table: "directive", row: 0 },
      { kind: "transaction", table: "transaction", row: 0 },
      { kind: "invalid", table: "tree", row: expect.any(Number) },
      // The invalid entry before it does not shift the next transaction's row.
      { kind: "transaction", table: "transaction", row: 1 },
      { kind: "comment-block", table: "tree", row: expect.any(Number) },
      { kind: "directive", table: "directive", row: 1 },
    ]);
    const invalid = tables.entries[3];
    expect(tree.kind[invalid?.row ?? 0]).toBe(BRANCH_KIND.invalid);
    expect(invalid?.text.startsWith("2024-02-30 Invalid date\n")).toBe(true);
  });

  it("is frozen and the same array on every read", () => {
    expect(tables.entries).toBe(tables.entries);
    expect(Object.isFrozen(tables.entries)).toBe(true);
  });

  it("throws when a transaction branch row has no transactions row", () => {
    const columns = columnsOf(tables);
    const short = new JournalTables({
      ...columns,
      transactions: { ...columns.transactions, count: 1 },
    });
    expect(() => short.entries).toThrow(RangeError);
  });

  it("is empty for an empty journal", () => {
    expect(parse("").tables.entries).toEqual([]);
  });
});

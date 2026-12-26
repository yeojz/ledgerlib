import { describe, expect, it } from "vitest";
import { expectRowsTile } from "../../test-support/tiling.js";
import { periodicTransactionsOf } from "../index.js";
import { columnsOf } from "../tables/journal-tables.js";
import { rowKindName } from "../tables/row-kinds.js";
import { parse } from "./parser.js";

// Ledger reads a line opening with `~` as a periodic transaction: a period expression in place
// of a payee, then postings as in a transaction. It is an entry of its own kind, never one of
// the journal's transactions or directives, and never an invalid entry.
const journal = [
  "~ monthly",
  "    Expenses:Food  200.00 SGD",
  "    Assets:Bank:Checking",
  "",
  "2024-01-05 Example Grocer",
  "    Expenses:Food  25.00 SGD",
  "    Assets:Bank:Checking",
  "",
  "~monthly from 2024-03",
  "    ; Kind: invented",
  "    Expenses:Transport  50.00 SGD  ; Note: bus fares",
  "    Assets:Bank:Checking",
  "",
].join("\n");

/** The period of the one periodic transaction `header` and a posting below it read to. */
function periodOf(header: string): string | undefined {
  const { tables, diagnostics } = parse(`${header}\n    Expenses:Food  1 SGD\n    Assets:Cash\n`);
  expect(diagnostics).toEqual([]);
  return periodicTransactionsOf(tables)[0]?.period;
}

describe("periodic transactions", () => {
  it("are read without a diagnostic", () => {
    expect(parse(journal).diagnostics).toEqual([]);
  });

  it("are neither transactions, directives nor invalid entries", () => {
    const { tables } = parse(journal);
    expect(tables.transactions.map((transaction) => transaction.payee)).toEqual(["Example Grocer"]);
    expect(tables.entries.map((entry) => entry.kind)).toEqual([
      "periodic-transaction",
      "transaction",
      "periodic-transaction",
    ]);
  });

  it("keep the journal's text, their rows tiling the source", () => {
    const { tables } = parse(journal);
    expect(tables.source).toBe(journal);
    expectRowsTile(tables, journal);
  });

  it("tile a journal written with CRLF line endings", () => {
    const crlf = journal.split("\n").join("\r\n");
    const { tables, diagnostics } = parse(crlf);
    expect(diagnostics).toEqual([]);
    expectRowsTile(tables, crlf);
    expect(periodicTransactionsOf(tables).map((periodic) => periodic.period)).toEqual([
      "monthly",
      "monthly from 2024-03",
    ]);
  });

  it("are listed in file order with their period, postings, comments and tags", () => {
    const { tables } = parse(journal);
    const periodics = periodicTransactionsOf(tables);
    expect(periodics.map((periodic) => periodic.kind)).toEqual([
      "periodic-transaction",
      "periodic-transaction",
    ]);
    expect(periodics.map((periodic) => periodic.period)).toEqual([
      "monthly",
      "monthly from 2024-03",
    ]);
    const [first, second] = periodics;
    expect(first?.text).toBe(
      "~ monthly\n    Expenses:Food  200.00 SGD\n    Assets:Bank:Checking\n",
    );
    expect(
      first?.postings.map((posting) => [posting.account, posting.amount?.text, posting.table]),
    ).toEqual([
      ["Expenses:Food", "200.00 SGD", "periodic-posting"],
      ["Assets:Bank:Checking", undefined, "periodic-posting"],
    ]);
    expect(second?.metadata.map(({ key, value }) => [key, value])).toEqual([["Kind", "invented"]]);
    expect(second?.postings[0]?.metadata.map(({ key, value }) => [key, value])).toEqual([
      ["Note", "bus fares"],
    ]);
    expect(second?.postings[0]?.amount?.value).toEqual({
      quantity: 5000n,
      scale: 2,
      commodity: "SGD",
    });
  });

  it("keep their postings out of the postings table", () => {
    const { tables } = parse(journal);
    const columns = columnsOf(tables);
    expect(columns.postings.count).toBe(2);
    expect(columns.periodics.count).toBe(2);
    expect(columns.periodicPostings.count).toBe(4);
  });

  it("read the mark, the period and the blanks around it as tokens", () => {
    const { tables } = parse("~ monthly  \n    Expenses:Food  1 SGD\n    Assets:Cash\n");
    const { tree } = columnsOf(tables);
    const header = [];
    for (let row = 0; row < tree.count && (tree.start[row] ?? 0) < 12; row += 1) {
      header.push([
        rowKindName(tree.kind[row] ?? 0),
        tables.source.slice(tree.start[row], tree.end[row]),
      ]);
    }
    expect(header.slice(1, 6)).toEqual([
      ["periodic-transaction", "~ monthly  \n    Expenses:Food  1 SGD\n    Assets:Cash\n"],
      ["periodic-marker", "~"],
      ["whitespace", " "],
      ["period", "monthly"],
      ["whitespace", "  "],
    ]);
  });

  it("read the rest of the header line as the period, as ledger does", () => {
    expect(periodOf("~monthly")).toBe("monthly");
    expect(periodOf("~\tMonthly In 2024")).toBe("Monthly In 2024");
    expect(periodOf("~ monthly  ; a note")).toBe("monthly  ; a note");
    expect(periodOf("~ monthly\t")).toBe("monthly");
    expect(periodOf("~")).toBe("");
    expect(periodOf("~   ")).toBe("");
  });

  it("turn into an invalid entry when a posting cannot be read, and the next entry still reads", () => {
    const source = [
      "~ monthly",
      "    Expenses:Food  12..0 SGD",
      "    Assets:Cash",
      "",
      "~ yearly",
      "    Expenses:Gifts  100 SGD",
      "    Assets:Cash",
      "",
    ].join("\n");
    const { tables, diagnostics } = parse(source);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(tables.entries.map((entry) => entry.kind)).toEqual(["invalid", "periodic-transaction"]);
    expect(periodicTransactionsOf(tables).map((periodic) => periodic.period)).toEqual(["yearly"]);
    expectRowsTile(tables, source);
  });

  it("are not transactions of the journal when no transaction is written", () => {
    const { tables } = parse("~ monthly\n    Expenses:Food  1 SGD\n    Assets:Cash\n");
    expect(tables.transactions).toEqual([]);
    expect(columnsOf(tables).transactions.count).toBe(0);
  });
});

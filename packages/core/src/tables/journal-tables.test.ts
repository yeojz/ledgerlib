import { describe, expect, it } from "vitest";
import { columnsOf } from "../columns.js";
import { periodicTransactionsOf } from "./journal-tables.js";
import { parse } from "../parser/parser.js";

const source = [
  "account Assets:Bank:Checking",
  "",
  "2024-01-15 * Grocer",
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
  "",
].join("\n");

describe("journal table accessors", () => {
  const { tables } = parse(source);

  it("give the same directive and comment block lists on every call, empty when none", () => {
    expect(tables.directives("account")).toBe(tables.directives("account"));
    expect(tables.directives("commodity")).toEqual([]);
    expect(tables.commentBlocks("about")).toBe(tables.commentBlocks("about"));
    expect(tables.commentBlocks("other")).toEqual([]);
    expect(tables.transactions).toBe(tables.transactions);
    expect(Object.isFrozen(tables.transactions)).toBe(true);
    expect(Object.isFrozen(tables.directives("account"))).toBe(true);
  });

  it("give views that carry their tables, table and row", () => {
    const [grocer, broker] = tables.transactions;
    expect(grocer).toMatchObject({ table: "transaction", row: 0, tables });
    expect(broker).toMatchObject({ table: "transaction", row: 1, tables });
    expect(broker?.postings.map((posting) => posting.row)).toEqual([2, 3]);
    expect(broker?.postings[0]).toMatchObject({ table: "posting", tables });
    expect(broker?.postings[0]?.cost?.amount).toMatchObject({ table: "amount", tables });
    expect(tables.directives("account")[0]).toMatchObject({ table: "directive", row: 0, tables });
  });

  // A view is a new object on every access, so a map keyed by an entry keys by row.
  it("make a new view on every access, with the same row", () => {
    const broker = tables.transactions[1];
    const first = broker?.postings[0];
    const again = broker?.postings[0];
    expect(first).not.toBe(again);
    expect(first?.row).toBe(again?.row);
    expect(first?.amount).not.toBe(first?.amount);
  });
});

function amount(quantity: bigint, scale: number): unknown {
  return { quantity, scale, commodity: "ACME" };
}

describe("exact quantities", () => {
  const quantities = [
    "999999999999999",
    "1000000000000000",
    "99999999999999.9",
    "1,000,000,000,000,000.25",
  ];
  const journal = quantities
    .map((quantity) =>
      [
        "2024-01-15 Broker",
        `    Assets:Brokerage    ${quantity} ACME`,
        `    Assets:Bank:Checking    -${quantity} ACME`,
        "",
      ].join("\n"),
    )
    .join("\n");
  const parsed = parse(journal);
  const columns = columnsOf(parsed.tables);

  it("keep a quantity of up to 15 digits as a double and a longer one as a bigint too", () => {
    const exactRows = [...columns.exactQuantities.keys()].toSorted((left, right) => left - right);
    // Amount rows in order: each transaction's positive then negative amount.
    expect(exactRows).toEqual([2, 3, 6, 7]);
    expect(columns.exactQuantities.get(2)).toBe(1_000_000_000_000_000n);
    expect(columns.exactQuantities.get(7)).toBe(-100_000_000_000_000_025n);
    expect(columns.amounts.quantity[0]).toBe(999_999_999_999_999);
    expect(columns.amounts.quantity[5]).toBe(-999_999_999_999_999);
  });

  it("give every view its exact bigint quantity", () => {
    const values = parsed.tables.transactions.flatMap((transaction) =>
      transaction.postings.map((posting) => posting.amount?.value),
    );
    expect(values).toEqual([
      amount(999_999_999_999_999n, 0),
      amount(-999_999_999_999_999n, 0),
      amount(1_000_000_000_000_000n, 0),
      amount(-1_000_000_000_000_000n, 0),
      amount(999_999_999_999_999n, 1),
      amount(-999_999_999_999_999n, 1),
      amount(100_000_000_000_000_025n, 2),
      amount(-100_000_000_000_000_025n, 2),
    ]);
  });
});

// The journal index's cases, carried to the tables that replaced it, with its source and values.
const indexedSource = `account Assets:Bank:Checking
commodity USD

comment ledgerlib
{}
end comment

2024-01-02 Opening
    Assets:Bank:Checking     100.00 USD
    Equity:Opening

account Expenses:Groceries

test ledgerlib
not frontmatter
end test

comment
no argument
end comment

2024-01-05 Grocery store
    Expenses:Groceries        20.00 USD
    Assets:Bank:Checking
`;

describe("journal tables' lists by kind", () => {
  const { tables } = parse(indexedSource);

  it("list the journal's own transactions in file order", () => {
    const transactions = tables.entries.filter((entry) => entry.kind === "transaction");
    expect(tables.transactions.map((transaction) => transaction.payee)).toEqual([
      "Opening",
      "Grocery store",
    ]);
    expect(tables.transactions.map((transaction) => transaction.row)).toEqual(
      transactions.map((transaction) => transaction.row),
    );
  });

  it("list directives by keyword in file order", () => {
    expect(tables.directives("account").map((directive) => directive.argument)).toEqual([
      "Assets:Bank:Checking",
      "Expenses:Groceries",
    ]);
    expect(tables.directives("commodity").map((directive) => directive.argument)).toEqual(["USD"]);
  });

  it("list comment blocks by argument, whatever word opened them", () => {
    expect(tables.commentBlocks("ledgerlib").map((block) => block.keyword)).toEqual([
      "comment",
      "test",
    ]);
    expect(tables.commentBlocks("").map((block) => block.body)).toEqual(["no argument\n"]);
  });

  it("list the top-level comment lines that open with a word, in every part, ended by a blank", () => {
    const lined = parse(
      "\uFEFF#ledgerlib plugin uses a\n#ledgerlibs no\n; #ledgerlib no\n#ledgerlib\n2024-01-02 Shop\n    ; #ledgerlib no\n    Expenses:Food  1 USD\n    Assets:Cash\n#ledgerlib\tlate\r\n",
    );
    const { tables: withLines } = lined;
    expect(withLines.commentLines("#ledgerlib").map(({ text }) => text.trimEnd())).toEqual([
      "\uFEFF#ledgerlib plugin uses a",
      "#ledgerlib",
      "#ledgerlib\tlate",
    ]);
    expect(withLines.commentLines("#ledgerlib")).toBe(withLines.commentLines("#ledgerlib"));
    expect(withLines.commentLines("%other")).toEqual([]);
  });

  it("list only top-level comment lines, whatever other entry opens with the word", () => {
    const { tables: mixed } = parse(
      "account Assets:Cash\n    ; note on the account\n\ncomment\nhidden\nend comment\n\n2024-01-02 Shop\n    ; note on the transaction\n    Expenses:Food  1 USD\n    Assets:Cash\n\n; account noted\n",
    );
    expect(mixed.commentLines("account")).toEqual([]);
    expect(mixed.commentLines("comment")).toEqual([]);
    expect(mixed.commentLines("2024-01-02")).toEqual([]);
    expect(mixed.commentLines(";").map(({ text }) => text.trimEnd())).toEqual(["; account noted"]);
  });

  it("list no comment line of a periodic transaction, only those around it", () => {
    const { tables: budgeted } = parse(
      "; before\n~ monthly\n    ; inside the header\n    Expenses:Food  1 USD  ; on a posting\n    ; under a posting\n    Assets:Cash\n; after\n",
    );
    expect(budgeted.commentLines(";").map(({ text }) => text.trimEnd())).toEqual([
      "; before",
      "; after",
    ]);
    expect(budgeted.commentLines("~")).toEqual([]);
    const [periodic] = periodicTransactionsOf(budgeted);
    expect(periodic?.comments.map(({ text }) => text.trimEnd())).toEqual(["; inside the header"]);
    expect(periodic?.postings[0]?.comments.map(({ text }) => text.trimEnd())).toEqual([
      "; on a posting",
      "; under a posting",
    ]);
  });

  it("return the same list each time it is asked, so a lookup allocates nothing", () => {
    expect(tables.directives("account")).toBe(tables.directives("account"));
    expect(tables.commentBlocks("ledgerlib")).toBe(tables.commentBlocks("ledgerlib"));
    expect(tables.directives("payee")).toBe(tables.commentBlocks("nothing"));
  });

  it("return an empty list for a keyword or argument with no entries", () => {
    expect(tables.directives("payee")).toEqual([]);
    expect(tables.commentBlocks("nothing")).toEqual([]);
  });

  it("freeze every list they return", () => {
    expect(Object.isFrozen(tables.transactions)).toBe(true);
    expect(Object.isFrozen(tables.directives("account"))).toBe(true);
    expect(Object.isFrozen(tables.directives("payee"))).toBe(true);
    expect(Object.isFrozen(tables.commentBlocks("ledgerlib"))).toBe(true);
    expect(Object.isFrozen(tables.commentBlocks(""))).toBe(true);
  });
});

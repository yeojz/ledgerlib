import { describe, expect, it } from "vitest";
import { compareDeclarations, compareTransactions, sameQuantity } from "./compare.js";
import type { ComparableTransaction } from "./compare.js";
import type { LedgerPosting } from "./ledger-csv.js";

// Every line of this source is empty, so line N starts at offset N - 1.
const source = "\n".repeat(30);

function transactionAt(
  line: number,
  postings: ComparableTransaction["postings"],
  payee = "Grocery Store",
  code?: string,
): ComparableTransaction {
  return {
    date: { year: 2024, month: 3, day: 1 },
    status: "uncleared",
    ...(code === undefined ? {} : { code }),
    payee,
    start: line - 1,
    postings,
  };
}

function eur(
  quantity: bigint,
  scale = 2,
): { value: { quantity: bigint; scale: number; commodity: string } } {
  return { value: { quantity, scale, commodity: "EUR" } };
}

function row(
  line: number,
  account: string,
  quantity: bigint,
  scale: number,
  commodity = "EUR",
  payee = "Grocery Store",
): LedgerPosting {
  return {
    line,
    date: { year: 2024, month: 3, day: 1 },
    status: "uncleared",
    code: "",
    payee,
    account,
    commodity,
    quantity,
    scale,
  };
}

const groceries = transactionAt(5, [
  { account: "Expenses:Groceries", amount: eur(5000n) },
  { account: "Assets:Bank:Savings" },
]);

const ledgerGroceries = [
  row(5, "Expenses:Groceries", 500n, 1),
  row(5, "Assets:Bank:Savings", -500n, 1),
];

describe("sameQuantity", () => {
  it("treats trailing zeros as equal", () => {
    expect(sameQuantity({ quantity: 5000n, scale: 2 }, { quantity: 500n, scale: 1 })).toBe(true);
  });

  it("tells apart values that differ in the last place", () => {
    expect(sameQuantity({ quantity: 5001n, scale: 2 }, { quantity: 500n, scale: 1 })).toBe(false);
    expect(sameQuantity({ quantity: -500n, scale: 1 }, { quantity: 500n, scale: 1 })).toBe(false);
  });
});

describe("compareTransactions", () => {
  it("accepts matching transactions, checking the elided posting against the balance", () => {
    expect(compareTransactions(source, [groceries], ledgerGroceries)).toEqual([]);
  });

  it("matches ledger rows to our transactions by source line", () => {
    const second = transactionAt(9, [
      { account: "Expenses:Dining", amount: eur(200n) },
      { account: "Assets:Cash" },
    ]);
    const rows = [
      ...ledgerGroceries,
      row(9, "Expenses:Dining", 2n, 0),
      row(9, "Assets:Cash", -2n, 0),
    ];
    expect(compareTransactions(source, [groceries, second], rows)).toEqual([]);
  });

  it("reports a ledger transaction that we did not parse", () => {
    expect(compareTransactions(source, [], ledgerGroceries)).toEqual([
      "ledger has a transaction at line 5 that we did not parse",
    ]);
  });

  it("reports a posting count difference when nothing is elided", () => {
    const explicit = transactionAt(5, [
      { account: "Expenses:Groceries", amount: eur(5000n) },
      { account: "Assets:Bank:Savings", amount: eur(-5000n) },
    ]);
    expect(compareTransactions(source, [explicit], ledgerGroceries.slice(0, 1))).toEqual([
      "transaction at line 5: 1 posting rows from ledger, expected 2",
    ]);
    expect(
      compareTransactions(
        source,
        [explicit],
        [...ledgerGroceries, row(5, "Expenses:Groceries", 500n, 1)],
      ),
    ).toEqual(["transaction at line 5: 3 posting rows from ledger, expected 2"]);
  });

  it("expects no row for an explicit zero amount, a header-only transaction or a zero balance", () => {
    const zero = transactionAt(3, [
      { account: "Assets:Bank:Checking", amount: eur(0n) },
      { account: "Income:Salary" },
    ]);
    const headerOnly = transactionAt(7, []);
    expect(compareTransactions(source, [zero, headerOnly], [])).toEqual([]);
  });

  it("accepts an elision that balances two commodities as two rows", () => {
    const mixed = transactionAt(
      11,
      [
        { account: "Assets:Bank:Checking", amount: eur(10000n) },
        {
          account: "Assets:Bank:Savings",
          amount: { value: { quantity: 5000n, scale: 2, commodity: "$" } },
        },
        { account: "Equity:Opening" },
      ],
      "Mixed",
    );
    const rows = [
      row(11, "Assets:Bank:Checking", 100n, 0, "EUR", "Mixed"),
      row(11, "Assets:Bank:Savings", 50n, 0, "$", "Mixed"),
      row(11, "Equity:Opening", -50n, 0, "$", "Mixed"),
      row(11, "Equity:Opening", -100n, 0, "EUR", "Mixed"),
    ];
    expect(compareTransactions(source, [mixed], rows)).toEqual([]);
    expect(compareTransactions(source, [mixed], rows.slice(0, 3))).toEqual([
      "transaction at line 11 elided posting: EUR -10000e-2, ledger none",
    ]);
  });

  it("reports an elided quantity that does not balance our explicit amounts", () => {
    const wrongAmount = transactionAt(5, [
      { account: "Expenses:Groceries", amount: eur(4000n) },
      { account: "Assets:Bank:Savings" },
    ]);
    expect(compareTransactions(source, [wrongAmount], ledgerGroceries)).toEqual([
      "transaction at line 5 posting 1: quantity 4000e-2, ledger 500e-1",
      "transaction at line 5 elided posting: EUR -4000e-2, ledger -500e-1",
    ]);
  });

  it("reports postings without an amount when ledger has amounts for them", () => {
    const dropped = transactionAt(5, [
      { account: "Expenses:Groceries" },
      { account: "Assets:Bank:Savings" },
    ]);
    expect(compareTransactions(source, [dropped], ledgerGroceries)).toEqual([
      "transaction at line 5: 2 postings without an amount, ledger allows one",
    ]);
  });

  it("reads an empty payee as ledger's placeholder", () => {
    const noPayee = transactionAt(
      5,
      [{ account: "Expenses:Groceries", amount: eur(5000n) }, { account: "Assets:Bank:Savings" }],
      "",
    );
    const rows = ledgerGroceries.map((posting) => ({ ...posting, payee: "<Unspecified payee>" }));
    expect(compareTransactions(source, [noPayee], rows)).toEqual([]);
  });

  it("reads an absent code as an empty column and compares a present one", () => {
    const coded = transactionAt(
      5,
      [{ account: "Expenses:Groceries", amount: eur(5000n) }, { account: "Assets:Bank:Savings" }],
      "Grocery Store",
      "A1",
    );
    const codedRows = ledgerGroceries.map((posting) => ({ ...posting, code: "A1" }));
    expect(compareTransactions(source, [coded], codedRows)).toEqual([]);
    expect(compareTransactions(source, [groceries], ledgerGroceries)).toEqual([]);
  });

  it("reports a code that differs from ledger's", () => {
    const coded = transactionAt(
      5,
      [{ account: "Expenses:Groceries", amount: eur(5000n) }, { account: "Assets:Bank:Savings" }],
      "Grocery Store",
      "B2",
    );
    const codedRows = ledgerGroceries.map((posting) => ({ ...posting, code: "A1" }));
    expect(compareTransactions(source, [coded], codedRows)).toEqual([
      'transaction at line 5: code "B2", ledger "A1"',
    ]);
    expect(compareTransactions(source, [groceries], codedRows)).toEqual([
      'transaction at line 5: code "", ledger "A1"',
    ]);
  });

  it("reports date, payee, status, account, commodity and quantity differences", () => {
    const ours: ComparableTransaction = {
      date: { year: 2024, month: 3, day: 2 },
      status: "cleared",
      payee: "Greengrocer",
      start: 4,
      postings: [
        {
          account: "Expenses:Dining",
          amount: { value: { quantity: 5001n, scale: 2, commodity: "$" } },
        },
        { account: "Assets:Cash" },
      ],
    };
    expect(compareTransactions(source, [ours], ledgerGroceries)).toEqual([
      "transaction at line 5: date 2024-03-02, ledger 2024-03-01",
      'transaction at line 5: payee "Greengrocer", ledger "Grocery Store"',
      "transaction at line 5: status cleared, ledger uncleared",
      'transaction at line 5 posting 1: account "Expenses:Dining", ledger "Expenses:Groceries"',
      'transaction at line 5 posting 1: commodity "$", ledger "EUR"',
      "transaction at line 5 posting 1: quantity 5001e-2, ledger 500e-1",
      'transaction at line 5 elided posting: account "Assets:Cash", ledger "Assets:Bank:Savings"',
      "transaction at line 5 elided posting: $ -5001e-2, ledger none",
      "transaction at line 5 elided posting: EUR none, ledger -500e-1",
    ]);
  });
});

type CostedPosting = Omit<ComparableTransaction["postings"][number], "account">;

const usd = (quantity: bigint, scale = 0) => ({
  amount: { value: { quantity, scale, commodity: "USD" } },
});
const acme = (quantity: bigint) => ({ value: { quantity, scale: 0, commodity: "ACME" } });
const elidedCash = (quantity: bigint): LedgerPosting => row(5, "Assets:Cash", quantity, 0, "USD");
const brokerageRow = (quantity: bigint): LedgerPosting =>
  row(5, "Assets:Brokerage", quantity, 0, "ACME");

function buying(posting: CostedPosting): ComparableTransaction {
  return transactionAt(5, [
    { account: "Assets:Brokerage", ...posting },
    { account: "Assets:Cash" },
  ]);
}

describe("compareTransactions with costs and lot prices", () => {
  it("fills an elided posting from a unit cost", () => {
    const transaction = buying({ amount: acme(10n), cost: { kind: "unit", ...usd(2000n, 2) } });
    expect(
      compareTransactions(source, [transaction], [brokerageRow(10n), elidedCash(-200n)]),
    ).toEqual([]);
  });

  it("fills an elided posting from a total cost, which takes the sign of the units", () => {
    const sale = buying({ amount: acme(-10n), cost: { kind: "total", ...usd(250n) } });
    expect(compareTransactions(source, [sale], [brokerageRow(-10n), elidedCash(250n)])).toEqual([]);
  });

  it("weighs a lot price in the cost's commodity ahead of the cost", () => {
    const transaction = buying({
      amount: acme(10n),
      lot: { price: usd(20n) },
      cost: { kind: "unit", ...usd(21n) },
    });
    expect(
      compareTransactions(source, [transaction], [brokerageRow(10n), elidedCash(-200n)]),
    ).toEqual([]);
  });

  it("reports an elided posting that ignores the cost", () => {
    const transaction = buying({ amount: acme(10n), cost: { kind: "unit", ...usd(20n) } });
    expect(
      compareTransactions(source, [transaction], [brokerageRow(10n), elidedCash(-10n)]),
    ).toEqual(["transaction at line 5 elided posting: USD -200e-0, ledger -10e-0"]);
  });
});

describe("compareDeclarations", () => {
  const directives = [
    { keyword: "account", argument: "Assets:Bank:Savings" },
    { keyword: "commodity", argument: "$" },
  ];

  it("takes accounts and commodities from directives and postings together", () => {
    expect(
      compareDeclarations([groceries], directives, {
        accounts: ["Assets:Bank:Savings", "Expenses:Groceries"],
        commodities: ["$", "EUR"],
      }),
    ).toEqual([]);
  });

  it("reports names only one side has", () => {
    expect(
      compareDeclarations([groceries], directives, {
        accounts: ["Assets:Bank:Savings", "Expenses:Groceries", "Income:Salary"],
        commodities: ["EUR"],
      }),
    ).toEqual(["accounts only in ledger: Income:Salary", "commodities only in ours: $"]);
  });
});

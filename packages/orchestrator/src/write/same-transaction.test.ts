import { parse } from "@ledgerlib/core";
import type { TransactionRow } from "@ledgerlib/plugins";
import { describe, expect, it, vi } from "vitest";
import type { TransactionFields } from "../types.js";
import { isSameTransaction, transactionRowFor } from "./same-transaction.js";

const fields: TransactionFields = {
  date: "2024-01-04",
  status: "cleared",
  code: "1001",
  payee: "Example Cafe",
  note: "team lunch",
  postings: [
    {
      account: "Expenses:Food",
      amount: { quantity: "15", commodity: "USD" },
      note: "meal",
    },
    { account: "Assets:Bank:Checking" },
  ],
};

const row: TransactionRow = {
  kind: "transaction",
  uuid: "receipt-1",
  line: 3,
  date: "2024-01-04",
  status: "cleared",
  code: "1001",
  payee: "Example Cafe",
  note: "team lunch",
  postings: [
    {
      account: "Expenses:Food",
      amount: { commodity: "USD", quantity: "15.00" },
      note: "meal",
    },
    { account: "Assets:Bank:Checking" },
  ],
  beyondFields: [],
  lostOnReplace: [],
};

const [food, bank] = row.postings;

describe("isSameTransaction", () => {
  it("is the same when every field agrees, quantities equal as numbers", () => {
    expect(isSameTransaction({ fields, row })).toBe(true);
  });

  it.each<[string, TransactionRow]>([
    ["the date", { ...row, date: "2024-01-05" }],
    ["the status", { ...row, status: "pending" }],
    ["the code", { ...row, code: "1002" }],
    ["the payee", { ...row, payee: "Example Bakery" }],
    ["the note", { ...row, note: "dinner" }],
    [
      "a posting's account",
      { ...row, postings: [{ ...food!, account: "Expenses:Dining" }, bank!] },
    ],
    ["a posting's note", { ...row, postings: [{ ...food!, note: "snack" }, bank!] }],
    [
      "a posting's commodity",
      { ...row, postings: [{ ...food!, amount: { commodity: "EUR", quantity: "15.00" } }, bank!] },
    ],
    [
      "a posting's quantity",
      { ...row, postings: [{ ...food!, amount: { commodity: "USD", quantity: "15.01" } }, bank!] },
    ],
    ["the number of postings", { ...row, postings: [food!, bank!, bank!] }],
    ["what the fields cannot hold", { ...row, lostOnReplace: ["tags"] }],
  ])("is not the same when %s differs", (_name, other) => {
    expect(isSameTransaction({ fields, row: other })).toBe(false);
  });
});

describe("transactionRowFor", () => {
  const journal = [
    "2024-01-03 Example Grocer",
    "    ; UUID: receipt-1",
    "    Expenses:Food  25.00 USD",
    "    Assets:Bank:Checking",
    "",
    "2024-01-04 Example Cafe",
    "    ; UUID: receipt-2",
    "    ; UUID: receipt-3",
    "    Expenses:Food  15.00 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("finds the transaction whose last uuid tag holds the uuid, reading its rows", () => {
    const { tables } = parse(journal);
    const listed = vi.spyOn(tables, "transactions", "get");
    expect(transactionRowFor({ tables, uuid: "receipt-3" })?.payee).toBe("Example Cafe");
    expect(transactionRowFor({ tables, uuid: "receipt-1" })?.payee).toBe("Example Grocer");
    expect(listed).not.toHaveBeenCalled();
  });

  it("finds none for a uuid no transaction's last uuid tag holds", () => {
    const { tables } = parse(journal);
    expect(transactionRowFor({ tables, uuid: "receipt-2" })).toBeUndefined();
    expect(transactionRowFor({ tables, uuid: "receipt-9" })).toBeUndefined();
  });
});

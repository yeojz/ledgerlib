import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { fieldsOfDirective, fieldsOfTransaction } from "../../test-support/entry-fields.js";

const source = [
  "account Assets:Bank:Checking",
  "    note Everyday account",
  "",
  "P 2024-01-15 ACME $20.00",
  "",
  "2024-01-15 * (101) Broker  ; ref: one",
  "    Assets:Brokerage    10 ACME {$20.00} [2024-01-10] (first) @ $21.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

describe("entry fields", () => {
  const { entries } = parse(source).tables;

  it("projects a transaction's fields, its postings' and their amounts'", () => {
    const transaction = entries.find((entry) => entry.kind === "transaction");
    expect(transaction?.kind).toBe("transaction");
    if (transaction?.kind !== "transaction") {
      return;
    }
    expect(fieldsOfTransaction(transaction)).toMatchObject({
      date: { year: 2024, month: 1, day: 15 },
      status: "cleared",
      code: "101",
      payee: "Broker",
      metadata: [{ key: "ref", value: "one" }],
      postings: [
        {
          account: "Assets:Brokerage",
          amount: { text: "10 ACME", value: { quantity: 10n, scale: 0, commodity: "ACME" } },
          lot: {
            price: { amount: { text: "$20.00" }, fixated: false },
            date: { year: 2024, month: 1, day: 10 },
            note: "first",
          },
          cost: { kind: "unit", amount: { text: "$21.00" }, fixated: false },
        },
        { account: "Assets:Bank:Checking", amount: undefined, lot: undefined, cost: undefined },
      ],
    });
  });

  it("projects a directive's fields, its body lines and a price", () => {
    const [account, price] = entries.filter((entry) => entry.kind === "directive");
    expect(account === undefined ? undefined : fieldsOfDirective(account)).toMatchObject({
      keyword: "account",
      argument: "Assets:Bank:Checking",
      body: [{ keyword: "note", argument: "Everyday account" }],
      price: undefined,
    });
    expect(price === undefined ? undefined : fieldsOfDirective(price)).toMatchObject({
      keyword: "P",
      price: { commodity: "ACME", price: { text: "$20.00" } },
    });
  });
});

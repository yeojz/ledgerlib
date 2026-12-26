import { describe, expect, it } from "vitest";
import { undeclaredNames } from "./undeclared-names.js";

describe("undeclaredNames", () => {
  it("picks the first account and commodity used but not declared, in file order", () => {
    const journal = [
      "account Assets:Bank:Checking",
      "commodity USD",
      "",
      "2024-01-02 Example Grocer",
      "    Expenses:Food  10 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-01-03 Example Broker",
      "    Assets:Broker  5 ACME @ 2.00 EUR",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    expect(undeclaredNames(journal)).toEqual({ account: "Expenses:Food", commodity: "ACME" });
  });

  it("reads a commodity from a cost, a lot price and a price line", () => {
    const declared = "account A\naccount B\ncommodity ACME\n\n";
    expect(undeclaredNames(`${declared}2024-01-02 X\n    A  5 ACME @ 2 EUR\n    B\n`)).toEqual({
      commodity: "EUR",
    });
    expect(undeclaredNames(`${declared}2024-01-02 X\n    A  -5 ACME {2 GBP}\n    B\n`)).toEqual({
      commodity: "GBP",
    });
    expect(undeclaredNames(`${declared}P 2024-01-01 ACME 2.00 SGD\n`)).toEqual({
      commodity: "SGD",
    });
  });

  it("picks nothing when every name is declared, and reads nothing inside an invalid entry", () => {
    expect(
      undeclaredNames("account A\naccount B\ncommodity USD\n\n2024-01-02 X\n    A  1 USD\n    B\n"),
    ).toEqual({});
    expect(undeclaredNames("2024-13-02 Broken\n    A  1 USD\n    B\n")).toEqual({});
    expect(undeclaredNames("")).toEqual({});
  });
});

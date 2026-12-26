import { parse } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import { describe, expect, it } from "vitest";
import { balanceOf } from "./transaction-balance.js";
import type { TransactionBalance } from "./transaction-balance.js";
import { largeNumbers } from "../../test-support/balancing-cases.js";

function balancesOf(source: string): TransactionBalance[] {
  const { tables } = parse(source);
  return Array.from({ length: columnsOf(tables).transactions.count }, (_, row) =>
    balanceOf(tables, row),
  );
}

const plainSums = (balance: TransactionBalance): unknown =>
  balance.sums.map(({ quantity, scale, commodity }) => [String(quantity), scale, commodity]);

describe("balanceOf", () => {
  it("sums an ordinary written transaction in doubles and keeps nothing when it balances", () => {
    const [balance] = balancesOf(
      "2024-01-15 Example\n    Expenses:Food    $20.00\n    Assets:Bank:Checking    -$20.00\n",
    );
    expect(balance).toMatchObject({ path: "double", elided: [], lotWithoutCost: false });
    expect(balance?.sums).toEqual([]);
  });

  it("gives every written, balanced transaction the same frozen value, so the fast path allocates nothing", () => {
    const [first, second] = balancesOf(
      [
        "2024-01-15 Example",
        "    Expenses:Food    $20.00",
        "    Assets:Bank:Checking    -$20.00",
        "",
        "2024-01-16 Example",
        "    Assets:Brokerage    4 ACME @ 2.5 EUR",
        "    Assets:Bank:Savings    -10 EUR",
        "",
      ].join("\n"),
    );
    expect(first).toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("sums in doubles with the larger scale, zero sums kept and commodities in first-seen order", () => {
    const [balance] = balancesOf(
      [
        "2024-01-15 Example",
        "    Assets:Bank:Checking    10 EUR",
        "    Assets:Brokerage    4 ACME @ $2.5",
        "    Assets:Bank:Savings    -10.00 EUR",
        "    Assets:Brokerage    2 ACME {$1.25}",
        "    Assets:Brokerage    -3 ACME @@ $9.000",
        "    Equity:Opening",
        "",
      ].join("\n"),
    );
    expect(balance).toMatchObject({ path: "double", elided: [5], anyZeroWeight: false });
    expect(balance === undefined ? undefined : plainSums(balance)).toEqual([
      ["0", 2, "EUR"],
      ["3500", 3, "$"],
    ]);
  });

  it("notes a zero weight and a lot price without a cost", () => {
    const [balance] = balancesOf(
      "2024-01-15 Example\n    Assets:Brokerage    0 ACME\n    Assets:Brokerage    1 ACME {$5}\n    Assets:Bank:Checking\n",
    );
    expect(balance).toMatchObject({
      path: "double",
      anyZeroWeight: true,
      lotWithoutCost: true,
      elided: [2],
    });
  });

  it.each(largeNumbers)("redoes %s with bigints", (_, source) => {
    const balances = balancesOf(source);
    expect(balances.map((balance) => balance.path)).toContain("bigint");
  });

  // Exact sums worked out by hand, so these stay proven once the frozen reference is removed.
  it.each([
    ["a quantity of 19 digits that does not balance", [["1", 2, "USD"]]],
    ["a product past 2^53 filling an elided posting", [["10000000001230000000", 3, "$"]]],
    ["a sum past 2^53 that does not balance", [["9899999999999999", 0, "USD"]]],
    ["a scale of 22", [["1", 22, "USD"]]],
  ])("gives the exact sums for %s", (name, sums) => {
    const source = largeNumbers.find(([caseName]) => caseName === name)?.[1];
    expect(source).toBeDefined();
    const [balance] = balancesOf(source ?? "");
    expect(balance?.path).toBe("bigint");
    expect(balance === undefined ? undefined : plainSums(balance)).toEqual(sums);
  });

  it("redoes only the transaction at its own row with bigints, between neighbours in doubles", () => {
    const balances = balancesOf(
      [
        "2026-01-01 Example",
        "    Expenses:Food  20 EUR",
        "    Assets:Bank:Checking  -15 EUR",
        "",
        "2026-01-02 Example",
        "    Assets:Bank:Checking  1234567890123456789 USD",
        "    Equity:Opening  -1234567890123456788 USD",
        "",
        "2026-01-03 Example",
        "    Expenses:Food  7 GBP",
        "    Assets:Bank:Checking  -4 GBP",
        "",
      ].join("\n"),
    );
    expect(balances.map((balance) => [balance.path, plainSums(balance)])).toEqual([
      ["double", [["5", 0, "EUR"]]],
      ["bigint", [["1", 0, "USD"]]],
      ["double", [["3", 0, "GBP"]]],
    ]);
  });

  it("redoes a scale gap of 16 with bigints and gives the exact sum", () => {
    const [balance] = balancesOf(
      "2024-01-15 Example\n    Assets:Bank:Checking    $1\n    Assets:Brokerage    1.00000000 ACME @ $0.00000001\n    Equity:Opening\n",
    );
    // Each amount is a safe double; only the scale gap between $1 and the product forces the redo.
    expect(balance?.path).toBe("bigint");
    expect(balance === undefined ? undefined : plainSums(balance)).toEqual([
      ["10000000100000000", 16, "$"],
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { amountOf } from "../../test-support/amounts.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { compareAmountLists, parseSortKeys } from "./sort-keys.js";

const registerKeys = ["date", "amount", "payee", "account"] as const;

describe("parseSortKeys", () => {
  it("reads a comma list with - for descending, spaces allowed", () => {
    expect(parseSortKeys("payee, -amount", registerKeys, "register")).toEqual([
      { name: "payee", descending: false },
      { name: "amount", descending: true },
    ]);
  });

  it.each([
    ["", "The sort keys are empty"],
    ["total", '"total" is not a sort key of the register. Use date, amount, payee or account'],
    ["amount,", '"" is not a sort key'],
    ["abs(amount)", '"abs(amount)" is not a sort key'],
    ["date, date", '"date" is given twice'],
  ])("refuses %j", (text, message) => {
    expect(() => parseSortKeys(text, registerKeys, "register")).toThrow(ReportArgsError);
    expect(() => parseSortKeys(text, registerKeys, "register")).toThrow(message);
  });
});

describe("compareAmountLists", () => {
  it("orders by commodity, then by quantity, then the shorter list first", () => {
    const eur = amountOf("100.00", "EUR");
    const usd = amountOf("5.00", "USD");
    expect(compareAmountLists([eur], [usd])).toBeLessThan(0);
    expect(compareAmountLists([amountOf("5.00", "USD")], [amountOf("10", "USD")])).toBeLessThan(0);
    expect(compareAmountLists([usd], [usd])).toBe(0);
    expect(compareAmountLists([eur], [eur, usd])).toBeLessThan(0);
    expect(compareAmountLists([], [usd])).toBeLessThan(0);
  });
});

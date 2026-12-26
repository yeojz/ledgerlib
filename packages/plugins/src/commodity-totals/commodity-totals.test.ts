import type { Amount } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  addMeasuredInto,
  addTotalsInto,
  measuredAmountsOf,
  nonZeroByCommodity,
  nonZeroMeasuredTotals,
} from "./commodity-totals.js";
import type { MeasuredAmount, MeasuredTotal } from "./commodity-totals.js";

const amount = (quantity: bigint, commodity: string): Amount => ({ quantity, scale: 0, commodity });
const unfixed = (quantity: bigint, commodity: string): MeasuredAmount => ({
  amount: amount(quantity, commodity),
  fixation: undefined,
});
const fixedAt = (quantity: bigint, commodity: string, priceUnits: bigint): MeasuredAmount => ({
  amount: amount(quantity, commodity),
  fixation: {
    commodity: "USD",
    perUnit: { numerator: priceUnits, denominator: 1n },
  },
});
const totalOf = (
  quantity: bigint,
  commodity: string,
  fixedValue: bigint | undefined,
): MeasuredTotal => ({
  amount: amount(quantity, commodity),
  fixedValue:
    fixedValue === undefined
      ? undefined
      : { commodity: "USD", value: { numerator: fixedValue, denominator: 1n } },
});

describe("addMeasuredInto", () => {
  it("adds amounts of one commodity together and keeps commodities apart", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(
      totals,
      measuredAmountsOf([amount(2n, "USD"), amount(3n, "EUR"), amount(4n, "USD")], undefined),
    );
    expect([...totals.values()]).toEqual([
      totalOf(6n, "USD", undefined),
      totalOf(3n, "EUR", undefined),
    ]);
  });

  it("keeps fixated amounts apart from the rest of their commodity", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [
      unfixed(2n, "ACME"),
      fixedAt(10n, "ACME", 20n),
      fixedAt(5n, "ACME", 20n),
    ]);
    expect([...totals.values()]).toEqual([
      totalOf(2n, "ACME", undefined),
      totalOf(15n, "ACME", 300n),
    ]);
  });

  it("sums amounts fixated at different prices into one exact fixated value", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [fixedAt(10n, "ACME", 20n), fixedAt(5n, "ACME", 30n)]);
    expect([...totals.values()]).toEqual([totalOf(15n, "ACME", 350n)]);
  });

  it("keeps fixations in different commodities apart", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [
      fixedAt(1n, "ACME", 20n),
      {
        amount: amount(1n, "ACME"),
        fixation: {
          commodity: "EUR",
          perUnit: { numerator: 18n, denominator: 1n },
        },
      },
    ]);
    expect(totals.size).toBe(2);
  });
});

describe("addTotalsInto", () => {
  it("adds totals of the same key together", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [fixedAt(10n, "ACME", 20n)]);
    addTotalsInto(totals, [totalOf(5n, "ACME", 150n), totalOf(1n, "USD", undefined)]);
    expect([...totals.values()]).toEqual([
      totalOf(15n, "ACME", 350n),
      totalOf(1n, "USD", undefined),
    ]);
  });
});

describe("nonZeroMeasuredTotals", () => {
  it("drops totals with neither quantity nor fixated value", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [
      fixedAt(10n, "ACME", 20n),
      fixedAt(-10n, "ACME", 20n),
      unfixed(1n, "USD"),
    ]);
    expect(nonZeroMeasuredTotals(totals)).toEqual([totalOf(1n, "USD", undefined)]);
  });

  it("keeps a fixated total whose quantity cancels but whose value does not", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [fixedAt(10n, "ACME", 20n), fixedAt(-10n, "ACME", 30n)]);
    expect(nonZeroMeasuredTotals(totals)).toEqual([totalOf(0n, "ACME", -100n)]);
  });
});

describe("nonZeroByCommodity", () => {
  it("drops zero totals and sorts by code point", () => {
    const totals = new Map<string, MeasuredTotal>([
      ["acme", totalOf(1n, "acme", undefined)],
      ["USD", totalOf(0n, "USD", undefined)],
      ["$", totalOf(2n, "$", undefined)],
      ["EUR", totalOf(3n, "EUR", undefined)],
    ]);
    expect(nonZeroByCommodity(totals).map((total) => total.commodity)).toEqual([
      "$",
      "EUR",
      "acme",
    ]);
  });

  it("merges fixated and plain amounts of one commodity into one amount", () => {
    const totals = new Map<string, MeasuredTotal>();
    addMeasuredInto(totals, [fixedAt(10n, "ACME", 20n), unfixed(2n, "ACME")]);
    expect(nonZeroByCommodity(totals)).toEqual([amount(12n, "ACME")]);
  });
});

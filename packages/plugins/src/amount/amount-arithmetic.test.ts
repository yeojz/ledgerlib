import type { Amount } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { addAmounts, compareAmounts, negateAmount } from "./amount-arithmetic.js";

const eur = (quantity: bigint, scale: number): Amount => ({ quantity, scale, commodity: "EUR" });

describe("negateAmount", () => {
  it("flips the sign and keeps scale and commodity", () => {
    expect(negateAmount(eur(150n, 2))).toEqual(eur(-150n, 2));
  });
});

describe("addAmounts", () => {
  it("adds at the larger scale", () => {
    expect(addAmounts(eur(15n, 1), eur(125n, 2))).toEqual(eur(275n, 2));
    expect(addAmounts(eur(125n, 2), eur(15n, 1))).toEqual(eur(275n, 2));
  });

  it("names both commodities when they differ", () => {
    expect(() => addAmounts(eur(1n, 0), { quantity: 1n, scale: 0, commodity: "USD" })).toThrow(
      new RangeError("Cannot add amounts of different commodities: EUR and USD"),
    );
  });

  it("survives a structuredClone round trip", () => {
    const cloned = structuredClone(eur(123456n, 2));
    expect(cloned).toEqual(eur(123456n, 2));
    expect(addAmounts(cloned, eur(1n, 2))).toEqual(eur(123457n, 2));
  });
});

describe("compareAmounts", () => {
  it("treats 1.50 EUR and 1.5 EUR as equal", () => {
    expect(compareAmounts(eur(150n, 2), eur(15n, 1))).toBe(0);
  });

  it("orders across scales", () => {
    expect(compareAmounts(eur(151n, 2), eur(15n, 1))).toBe(1);
    expect(compareAmounts(eur(-151n, 2), eur(-15n, 1))).toBe(-1);
  });

  it("throws naming both commodities when they differ", () => {
    expect(() => compareAmounts(eur(1n, 0), { quantity: 1n, scale: 0, commodity: "USD" })).toThrow(
      new RangeError("Cannot compare amounts of different commodities: EUR and USD"),
    );
  });
});

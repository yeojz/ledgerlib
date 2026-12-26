import { describe, expect, it } from "vitest";
import {
  addRationals,
  divideRationals,
  exactAmountOf,
  multiplyRationals,
  negateRational,
  oneRational,
  rationalOfAmount,
  roundedAmountOf,
  zeroRational,
} from "./rational.js";

const dollars = (quantity: bigint, scale: number) => ({ quantity, scale, commodity: "$" });

describe("rationalOfAmount", () => {
  it("reads quantity over a power of ten, reduced", () => {
    expect(rationalOfAmount(dollars(250n, 2))).toEqual({ numerator: 5n, denominator: 2n });
  });

  it("keeps the sign on the numerator", () => {
    expect(rationalOfAmount(dollars(-150n, 2))).toEqual({ numerator: -3n, denominator: 2n });
  });
});

describe("arithmetic", () => {
  const half = { numerator: 1n, denominator: 2n };
  const third = { numerator: 1n, denominator: 3n };

  it("adds exactly", () => {
    expect(addRationals(half, third)).toEqual({ numerator: 5n, denominator: 6n });
  });

  it("multiplies and reduces", () => {
    expect(multiplyRationals(half, { numerator: 4n, denominator: 3n })).toEqual({
      numerator: 2n,
      denominator: 3n,
    });
  });

  it("divides, keeping the denominator positive", () => {
    expect(divideRationals(half, { numerator: -3n, denominator: 1n })).toEqual({
      numerator: -1n,
      denominator: 6n,
    });
  });

  it("throws a RangeError when dividing by zero", () => {
    expect(() => divideRationals(half, { numerator: 0n, denominator: 1n })).toThrow(RangeError);
  });

  it("reduces a zero sum to 0/1", () => {
    expect(addRationals(half, { numerator: -1n, denominator: 2n })).toEqual({
      numerator: 0n,
      denominator: 1n,
    });
  });
});

describe("roundedAmountOf", () => {
  it("rounds to the scale, ties away from zero", () => {
    expect(roundedAmountOf({ numerator: 5n, denominator: 2n }, "$", 0)).toEqual(dollars(3n, 0));
    expect(roundedAmountOf({ numerator: -5n, denominator: 2n }, "$", 0)).toEqual(dollars(-3n, 0));
  });

  it("rounds a repeating fraction", () => {
    expect(roundedAmountOf({ numerator: 1000n, denominator: 11n }, "EUR", 2)).toEqual({
      quantity: 9091n,
      scale: 2,
      commodity: "EUR",
    });
  });

  it("pads a short fraction to the scale", () => {
    expect(roundedAmountOf({ numerator: 3n, denominator: 2n }, "$", 2)).toEqual(dollars(150n, 2));
  });
});

describe("exactAmountOf", () => {
  it("returns the shortest exact amount", () => {
    expect(exactAmountOf({ numerator: 3n, denominator: 8n }, "")).toEqual({
      quantity: 375n,
      scale: 3,
      commodity: "",
    });
  });

  it("returns a whole number at scale zero", () => {
    expect(exactAmountOf({ numerator: 7n, denominator: 1n }, "")).toEqual({
      quantity: 7n,
      scale: 0,
      commodity: "",
    });
  });

  it("throws a RangeError when the decimal does not terminate", () => {
    expect(() => exactAmountOf({ numerator: 1n, denominator: 3n }, "")).toThrow(RangeError);
  });
});

describe("negateRational", () => {
  it("flips the sign of the numerator and keeps the denominator", () => {
    expect(negateRational({ numerator: 3n, denominator: 2n })).toEqual({
      numerator: -3n,
      denominator: 2n,
    });
    expect(negateRational({ numerator: -3n, denominator: 2n })).toEqual({
      numerator: 3n,
      denominator: 2n,
    });
  });

  it("leaves zero as 0/1", () => {
    expect(negateRational(zeroRational)).toEqual({ numerator: 0n, denominator: 1n });
  });

  it("is added to its original to reach zero, with oneRational as the unit", () => {
    expect(addRationals(oneRational, negateRational(oneRational))).toEqual(zeroRational);
  });
});

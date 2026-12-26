import { describe, expect, it } from "vitest";
import { checkedProduct, checkedScale, checkedSum } from "./checked-arithmetic.js";

describe("checked arithmetic on quantities held as doubles", () => {
  it("gives the exact result while every value is a safe integer", () => {
    expect(checkedProduct(-12_300, 1_000)).toBe(-12_300_000);
    expect(checkedSum(Number.MAX_SAFE_INTEGER - 1, 1)).toBe(Number.MAX_SAFE_INTEGER);
    expect(checkedScale(2_000, 2)).toBe(200_000);
    expect(checkedScale(-5, 0)).toBe(-5);
  });

  // The field columns spike filled -1000000000123000061952 here with no error.
  it("refuses a product past 2^53, so the caller redoes it with bigints", () => {
    const unchecked = -1_000_000_000_123 * 1_000_000_000;
    expect(BigInt(unchecked)).toBe(-1_000_000_000_123_000_061_952n);
    expect(checkedProduct(-1_000_000_000_123, 1_000_000_000)).toBeUndefined();
    expect(checkedScale(-1_000_000_000_123, 9)).toBeUndefined();
    expect(-1_000_000_000_123n * 1_000_000_000n).toBe(-1_000_000_000_123_000_000_000n);
  });

  it("refuses a sum past 2^53 and a scaling by 22 digits", () => {
    expect(checkedSum(Number.MAX_SAFE_INTEGER, 1)).toBeUndefined();
    expect(checkedSum(-Number.MAX_SAFE_INTEGER, -1)).toBeUndefined();
    expect(checkedScale(1, 22)).toBeUndefined();
  });

  it("refuses an operand that is not already a safe integer", () => {
    expect(checkedProduct(0.5, 2)).toBeUndefined();
    expect(checkedSum(2 ** 53, -1)).toBeUndefined();
    expect(checkedScale(Number.NaN, 1)).toBeUndefined();
    expect(checkedScale(1, -1)).toBeUndefined();
  });
});

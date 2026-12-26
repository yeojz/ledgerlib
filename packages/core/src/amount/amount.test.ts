import { describe, expect, it } from "vitest";
import { parseQuantity } from "./amount.js";

describe("parseQuantity", () => {
  it("reads a whole number with scale 0", () => {
    expect(parseQuantity("20", ".")).toEqual({ quantity: 20n, scale: 0 });
  });

  it("reads a fraction and keeps trailing zeros in the scale", () => {
    expect(parseQuantity("0.50", ".")).toEqual({ quantity: 50n, scale: 2 });
  });

  it("reads group marks", () => {
    expect(parseQuantity("1,234.56", ".")).toEqual({ quantity: 123456n, scale: 2 });
    expect(parseQuantity("1,000,000", ".")).toEqual({ quantity: 1000000n, scale: 0 });
  });

  it("is exact beyond the safe integer range", () => {
    expect(parseQuantity("12345678901234567890.123", ".")).toEqual({
      quantity: 12345678901234567890123n,
      scale: 3,
    });
  });

  it.each([
    "",
    "abc",
    ",100",
    "100,",
    "1,00.5",
    "1,0000",
    "1,,000",
    "1,000,00",
    "100.",
    ".5",
    "1.2.3",
    "-5",
  ])("rejects malformed text %j", (text) => {
    expect(parseQuantity(text, ".")).toBeUndefined();
  });
});

describe("parseQuantity with a decimal comma", () => {
  it("reads a comma before the decimals and full stops between groups of three", () => {
    expect(parseQuantity("1.234,56", ",")).toEqual({ quantity: 123456n, scale: 2 });
    expect(parseQuantity("1.000", ",")).toEqual({ quantity: 1000n, scale: 0 });
    expect(parseQuantity("1000,000", ",")).toEqual({ quantity: 1000000n, scale: 3 });
  });

  it.each(["1.5", "1,000.00", "1234.567", "1.00.000", ",5", "1,", "1.000,5,0"])(
    "rejects %j",
    (text) => {
      expect(parseQuantity(text, ",")).toBeUndefined();
    },
  );
});

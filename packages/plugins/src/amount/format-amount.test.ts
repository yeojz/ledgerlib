import type { Amount, CommodityStyle, NumberMarks } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { inferCommodityStyles } from "../commodities/infer-commodity-styles.js";
import { formatAmount } from "./format-amount.js";

const ungrouped: NumberMarks = { decimalMark: ".", groupMark: null };
const grouped: NumberMarks = { decimalMark: ".", groupMark: "," };
const commaGrouped: NumberMarks = { decimalMark: ",", groupMark: "." };
const commaUngrouped: NumberMarks = { decimalMark: ",", groupMark: null };

type StyleOverrides = Partial<Omit<CommodityStyle, keyof NumberMarks>> & {
  readonly marks?: NumberMarks;
};

const style = ({ marks = ungrouped, ...overrides }: StyleOverrides): CommodityStyle => ({
  commodity: "EUR",
  placement: "suffix",
  spaced: true,
  precision: 2,
  ...overrides,
  ...marks,
});

const amount = (quantity: bigint, scale: number, commodity: string): Amount => ({
  quantity,
  scale,
  commodity,
});

describe("formatAmount", () => {
  const styles = inferCommodityStyles([
    style({ commodity: "EUR", marks: grouped }),
    style({ commodity: "$", placement: "prefix", spaced: false }),
    style({ commodity: "CHF", placement: "prefix", spaced: true, precision: 0 }),
  ]);

  it("renders a suffix commodity with a space and group marks", () => {
    expect(formatAmount(amount(123456n, 2, "EUR"), styles)).toBe("1,234.56 EUR");
  });

  it("renders the sign after a prefix commodity", () => {
    expect(formatAmount(amount(-2000n, 2, "$"), styles)).toBe("$-20.00");
  });

  it("renders the sign before a number with a suffix commodity", () => {
    expect(formatAmount(amount(-2000n, 2, "EUR"), styles)).toBe("-20.00 EUR");
  });

  it("renders a spaced prefix commodity", () => {
    expect(formatAmount(amount(5n, 0, "CHF"), styles)).toBe("CHF 5");
  });

  it("pads with zeros up to the precision", () => {
    expect(formatAmount(amount(5n, 0, "EUR"), styles)).toBe("5.00 EUR");
    expect(formatAmount(amount(15n, 1, "EUR"), styles)).toBe("1.50 EUR");
  });

  it("rounds half away from zero when there are more digits than the precision", () => {
    expect(formatAmount(amount(125n, 3, "EUR"), styles)).toBe("0.13 EUR");
    expect(formatAmount(amount(-125n, 3, "EUR"), styles)).toBe("-0.13 EUR");
    expect(formatAmount(amount(124n, 3, "EUR"), styles)).toBe("0.12 EUR");
    expect(formatAmount(amount(999n, 3, "EUR"), styles)).toBe("1.00 EUR");
  });

  it("drops the point at precision 0", () => {
    expect(formatAmount(amount(1250n, 2, "CHF"), styles)).toBe("CHF 13");
  });

  it("does not show a minus sign for a value that rounds to zero", () => {
    expect(formatAmount(amount(-4n, 3, "EUR"), styles)).toBe("0.00 EUR");
  });

  it("groups digits in threes", () => {
    expect(formatAmount(amount(123456789n, 2, "EUR"), styles)).toBe("1,234,567.89 EUR");
    expect(formatAmount(amount(99999n, 2, "EUR"), styles)).toBe("999.99 EUR");
  });

  it("groups digits at precision 0", () => {
    const wholeStyles = inferCommodityStyles([
      style({ commodity: "Z", marks: grouped, precision: 0 }),
    ]);
    expect(formatAmount(amount(1000n, 0, "Z"), wholeStyles)).toBe("1,000 Z");
  });

  it("carries a rounding overflow across a group boundary", () => {
    expect(formatAmount(amount(999995n, 3, "EUR"), styles)).toBe("1,000.00 EUR");
  });

  it("does not show a minus sign after a prefix commodity that rounds to zero", () => {
    expect(formatAmount(amount(-4n, 3, "$"), styles)).toBe("$0.00");
  });

  it("renders an amount without a commodity exactly, without trailing zeros or group marks", () => {
    expect(formatAmount(amount(12n, 0, ""), styles)).toBe("12");
    expect(formatAmount(amount(1250n, 2, ""), styles)).toBe("12.5");
    expect(formatAmount(amount(-100050n, 2, ""), styles)).toBe("-1000.5");
    expect(formatAmount(amount(10000n, 1, ""), styles)).toBe("1000");
    expect(formatAmount(amount(1234567891n, 9, ""), styles)).toBe("1.234567891");
    expect(formatAmount(amount(-25n, 2, ""), styles)).toBe("-0.25");
    expect(formatAmount(amount(0n, 3, ""), styles)).toBe("0");
  });

  it("renders an amount without a commodity in the decimal mark it is given, as ledger does under --decimal-comma", () => {
    expect(formatAmount(amount(1250n, 2, ""), styles, ",")).toBe("12,5");
    expect(formatAmount(amount(-100050n, 2, ""), styles, ",")).toBe("-1000,5");
    expect(formatAmount(amount(1234567125n, 3, ""), styles, ",")).toBe("1234567,125");
    expect(formatAmount(amount(12n, 0, ""), styles, ",")).toBe("12");
    expect(formatAmount(amount(1250n, 2, ""), styles, ".")).toBe("12.5");
  });

  it("leaves an amount with a commodity to its style, whatever decimal mark it is given", () => {
    expect(formatAmount(amount(100050n, 2, "EUR"), styles, ",")).toBe(
      formatAmount(amount(100050n, 2, "EUR"), styles),
    );
  });

  it("writes the decimal and group marks its style names", () => {
    const marked = inferCommodityStyles([
      style({ commodity: "EUR", marks: commaGrouped }),
      style({
        commodity: "$",
        placement: "prefix",
        spaced: false,
        marks: commaUngrouped,
      }),
    ]);
    expect(formatAmount(amount(123456789n, 2, "EUR"), marked)).toBe("1.234.567,89 EUR");
    expect(formatAmount(amount(-123456n, 2, "$"), marked)).toBe("$-1234,56");
  });

  it("throws when the commodity has no style", () => {
    expect(() => formatAmount(amount(1n, 0, "GBP"), styles)).toThrow(
      new RangeError("No style for commodity GBP"),
    );
  });
});

describe("formatAmount at a commodity's precision", () => {
  const styles = inferCommodityStyles([
    style({ commodity: "EUR", marks: grouped }),
    style({ commodity: "$", placement: "prefix", spaced: false }),
    style({ commodity: "CHF", placement: "prefix", spaced: true, precision: 0 }),
  ]);

  it.each([
    ["1,234.56 EUR", amount(123456n, 2, "EUR")],
    ["-1,234.57 EUR", amount(-1234567n, 3, "EUR")],
    ["-12,345.68 EUR", amount(-123456789n, 4, "EUR")],
    ["-0.50 EUR", amount(-5n, 1, "EUR")],
    ["0.00 EUR", amount(-4n, 3, "EUR")],
    ["$-20.00", amount(-2000n, 2, "$")],
    ["CHF 125", amount(1250n, 1, "CHF")],
    ["-12.5", amount(-12500n, 3, "")],
  ])("shows an amount as %s", (text, shown) => {
    expect(formatAmount(shown, styles)).toBe(text);
  });
});

describe("formatAmount with a decimal comma", () => {
  it("writes the marks its style names", () => {
    const styles = inferCommodityStyles([style({ commodity: "EUR", marks: commaGrouped })]);
    expect(formatAmount(amount(-123456n, 2, "EUR"), styles)).toBe("-1.234,56 EUR");
  });
});

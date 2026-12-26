import type { Amount, CommodityStyle } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { exactRowFieldsOf, rowFieldsOf } from "./amount-fields.js";

const style = (commodity: string, precision: number): CommodityStyle => ({
  commodity,
  placement: "prefix",
  spaced: true,
  decimalMark: ".",
  groupMark: ",",
  precision,
});
const styles = new Map([
  ["SGD", style("SGD", 2)],
  ["BTC", style("BTC", 8)],
  ["ACME", style("ACME", 0)],
]);
const amount = (quantity: bigint, scale: number, commodity: string): Amount => ({
  quantity,
  scale,
  commodity,
});
const rational = (numerator: bigint, denominator: bigint) => ({ numerator, denominator });

describe("rowFieldsOf", () => {
  it("gives an amount within the cap in full, with the places its text shows", () => {
    expect(rowFieldsOf(amount(1005n, 3, "SGD"), styles, 5)).toEqual({
      commodity: "SGD",
      quantity: "1.005",
    });
    expect(rowFieldsOf(amount(20n, 0, "SGD"), styles, 5).quantity).toBe("20.00");
    expect(rowFieldsOf(amount(15n, 1, "SGD"), styles, 5).quantity).toBe("1.50");
  });

  it("never cuts an amount longer than the cap, since its decimals end", () => {
    expect(rowFieldsOf(amount(1234565n, 6, "SGD"), styles, 5)).toEqual({
      commodity: "SGD",
      quantity: "1.234565",
    });
    expect(rowFieldsOf(amount(-1234565n, 6, "SGD"), styles, 0).quantity).toBe("-1.234565");
    expect(rowFieldsOf(amount(12345678n, 7, "SGD"), styles, 0).quantity).toBe("1.2345678");
  });

  it("never carries fewer places than the text shows", () => {
    expect(rowFieldsOf(amount(123456789n, 8, "BTC"), styles, 5).quantity).toBe("1.23456789");
    expect(rowFieldsOf(amount(5n, 1, "SGD"), styles, 0).quantity).toBe("0.50");
  });

  it("drops the zeros beyond what the text shows", () => {
    expect(rowFieldsOf(amount(1230000n, 6, "SGD"), styles, 5).quantity).toBe("1.23");
  });

  it("gives an amount without a commodity in full, as its text shows it", () => {
    expect(rowFieldsOf(amount(1234567n, 6, ""), styles, 2).quantity).toBe("1.234567");
  });

  it("carries the exact value an amount shown rounded holds, with its fraction when it never ends", () => {
    const shown = { ...amount(33n, 2, "SGD"), exact: rational(1n, 3n) };
    expect(rowFieldsOf(shown, styles, 5)).toEqual({
      commodity: "SGD",
      quantity: "0.33333",
      fraction: { numerator: "1", denominator: "3" },
    });
    const ends = { ...amount(1n, 2, "SGD"), exact: rational(1n, 128n) };
    expect(rowFieldsOf(ends, styles, 0)).toEqual({ commodity: "SGD", quantity: "0.0078125" });
  });

  it("gives a written value smaller than the cap in full, and a zero without a sign", () => {
    expect(rowFieldsOf(amount(-1n, 9, "SGD"), styles, 5).quantity).toBe("-0.000000001");
    expect(rowFieldsOf(amount(0n, 3, "SGD"), styles, 5).quantity).toBe("0.00");
  });
});

describe("rowFieldsOf against exactRowFieldsOf", () => {
  it("gives every amount the fields its exact value gives, whatever the scale, commodity or cap", () => {
    const quantities = [0n, 1n, -1n, 5n, 15n, -1005n, 123456789n, 1000000n, -250n, 999999999n];
    for (const quantity of quantities) {
      for (let scale = 0; scale <= 9; scale += 1) {
        for (const commodity of ["SGD", "BTC", "ACME", "XYZ", ""]) {
          for (const decimalsMax of [0, 2, 5, 8, 18]) {
            const written = amount(quantity, scale, commodity);
            expect(rowFieldsOf(written, styles, decimalsMax)).toEqual(
              exactRowFieldsOf(
                { commodity, quantity: rational(quantity, 10n ** BigInt(scale)) },
                styles,
                decimalsMax,
              ),
            );
          }
        }
      }
    }
  });
});

/** The decimal as a reduced fraction, to compare with a value exactly. */
function exactOf(quantity: string): readonly [bigint, bigint] {
  const negative = quantity.startsWith("-");
  const [whole = "", fraction = ""] = quantity.replace("-", "").split(".");
  const numerator = BigInt(whole + fraction) * (negative ? -1n : 1n);
  return lowest(numerator, 10n ** BigInt(fraction.length));
}

function lowest(numerator: bigint, denominator: bigint): readonly [bigint, bigint] {
  let [a, b] = [
    numerator < 0n ? -numerator : numerator,
    denominator < 0n ? -denominator : denominator,
  ];
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  const sign = denominator < 0n ? -1n : 1n;
  return a === 0n ? [0n, 1n] : [(sign * numerator) / a, (sign * denominator) / a];
}

describe("exactRowFieldsOf against the exact value", () => {
  it("gives a value whose decimals end exactly, and one that never ends its exact fraction", () => {
    const numerators = [0n, 1n, -1n, 7n, -22n, 100n, 123456789n, -987654321n];
    const denominators = [1n, 2n, 3n, 7n, 8n, 12n, 125n, 1024n, 3000n, -6n];
    for (const numerator of numerators) {
      for (const denominator of denominators) {
        for (const decimalsMax of [0, 2, 5, 18]) {
          const fields = exactRowFieldsOf(
            { commodity: "SGD", quantity: rational(numerator, denominator) },
            styles,
            decimalsMax,
          );
          const exact = lowest(numerator, denominator);
          if (fields.fraction === undefined) {
            expect(exactOf(fields.quantity)).toEqual(exact);
          } else {
            expect([
              BigInt(fields.fraction.numerator),
              BigInt(fields.fraction.denominator),
            ]).toEqual(exact);
            expect(exactOf(fields.quantity)).not.toEqual(exact);
          }
        }
      }
    }
  });
});

describe("exactRowFieldsOf", () => {
  it("gives a value whose decimals end in full within the cap", () => {
    expect(exactRowFieldsOf({ commodity: "SGD", quantity: rational(5n, 8n) }, styles, 5)).toEqual({
      commodity: "SGD",
      quantity: "0.625",
    });
  });

  it("rounds a value whose decimals never end at the cap, its fraction beside it", () => {
    const third = { commodity: "SGD", quantity: rational(200n, 3n) };
    const fraction = { numerator: "200", denominator: "3" };
    expect(exactRowFieldsOf(third, styles, 5)).toEqual({
      commodity: "SGD",
      quantity: "66.66667",
      fraction,
    });
    expect(exactRowFieldsOf(third, styles, 8)).toEqual({
      commodity: "SGD",
      quantity: "66.66666667",
      fraction,
    });
    expect(exactRowFieldsOf(third, styles, 0)).toEqual({
      commodity: "SGD",
      quantity: "66.67",
      fraction,
    });
  });

  it("gives a value whose decimals end in full past the cap, with no fraction", () => {
    expect(
      exactRowFieldsOf({ commodity: "SGD", quantity: rational(1n, 1024n) }, styles, 0),
    ).toEqual({
      commodity: "SGD",
      quantity: "0.0009765625",
    });
    expect(
      exactRowFieldsOf({ commodity: "SGD", quantity: rational(123456789n, 100000000n) }, styles, 5),
    ).toEqual({ commodity: "SGD", quantity: "1.23456789" });
  });

  it("gives the fraction in lowest terms, its sign on the numerator", () => {
    const negative = exactRowFieldsOf({ commodity: "SGD", quantity: rational(2n, -6n) }, styles, 5);
    expect(negative).toEqual({
      commodity: "SGD",
      quantity: "-0.33333",
      fraction: { numerator: "-1", denominator: "3" },
    });
    const reducible = exactRowFieldsOf(
      { commodity: "SGD", quantity: rational(-40n, 120n) },
      styles,
      5,
    );
    expect(reducible.fraction).toEqual({ numerator: "-1", denominator: "3" });
  });

  it("keeps the fraction of a value that rounds to zero, without a sign on the decimal", () => {
    const tiny = exactRowFieldsOf(
      { commodity: "SGD", quantity: rational(-1n, 3000000n) },
      styles,
      5,
    );
    expect(tiny).toEqual({
      commodity: "SGD",
      quantity: "0.00",
      fraction: { numerator: "-1", denominator: "3000000" },
    });
  });

  it("rounds at the display precision of a commodity without a style, none", () => {
    expect(exactRowFieldsOf({ commodity: "XYZ", quantity: rational(1n, 3n) }, styles, 3)).toEqual({
      commodity: "XYZ",
      quantity: "0.333",
      fraction: { numerator: "1", denominator: "3" },
    });
  });
});

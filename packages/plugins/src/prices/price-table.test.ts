import { describe, expect, it } from "vitest";
import { amountOf } from "../../test-support/amounts.js";
import { rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import { createPriceTable } from "./price-table.js";
import type { Price, PriceMoment } from "./price-table.js";

const at = (day: number, hour = 0): PriceMoment => ({
  date: { year: 2024, month: 1, day },
  time: { hour, minute: 0, second: 0 },
});

const price = (commodity: string, target: string, text: string, moment: PriceMoment): Price => ({
  commodity,
  moment,
  price: { commodity: target, perUnit: rationalOfAmount(amountOf(text, target)) },
});

const one: Rational = { numerator: 1n, denominator: 1n };

describe("latest", () => {
  it("finds the newest price at or before the moment, in whatever commodity", () => {
    const table = createPriceTable([
      price("ACME", "$", "10", at(1)),
      price("ACME", "EUR", "9", at(5)),
      price("ACME", "$", "12", at(9)),
    ]);
    expect(table.latest("ACME", at(7))?.price.commodity).toBe("EUR");
    expect(table.latest("ACME", at(9))?.price.commodity).toBe("$");
    expect(table.latest("ACME", at(9))?.price.perUnit).toEqual({ numerator: 12n, denominator: 1n });
  });

  it("finds nothing before the first price, or for an unpriced commodity", () => {
    const table = createPriceTable([price("ACME", "$", "10", at(5))]);
    expect(table.latest("ACME", at(4))).toBeUndefined();
    expect(table.latest("$", at(9))).toBeUndefined();
  });

  it("orders by time of day within a date", () => {
    const table = createPriceTable([
      price("ACME", "$", "10", at(5, 12)),
      price("ACME", "EUR", "9", at(5, 0)),
    ]);
    expect(table.latest("ACME", at(5, 6))?.price.commodity).toBe("EUR");
    expect(table.latest("ACME", at(5, 12))?.price.commodity).toBe("$");
  });

  it("lets the later line win at the same moment within one price commodity", () => {
    const table = createPriceTable([
      price("ACME", "$", "10", at(5)),
      price("ACME", "$", "11", at(5)),
    ]);
    expect(table.latest("ACME", at(5))?.price.perUnit).toEqual({ numerator: 11n, denominator: 1n });
  });

  describe("at the same moment in different price commodities", () => {
    const latestIn = (prices: readonly Price[]) =>
      table(prices).latest("ACME", at(15))?.price.commodity;
    const table = createPriceTable;

    it("takes the price commodity whose first line comes first", () => {
      expect(latestIn([price("ACME", "$", "3", at(15)), price("ACME", "EUR", "2", at(15))])).toBe(
        "$",
      );
      expect(latestIn([price("ACME", "EUR", "2", at(15)), price("ACME", "$", "3", at(15))])).toBe(
        "EUR",
      );
    });

    it("counts a first line at midnight written with a time like one without", () => {
      expect(
        latestIn([price("ACME", "$", "3", at(15)), price("ACME", "GBP", "5", at(15, 0))]),
      ).toBe("$");
    });

    it("gives the value of the last line of the winning pair", () => {
      const found = table([
        price("ACME", "$", "3", at(15)),
        price("ACME", "EUR", "2", at(15)),
        price("ACME", "GBP", "5", at(15)),
        price("ACME", "$", "4", at(15)),
      ]).latest("ACME", at(15));
      expect(found?.price).toEqual({ commodity: "$", perUnit: { numerator: 4n, denominator: 1n } });
    });

    it("counts a first line on an older date", () => {
      expect(
        latestIn([
          price("ACME", "EUR", "2", at(10)),
          price("ACME", "$", "3", at(15)),
          price("ACME", "EUR", "2.5", at(15)),
        ]),
      ).toBe("EUR");
    });

    it("counts a first line dated after the moment asked about", () => {
      expect(
        latestIn([
          price("ACME", "EUR", "2", at(20)),
          price("ACME", "$", "3", at(15)),
          price("ACME", "EUR", "2.5", at(15)),
        ]),
      ).toBe("EUR");
    });
  });
});

describe("priceCommodities", () => {
  it("names the commodities some price is written in, whatever its date", () => {
    const table = createPriceTable([
      price("ACME", "$", "10", at(20)),
      price("EUR", "GBP", "0.9", at(1)),
    ]);
    expect([...table.priceCommodities].toSorted()).toEqual(["$", "GBP"]);
  });

  it("preserves first appearance order and ignores repeated price commodities", () => {
    const table = createPriceTable([
      price("ZED", "USD", "1", at(1)),
      price("ACME", "EUR", "2", at(2)),
      price("USD", "ZED", "3", at(3)),
      price("", "", "4", at(4)),
      price("EUR", "USD", "5", at(5)),
    ]);

    expect([...table.priceCommodities]).toEqual(["USD", "EUR", "ZED", ""]);
  });

  it("keeps commodities that differ only in case apart", () => {
    const table = createPriceTable([
      price("ACME", "USD", "20", at(1)),
      price("ACME", "usd", "19", at(2)),
      price("usd", "USD", "1.5", at(3)),
    ]);

    expect([...table.priceCommodities]).toEqual(["USD", "usd"]);
    expect([...table.commodities]).toEqual(["ACME", "USD", "usd"]);
  });
});

describe("commodities", () => {
  it("names every commodity on either side of a price", () => {
    const table = createPriceTable([
      price("ACME", "$", "10", at(1)),
      price("EUR", "$", "1.1", at(1)),
    ]);
    expect([...table.commodities].toSorted()).toEqual(["$", "ACME", "EUR"]);
  });

  it("preserves interleaved first appearances, duplicates and an empty commodity", () => {
    const table = createPriceTable([
      price("ZED", "USD", "1", at(1)),
      price("ACME", "EUR", "2", at(2)),
      price("USD", "ZED", "3", at(3)),
      price("", "", "4", at(4)),
    ]);

    expect([...table.commodities]).toEqual(["ZED", "USD", "ACME", "EUR", ""]);
  });

  it("has empty commodity sets when there are no prices", () => {
    const table = createPriceTable([]);

    expect([...table.commodities]).toEqual([]);
    expect([...table.priceCommodities]).toEqual([]);
  });
});

const convert = (prices: readonly Price[], from: string, to: string, when = at(31)) =>
  createPriceTable(prices).convert(one, from, to, when);

describe("convert", () => {
  it("is the identity for a commodity and itself, even with no prices", () => {
    expect(convert([], "ACME", "ACME")).toEqual(one);
  });

  it("converts through a direct price", () => {
    expect(convert([price("ACME", "$", "20", at(1))], "ACME", "$")).toEqual({
      numerator: 20n,
      denominator: 1n,
    });
  });

  it("converts through an inverse price by dividing", () => {
    expect(convert([price("$", "EUR", "0.50", at(1))], "EUR", "$")).toEqual({
      numerator: 2n,
      denominator: 1n,
    });
  });

  it("scales the quantity", () => {
    const table = createPriceTable([price("ACME", "$", "20", at(1))]);
    expect(table.convert({ numerator: 3n, denominator: 2n }, "ACME", "$", at(1))).toEqual({
      numerator: 30n,
      denominator: 1n,
    });
  });

  it("is undefined when no chain joins the commodities", () => {
    expect(convert([price("ACME", "$", "20", at(1))], "ACME", "EUR")).toBeUndefined();
  });

  it("ignores prices after the moment", () => {
    expect(convert([price("ACME", "$", "20", at(10))], "ACME", "$", at(9))).toBeUndefined();
  });

  it("counts only the newest price between two commodities, whichever way it is written", () => {
    const prices = [price("ACME", "$", "20", at(1)), price("$", "ACME", "0.10", at(2))];
    expect(convert(prices, "ACME", "$")).toEqual({ numerator: 10n, denominator: 1n });
  });

  it("converts through the inverse of a zero price to zero", () => {
    expect(convert([price("ACME", "$", "0", at(1))], "$", "ACME")).toEqual({
      numerator: 0n,
      denominator: 1n,
    });
    expect(convert([price("ACME", "$", "0", at(1))], "ACME", "$")).toEqual({
      numerator: 0n,
      denominator: 1n,
    });
  });

  describe("choosing among chains", () => {
    it("prefers a chain whose oldest price is newer than a direct price", () => {
      const prices = [
        price("ACME", "$", "20", at(10)),
        price("ACME", "EUR", "10", at(15)),
        price("EUR", "$", "3", at(15)),
      ];
      expect(convert(prices, "ACME", "$")).toEqual({ numerator: 30n, denominator: 1n });
    });

    it("prefers a direct price over a chain whose oldest price is older", () => {
      const prices = [
        price("ACME", "$", "20", at(10)),
        price("ACME", "EUR", "10", at(15)),
        price("EUR", "$", "3", at(5)),
      ];
      expect(convert(prices, "ACME", "$")).toEqual({ numerator: 20n, denominator: 1n });
    });

    it("prefers a direct price over an equally dated two-step chain", () => {
      const prices = [
        price("ACME", "EUR", "10", at(15)),
        price("EUR", "$", "3", at(15)),
        price("ACME", "$", "20", at(15)),
      ];
      expect(convert(prices, "ACME", "$")).toEqual({ numerator: 20n, denominator: 1n });
    });

    it("prefers a three-step chain dated later over a two-step chain dated earlier", () => {
      const prices = [
        price("ACME", "EUR", "10", at(12)),
        price("EUR", "$", "3", at(12)),
        price("ACME", "GBP", "2", at(15)),
        price("GBP", "CHF", "5", at(15)),
        price("CHF", "$", "1", at(15)),
      ];
      expect(convert(prices, "ACME", "$")).toEqual({ numerator: 10n, denominator: 1n });
    });

    it("prefers a direct price at noon over a chain at midnight the same day", () => {
      const prices = [
        price("ACME", "EUR", "10", at(15)),
        price("EUR", "$", "3", at(15)),
        price("ACME", "$", "20", at(15, 12)),
      ];
      expect(convert(prices, "ACME", "$", at(15, 12))).toEqual({ numerator: 20n, denominator: 1n });
    });

    // A known gap: ledger breaks such ties by a rule not documented; this one is only deterministic.
    it("breaks a remaining tie by the earliest line of each step, whatever the commodity names", () => {
      const viaZed = [
        price("ACME", "ZED", "10", at(15)),
        price("ZED", "$", "1", at(15)),
        price("ACME", "BEE", "7", at(15)),
        price("BEE", "$", "1", at(15)),
      ];
      expect(convert(viaZed, "ACME", "$")).toEqual({ numerator: 10n, denominator: 1n });
      expect(convert([...viaZed.slice(2), ...viaZed.slice(0, 2)], "ACME", "$")).toEqual({
        numerator: 7n,
        denominator: 1n,
      });
    });

    it("does not loop through a cycle of prices", () => {
      const prices = [
        price("ACME", "EUR", "10", at(15)),
        price("EUR", "GBP", "2", at(15)),
        price("GBP", "ACME", "1", at(15)),
        price("GBP", "$", "4", at(14)),
      ];
      expect(convert(prices, "ACME", "$")).toEqual({ numerator: 4n, denominator: 1n });
    });
  });

  describe("with thousands of prices", () => {
    const commodityCount = 400;
    const crowded = Array.from({ length: 3000 }, (_, index) =>
      price(
        `C${index % commodityCount}`,
        `C${(index * 7 + 1) % commodityCount}`,
        `${(index % 9) + 1}`,
        at((index % 28) + 1),
      ),
    );

    it("converts between commodities the prices join, and only those", () => {
      const rate = createPriceTable([...crowded, price("C0", "C1", "2", at(31))]).convert(
        one,
        "C0",
        "C1",
        at(31),
      );
      expect(rate).toEqual({ numerator: 2n, denominator: 1n });
      expect(createPriceTable(crowded).convert(one, "C0", "UNPRICED", at(31))).toBeUndefined();
    });

    it("answers many distinct moments and pairs", () => {
      const table = createPriceTable(crowded);
      const answers = Array.from({ length: 28 }, (_, day) =>
        table.convert(one, "C0", `C${(day * 13) % commodityCount}`, at(day + 1)),
      );
      expect(answers.filter((answer) => answer !== undefined).length).toBeGreaterThan(0);
    });
  });
});

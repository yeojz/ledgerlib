import { describe, expect, it } from "vitest";
import type { Amount, CommodityStyle } from "@ledgerlib/core";
import { amountOf } from "../../test-support/amounts.js";
import { measuredAmountsOf } from "../commodity-totals/commodity-totals.js";
import { rationalOfAmount } from "../rational/rational.js";
import { createPriceTable } from "../prices/price-table.js";
import type { Price, PriceMoment } from "../prices/price-table.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import {
  splitValuationRequest,
  splitValuationArgs,
  valueExactAmount,
  valueMeasuredAmounts,
} from "./valuation.js";

const valueAmounts = (
  amounts: readonly Amount[],
  ...rest: Parameters<typeof valueMeasuredAmounts> extends [unknown, ...infer Rest] ? Rest : never
) => valueMeasuredAmounts(measuredAmountsOf(amounts, undefined), ...rest);

const moment = (day: number, hour = 0): PriceMoment => ({
  date: { year: 2024, month: 1, day },
  time: { hour, minute: 0, second: 0 },
});

describe("splitValuationRequest with -B", () => {
  it("reads -B and --basis without needing a date", () => {
    expect(splitValuationRequest(["-B", "Assets"])).toEqual({
      valuation: undefined,
      basis: true,
      rest: ["Assets"],
    });
    expect(splitValuationRequest(["--basis"]).basis).toBe(true);
  });

  it("reports no basis without the flag", () => {
    expect(splitValuationRequest(["Assets"]).basis).toBe(false);
  });

  it("reads -B together with a valuation, which values the weights", () => {
    expect(splitValuationRequest(["-B", "-X", "EUR", "--now", "2024-01-15"])).toEqual({
      valuation: { mode: { kind: "exchange", commodity: "EUR" }, now: moment(15) },
      basis: true,
      now: moment(15),
      rest: [],
    });
  });

  it("leaves -B after -- to the patterns", () => {
    expect(splitValuationRequest(["--", "-B"])).toEqual({
      valuation: undefined,
      basis: false,
      rest: ["-B"],
    });
  });

  it("keeps -B among the flags splitValuationArgs separates, without asking for a moment", () => {
    expect(splitValuationArgs(["-B", "Assets"], () => "2025-01-01")).toEqual({
      valuationArgs: ["-B"],
      rest: ["Assets"],
    });
    expect(splitValuationArgs(["-B", "-V"], () => "2025-01-01")).toEqual({
      valuationArgs: ["-B", "-V", "--now", "2025-01-01"],
      rest: [],
    });
  });
});

describe("splitValuationRequest now", () => {
  it("returns the --now moment with -V", () => {
    expect(splitValuationRequest(["-V", "--now", "2024-01-15"]).now).toEqual(moment(15));
  });

  it("returns the --now moment without a valuation flag", () => {
    expect(splitValuationRequest(["Assets", "--now", "2024-01-15 12:00:00"]).now).toEqual(
      moment(15, 12),
    );
  });

  it("returns no moment without --now", () => {
    expect(splitValuationRequest(["Assets"]).now).toBeUndefined();
  });
});

describe("splitValuationRequest", () => {
  it("returns no valuation and the args unchanged when there is no flag", () => {
    expect(splitValuationRequest(["Assets", "--depth", "2"])).toEqual({
      valuation: undefined,
      basis: false,
      rest: ["Assets", "--depth", "2"],
    });
  });

  it("reads -V with --now and removes both", () => {
    expect(splitValuationRequest(["-V", "Assets", "--now", "2024-01-15"])).toEqual({
      valuation: { mode: { kind: "market" }, now: moment(15) },
      basis: false,
      now: moment(15),
      rest: ["Assets"],
    });
  });

  it("reads --market as -V", () => {
    expect(splitValuationRequest(["--market", "--now", "2024-01-15"]).valuation?.mode).toEqual({
      kind: "market",
    });
  });

  it("reads -X and --exchange with a commodity", () => {
    const expected = { kind: "exchange", commodity: "EUR" };
    expect(splitValuationRequest(["-X", "EUR", "--now", "2024-01-15"]).valuation?.mode).toEqual(
      expected,
    );
    expect(
      splitValuationRequest(["--exchange", "EUR", "--now", "2024-01-15"]).valuation?.mode,
    ).toEqual(expected);
  });

  it("reads a symbol commodity", () => {
    expect(splitValuationRequest(["-X", "$", "--now", "2024-01-15"]).valuation?.mode).toEqual({
      kind: "exchange",
      commodity: "$",
    });
  });

  it("treats both -V and -X as exchange, in either order", () => {
    const expected = { kind: "exchange", commodity: "EUR" };
    expect(
      splitValuationRequest(["-V", "-X", "EUR", "--now", "2024-01-15"]).valuation?.mode,
    ).toEqual(expected);
    expect(
      splitValuationRequest(["-X", "EUR", "-V", "--now", "2024-01-15"]).valuation?.mode,
    ).toEqual(expected);
  });

  it("accepts slashes and a time of day in the same argument", () => {
    expect(splitValuationRequest(["-V", "--now", "2024/01/15 12:30:45"]).valuation?.now).toEqual({
      date: { year: 2024, month: 1, day: 15 },
      time: { hour: 12, minute: 30, second: 45 },
    });
  });

  it("gives no valuation for --now alone, and still removes it", () => {
    expect(splitValuationRequest(["--now", "2024-01-15", "Assets"])).toEqual({
      valuation: undefined,
      basis: false,
      now: moment(15),
      rest: ["Assets"],
    });
  });

  it("stops at -- and leaves what follows alone", () => {
    expect(splitValuationRequest(["-V", "--now", "2024-01-15", "--", "-V", "-X"])).toEqual({
      valuation: { mode: { kind: "market" }, now: moment(15) },
      basis: false,
      now: moment(15),
      rest: ["-V", "-X"],
    });
  });

  it.each([
    [["-V"], /--now/],
    [["-X", "EUR"], /--now/],
    [["-X", "EUR", "-X", "GBP", "--now", "2024-01-15"], /once/],
    [["-X", "--now", "2024-01-15"], /commodity/],
    [["-X", "", "--now", "2024-01-15"], /commodity/],
    [["-X"], /commodity/],
    [["-V", "--now"], /date/],
    [["-V", "--now", "2024-02-30"], /2024-02-30/],
    [["-V", "--now", "2024-01-15 25:00:00"], /2024-01-15 25:00:00/],
    [["-V", "--now", "15 January"], /YYYY-MM-DD/],
    [["-V", "--now", "2024-01-15", "--now", "2024-01-16"], /once/],
  ])("rejects %j", (args, message) => {
    expect(() => splitValuationRequest(args)).toThrow(ReportArgsError);
    expect(() => splitValuationRequest(args)).toThrow(message);
  });

  it("accepts 29 February in a leap year only", () => {
    expect(splitValuationRequest(["-V", "--now", "2024-02-29"]).valuation?.now.date.day).toBe(29);
    expect(() => splitValuationRequest(["-V", "--now", "2023-02-29"])).toThrow(ReportArgsError);
  });
});

const clock = () => "2025-01-02 03:04:05";

const refusingClock = () => {
  throw new Error("the clock must not be read");
};

describe("splitValuationArgs", () => {
  it("separates the flags, as written, from the other args", () => {
    expect(
      splitValuationArgs(["Assets", "-X", "EUR", "--now", "2024-01-15", "Cash"], clock),
    ).toEqual({
      valuationArgs: ["-X", "EUR", "--now", "2024-01-15"],
      rest: ["Assets", "Cash"],
    });
  });

  it("adds the current moment to a valuation without --now", () => {
    expect(splitValuationArgs(["-V", "Assets"], clock)).toEqual({
      valuationArgs: ["-V", "--now", "2025-01-02 03:04:05"],
      rest: ["Assets"],
    });
  });

  it("does not read the clock when --now is given or no valuation is asked for", () => {
    expect(splitValuationArgs(["-V", "--now", "2024-01-15"], refusingClock).valuationArgs).toEqual([
      "-V",
      "--now",
      "2024-01-15",
    ]);
    expect(splitValuationArgs(["Assets"], refusingClock).valuationArgs).toEqual([]);
  });

  it("rejects the same mistakes as splitValuationRequest", () => {
    expect(() => splitValuationArgs(["-X", ""], clock)).toThrow(ReportArgsError);
    expect(() => splitValuationArgs(["-V", "--now", "2024-02-30"], clock)).toThrow(ReportArgsError);
  });
});

const priceOf = (commodity: string, target: string, text: string, day: number): Price => ({
  commodity,
  moment: moment(day),
  price: { commodity: target, perUnit: rationalOfAmount(amountOf(text, target)) },
});

const style = (commodity: string, precision: number, placement: "prefix" | "suffix" = "prefix") =>
  ({
    commodity,
    placement,
    spaced: false,
    decimalMark: ".",
    groupMark: null,
    precision,
  }) satisfies CommodityStyle;

const styles = new Map([
  ["$", style("$", 2)],
  ["EUR", style("EUR", 2, "suffix")],
  ["ACME", style("ACME", 0, "suffix")],
]);

const market = { kind: "market" } as const;

describe("valueAmounts in market mode", () => {
  it("takes each commodity one step to the commodity of its latest price", () => {
    const table = createPriceTable([priceOf("ACME", "$", "20", 1)]);
    expect(valueAmounts([amountOf("10", "ACME")], market, moment(15), table, styles)).toEqual([
      amountOf("200.00", "$"),
    ]);
  });

  it("never converts a commodity some price is written in, even one dated after the moment", () => {
    const table = createPriceTable([
      priceOf("USD", "ZETA", "0.40", 11),
      priceOf("GAMA", "USD", "2.00", 25),
    ]);
    const usd = new Map([...styles, ["USD", style("USD", 2)], ["ZETA", style("ZETA", 0)]]);
    expect(valueAmounts([amountOf("100.00", "USD")], market, moment(15), table, usd)).toEqual([
      amountOf("100.00", "USD"),
    ]);
  });

  it("converts a commodity that is only priced, never a price commodity", () => {
    const table = createPriceTable([priceOf("USD", "ZETA", "0.40", 11)]);
    const usd = new Map([...styles, ["USD", style("USD", 2)], ["ZETA", style("ZETA", 0)]]);
    expect(valueAmounts([amountOf("100.00", "USD")], market, moment(15), table, usd)).toEqual([
      amountOf("40", "ZETA"),
    ]);
  });

  it("leaves ACME as XYZ and XYZ as XYZ when ACME is priced in XYZ and XYZ in $", () => {
    const table = createPriceTable([priceOf("ACME", "XYZ", "2", 1), priceOf("XYZ", "$", "3", 1)]);
    const withXyz = new Map([...styles, ["XYZ", style("XYZ", 0)]]);
    expect(
      valueAmounts(
        [amountOf("5", "ACME"), amountOf("4", "XYZ")],
        market,
        moment(15),
        table,
        withXyz,
      ),
    ).toEqual([amountOf("14", "XYZ")]);
  });

  it("does not chain: ACME priced in EUR and EUR priced in $ gives EUR", () => {
    const table = createPriceTable([
      priceOf("ACME", "EUR", "10", 1),
      priceOf("EUR", "$", "1.10", 1),
    ]);
    expect(valueAmounts([amountOf("3", "ACME")], market, moment(15), table, styles)).toEqual([
      amountOf("30.00", "EUR"),
    ]);
  });

  it("does not use inverse prices", () => {
    const table = createPriceTable([priceOf("$", "EUR", "0.50", 1)]);
    expect(valueAmounts([amountOf("10", "EUR")], market, moment(15), table, styles)).toEqual([
      amountOf("10.00", "EUR"),
    ]);
  });

  it("leaves a commodity with no price at or before the moment as it is", () => {
    const table = createPriceTable([priceOf("ACME", "$", "20", 20)]);
    expect(valueAmounts([amountOf("10", "ACME")], market, moment(15), table, styles)).toEqual([
      amountOf("10", "ACME"),
    ]);
  });

  it("sums exactly per resulting commodity and in code-point order", () => {
    const table = createPriceTable([priceOf("ACME", "$", "20", 1)]);
    const result = valueAmounts(
      [amountOf("1.50", "$"), amountOf("2", "ACME"), amountOf("5", "EUR")],
      market,
      moment(15),
      table,
      styles,
    );
    expect(result).toEqual([amountOf("41.50", "$"), amountOf("5.00", "EUR")]);
  });

  it("drops a commodity whose values sum to zero", () => {
    const table = createPriceTable([]);
    expect(
      valueAmounts(
        [amountOf("5", "EUR"), amountOf("-5", "EUR")],
        market,
        moment(15),
        table,
        styles,
      ),
    ).toEqual([]);
  });

  it("rounds the exact sum, not the parts: 1,000 USD at 1.10 USD per EUR", () => {
    const table = createPriceTable([priceOf("EUR", "USD", "1.10", 1)]);
    const usd = new Map([...styles, ["USD", style("USD", 2)]]);
    const exchange = { kind: "exchange", commodity: "EUR" } as const;
    expect(valueAmounts([amountOf("1000", "USD")], exchange, moment(15), table, usd)).toEqual([
      amountOf("909.09", "EUR"),
    ]);
    // Two thirds of a dollar: the sum 2/3 rounds to 0.67, where each third rounded alone would be 0.33.
    const thirds = createPriceTable([priceOf("EUR", "USD", "3", 1)]);
    expect(
      valueAmounts(
        [amountOf("1", "USD"), amountOf("1", "USD"), amountOf("1", "USD")],
        exchange,
        moment(15),
        thirds,
        usd,
      ),
    ).toEqual([amountOf("1.00", "EUR")]);
    expect(
      valueAmounts([amountOf("1", "USD"), amountOf("1", "USD")], exchange, moment(15), thirds, usd),
    ).toEqual([amountOf("0.67", "EUR")]);
  });

  it("drops an amount whose value rounds to zero at its display precision", () => {
    const table = createPriceTable([priceOf("ACME", "$", "0.004", 1)]);
    expect(valueAmounts([amountOf("1", "ACME")], market, moment(15), table, styles)).toEqual([]);
    expect(valueAmounts([amountOf("2", "ACME")], market, moment(15), table, styles)).toEqual([
      amountOf("0.01", "$"),
    ]);
  });

  it("returns the bare commodity exact", () => {
    const table = createPriceTable([priceOf("ACME", "", "0.125", 1)]);
    expect(valueAmounts([amountOf("3", "ACME")], market, moment(15), table, styles)).toEqual([
      amountOf("0.375", ""),
    ]);
  });

  it("throws when a result commodity has no style", () => {
    const table = createPriceTable([priceOf("ACME", "GBP", "2", 1)]);
    expect(() => valueAmounts([amountOf("1", "ACME")], market, moment(15), table, styles)).toThrow(
      RangeError,
    );
  });
});

describe("valueAmounts in exchange mode", () => {
  const exchange = { kind: "exchange", commodity: "$" } as const;

  it("converts through chains of prices", () => {
    const table = createPriceTable([
      priceOf("ACME", "EUR", "10", 1),
      priceOf("EUR", "$", "1.10", 1),
    ]);
    expect(valueAmounts([amountOf("3", "ACME")], exchange, moment(15), table, styles)).toEqual([
      amountOf("33.00", "$"),
    ]);
  });

  it("converts through an inverse price", () => {
    const table = createPriceTable([priceOf("$", "EUR", "0.50", 1)]);
    expect(valueAmounts([amountOf("10", "EUR")], exchange, moment(15), table, styles)).toEqual([
      amountOf("20.00", "$"),
    ]);
  });

  it("hides a value that rounds to zero in the target commodity's style", () => {
    const table = createPriceTable([priceOf("EUR", "$", "1000.00", 1)]);
    expect(valueAmounts([amountOf("1.00", "$")], exchange, moment(15), table, styles)).toEqual([
      amountOf("1.00", "$"),
    ]);
    const inEuros = { kind: "exchange", commodity: "EUR" } as const;
    expect(valueAmounts([amountOf("1.00", "$")], inEuros, moment(15), table, styles)).toEqual([]);
  });

  it("converts to zero through the inverse of a zero price", () => {
    const table = createPriceTable([priceOf("BETA", "USD", "0", 1)]);
    const withBeta = new Map([...styles, ["USD", style("USD", 2)], ["BETA", style("BETA", 0)]]);
    const inBeta = { kind: "exchange", commodity: "BETA" } as const;
    expect(
      valueAmounts(
        [amountOf("100.00", "USD"), amountOf("2", "BETA")],
        inBeta,
        moment(15),
        table,
        withBeta,
      ),
    ).toEqual([amountOf("2", "BETA")]);
  });

  it("never converts an amount with no commodity", () => {
    const table = createPriceTable([priceOf("ACME", "", "0.333", 1)]);
    const inAcme = { kind: "exchange", commodity: "ACME" } as const;
    expect(valueAmounts([amountOf("1", "")], inAcme, moment(15), table, styles)).toEqual([
      amountOf("1", ""),
    ]);
  });

  it("keeps the target commodity as it is and a commodity with no chain as it is", () => {
    const table = createPriceTable([priceOf("ACME", "$", "20", 1)]);
    expect(
      valueAmounts(
        [amountOf("1.5", "$"), amountOf("7", "EUR"), amountOf("1", "ACME")],
        exchange,
        moment(15),
        table,
        styles,
      ),
    ).toEqual([amountOf("21.50", "$"), amountOf("7.00", "EUR")]);
  });
});

const usdPerAcme = (text: string) => ({
  commodity: "USD",
  perUnit: rationalOfAmount(amountOf(text, "USD")),
});

describe("valueMeasuredAmounts with fixated prices", () => {
  const withUsd = new Map([...styles, ["USD", style("USD", 2)], ["SGD", style("SGD", 0)]]);
  const table = createPriceTable([
    priceOf("ACME", "USD", "25.00", 1),
    priceOf("USD", "SGD", "1.40", 1),
  ]);

  it("values a fixated amount at its fixed price whatever the table says", () => {
    const measured = [{ amount: amountOf("10", "ACME"), fixation: usdPerAcme("20.00") }];
    expect(valueMeasuredAmounts(measured, market, moment(15), table, withUsd)).toEqual([
      amountOf("200.00", "USD"),
    ]);
  });

  it("never converts a fixated value further, even in an exchange commodity with a price", () => {
    const measured = [{ amount: amountOf("10", "ACME"), fixation: usdPerAcme("20.00") }];
    const exchange = { kind: "exchange", commodity: "SGD" } as const;
    expect(valueMeasuredAmounts(measured, exchange, moment(15), table, withUsd)).toEqual([
      amountOf("200.00", "USD"),
    ]);
  });

  it("leaves a fixated amount in its own commodity when exchanging into that commodity", () => {
    const measured = [{ amount: amountOf("10", "ACME"), fixation: usdPerAcme("20.00") }];
    const exchange = { kind: "exchange", commodity: "ACME" } as const;
    expect(valueMeasuredAmounts(measured, exchange, moment(15), table, withUsd)).toEqual([
      amountOf("10", "ACME"),
    ]);
  });

  it("values the unfixed rest of the commodity at market beside the fixated part", () => {
    const measured = [
      { amount: amountOf("10", "ACME"), fixation: usdPerAcme("20.00") },
      { amount: amountOf("2", "ACME"), fixation: undefined },
    ];
    expect(valueMeasuredAmounts(measured, market, moment(15), table, withUsd)).toEqual([
      amountOf("250.00", "USD"),
    ]);
  });

  it("keeps a fixed price exact until display", () => {
    const thirdOfHundred = {
      commodity: "USD",
      perUnit: { numerator: 100n, denominator: 3n },
    };
    const measured = [{ amount: amountOf("3", "ACME"), fixation: thirdOfHundred }];
    expect(valueMeasuredAmounts(measured, market, moment(15), table, withUsd)).toEqual([
      amountOf("100.00", "USD"),
    ]);
  });
});

describe("valueExactAmount", () => {
  const sgd = { commodity: "SGD", quantity: { numerator: 736300n, denominator: 73n } };
  const table = createPriceTable([priceOf("SGD", "USD", "0.75", 1)]);
  const exactAcme = { commodity: "ACME", quantity: { numerator: 10n, denominator: 3n } };
  const fixedUsdPerAcme = { commodity: "USD", perUnit: { numerator: 6n, denominator: 1n } };
  const sgdPerUsd = { commodity: "SGD", perUnit: { numerator: 4n, denominator: 3n } };

  it("values a non-terminating quantity exactly under -X with a price", () => {
    expect(
      valueExactAmount(sgd, undefined, { kind: "exchange", commodity: "USD" }, moment(15), table),
    ).toEqual({ commodity: "USD", quantity: { numerator: 552225n, denominator: 73n } });
  });

  it("values a non-terminating quantity at the latest price under -V", () => {
    expect(valueExactAmount(sgd, undefined, market, moment(15), table)).toEqual({
      commodity: "USD",
      quantity: { numerator: 552225n, denominator: 73n },
    });
  });

  it("leaves a quantity unchanged when no price applies", () => {
    expect(valueExactAmount(sgd, undefined, market, moment(15), createPriceTable([]))).toEqual(sgd);
  });

  it("values at the fixed price under -V and goes no further", () => {
    expect(valueExactAmount(exactAcme, fixedUsdPerAcme, market, moment(15), table)).toEqual({
      commodity: "USD",
      quantity: { numerator: 20n, denominator: 1n },
    });
  });

  it("values at the fixed price under -X into another commodity and goes no further", () => {
    expect(
      valueExactAmount(
        exactAcme,
        sgdPerUsd,
        { kind: "exchange", commodity: "USD" },
        moment(15),
        table,
      ),
    ).toEqual({ commodity: "SGD", quantity: { numerator: 40n, denominator: 9n } });
  });

  it("leaves a fixated amount alone under -X into its own commodity", () => {
    expect(
      valueExactAmount(
        exactAcme,
        fixedUsdPerAcme,
        { kind: "exchange", commodity: "ACME" },
        moment(15),
        table,
      ),
    ).toEqual(exactAcme);
  });
});

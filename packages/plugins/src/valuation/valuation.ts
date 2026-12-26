import { journalTablesKey, parseCalendarDate, parseClockTime } from "@ledgerlib/core";
import { ReportArgsError } from "../report-args/report-args-error.js";
import type { Amount, CommodityStyle, ServiceReader } from "@ledgerlib/core";
import { compareCodePoints } from "../collation/collation.js";
import { addMeasuredInto } from "../commodity-totals/commodity-totals.js";
import type { MeasuredAmount, MeasuredTotal } from "../commodity-totals/commodity-totals.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { priceTableKey, startOfDay } from "../prices/price-table.js";
import type { PriceMoment, PriceTable } from "../prices/price-table.js";
import {
  addRationals,
  exactAmountOf,
  multiplyRationals,
  rationalOfAmount,
  roundedAmountOf,
} from "../rational/rational.js";
import type { ExactAmount, Rational } from "../rational/rational.js";
import type { UnitPrice } from "../posting-weight/posting-weight.js";
import type { ShownAmount } from "../report-rows/amount-fields.js";

export type ValuationMode =
  | { readonly kind: "market" }
  | { readonly kind: "exchange"; readonly commodity: string };

export type ValuationRequest = { readonly mode: ValuationMode; readonly now: PriceMoment };

function parseNow(text: string): PriceMoment {
  const space = text.indexOf(" ");
  const date = parseCalendarDate(space === -1 ? text : text.slice(0, space));
  const time = space === -1 ? startOfDay : parseClockTime(text.slice(space + 1));
  if (date === undefined || time === undefined) {
    throw new ReportArgsError(
      `"--now" got "${text}", which is not a date. Write a real date as YYYY-MM-DD, optionally followed by a space and HH:MM:SS, such as 2024-01-15 or 2024-01-15 12:00:00.`,
    );
  }
  return { date, time };
}

type ScannedFlags = {
  basis: boolean;
  market: boolean;
  exchange: string | undefined;
  now: PriceMoment | undefined;
  /** The flags and their values as written, in order. */
  flagArgs: string[];
  rest: string[];
};

function takeValue(args: Iterator<string>, flag: string, needs: string): string {
  const next = args.next();
  if (next.done === true || next.value === "" || next.value.startsWith("-")) {
    throw new ReportArgsError(`"${flag}" needs ${needs}.`);
  }
  return next.value;
}

function takeFlag(flags: ScannedFlags, arg: string, args: Iterator<string>): void {
  if (arg === "-B" || arg === "--basis") {
    flags.basis = true;
    flags.flagArgs.push(arg);
  } else if (arg === "-V" || arg === "--market") {
    flags.market = true;
    flags.flagArgs.push(arg);
  } else if (arg === "-X" || arg === "--exchange") {
    const commodity = takeValue(args, arg, "a commodity after it, such as -X EUR");
    if (flags.exchange !== undefined) {
      throw new ReportArgsError(
        `"${arg}" can be given only once. Keep one commodity, such as -X EUR.`,
      );
    }
    flags.exchange = commodity;
    flags.flagArgs.push(arg, commodity);
  } else if (arg === "--now") {
    const text = takeValue(args, arg, "a date after it, such as --now 2024-01-15");
    if (flags.now !== undefined) {
      throw new ReportArgsError(`"--now" can be given only once. Keep one date.`);
    }
    flags.now = parseNow(text);
    flags.flagArgs.push(arg, text);
  } else {
    flags.rest.push(arg);
  }
}

// Stops at `--`, which only ends the flags and is not kept.
function scanValuationArgs(args: readonly string[]): ScannedFlags {
  const flags: ScannedFlags = {
    basis: false,
    market: false,
    exchange: undefined,
    now: undefined,
    flagArgs: [],
    rest: [],
  };
  const stop = args.indexOf("--");
  const end = stop === -1 ? args.length : stop;
  const flaggable = args.slice(0, end)[Symbol.iterator]();
  for (let next = flaggable.next(); next.done !== true; next = flaggable.next()) {
    takeFlag(flags, next.value, flaggable);
  }
  flags.rest.push(...args.slice(end + 1));
  return flags;
}

function asksForValuation({ market, exchange }: ScannedFlags): boolean {
  return market || exchange !== undefined;
}

/**
 * Takes -B/--basis, -V/--market, -X/--exchange COMMODITY and --now DATE out of report args,
 * stopping at `--`; returns the other args in order, without the `--`, which only ends the flags.
 * `basis` asks to report weights; with a valuation, the weights are what gets valued. `now` is the
 * moment given with --now, whether or not a valuation was asked for.
 */
export function splitValuationRequest(args: readonly string[]): {
  readonly valuation: ValuationRequest | undefined;
  readonly basis: boolean;
  readonly now: PriceMoment | undefined;
  readonly rest: readonly string[];
} {
  const flags = scanValuationArgs(args);
  if (!asksForValuation(flags)) {
    return { valuation: undefined, basis: flags.basis, now: flags.now, rest: flags.rest };
  }
  if (flags.now === undefined) {
    throw new ReportArgsError(
      'Reporting at market value needs the date to value at. Add --now with a date, such as "--now 2024-01-15".',
    );
  }
  const mode: ValuationMode =
    flags.exchange === undefined
      ? { kind: "market" }
      : { kind: "exchange", commodity: flags.exchange };
  return {
    valuation: { mode, now: flags.now },
    basis: flags.basis,
    now: flags.now,
    rest: flags.rest,
  };
}

/**
 * Checks the valuation and basis flags among `args` and separates them from the other args. A request
 * for valuation without --now gets `--now` and `currentMoment()`, which is read only then, so the
 * caller owns the clock.
 */
export function splitValuationArgs(
  args: readonly string[],
  currentMoment: () => string,
): { readonly valuationArgs: readonly string[]; readonly rest: readonly string[] } {
  const flags = scanValuationArgs(args);
  const needsMoment = asksForValuation(flags) && flags.now === undefined;
  return {
    valuationArgs: needsMoment ? [...flags.flagArgs, "--now", currentMoment()] : flags.flagArgs,
    rest: flags.rest,
  };
}

// ledger never values a commodity some price is written in, and a bare number has no commodity to price.
function valueAtMarket(
  amount: ExactAmount,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
): ExactAmount {
  if (amount.commodity === "") {
    return amount;
  }
  if (mode.kind === "market") {
    const latest = table.priceCommodities.has(amount.commodity)
      ? undefined
      : table.latest(amount.commodity, at);
    return latest === undefined
      ? amount
      : {
          commodity: latest.price.commodity,
          quantity: multiplyRationals(amount.quantity, latest.price.perUnit),
        };
  }
  if (amount.commodity === mode.commodity) {
    return amount;
  }
  const converted = table.convert(amount.quantity, amount.commodity, mode.commodity, at);
  return converted === undefined ? amount : { commodity: mode.commodity, quantity: converted };
}

// Fixated amounts are worth their fixed value, in the fixed price's commodity, and no further;
// ledger still leaves an amount alone when asked to exchange it into its own commodity.
function valueWithFixedValue(
  amount: ExactAmount,
  fixedValue: ExactAmount | undefined,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
): ExactAmount {
  const exchangesIntoItself = mode.kind === "exchange" && mode.commodity === amount.commodity;
  if (fixedValue === undefined || exchangesIntoItself) {
    return valueAtMarket(amount, mode, at, table);
  }
  return fixedValue;
}

function valueMeasuredTotal(
  { amount, fixedValue }: MeasuredTotal,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
): ExactAmount {
  return valueWithFixedValue(
    { commodity: amount.commodity, quantity: rationalOfAmount(amount) },
    fixedValue === undefined
      ? undefined
      : { commodity: fixedValue.commodity, quantity: fixedValue.value },
    mode,
    at,
    table,
  );
}

/** The market value of an exact amount at `at`, at its fixated price when it has one, as balance and register value a posting. */
export function valueExactAmount(
  amount: ExactAmount,
  fixation: UnitPrice | undefined,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
): ExactAmount {
  const fixedValue =
    fixation === undefined
      ? undefined
      : {
          commodity: fixation.commodity,
          quantity: multiplyRationals(amount.quantity, fixation.perUnit),
        };
  return valueWithFixedValue(amount, fixedValue, mode, at, table);
}

function displayed(
  commodity: string,
  quantity: Rational,
  styles: ReadonlyMap<string, CommodityStyle>,
): Amount {
  if (commodity === "") {
    return exactAmountOf(quantity, commodity);
  }
  const style = styles.get(commodity);
  if (style === undefined) {
    throw new RangeError(`No style for commodity ${commodity}`);
  }
  return roundedAmountOf(quantity, commodity, style.precision);
}

/** The value rounded to its display precision, carrying the exact value it was rounded from when it has a commodity. */
function shown(
  commodity: string,
  quantity: Rational,
  styles: ReadonlyMap<string, CommodityStyle>,
): ShownAmount {
  const amount = displayed(commodity, quantity, styles);
  return commodity === "" ? amount : { ...amount, exact: quantity };
}

/** Market values of `totals` at `at`, as `valueMeasuredTotals` gives them, each carrying the exact value it was rounded from, so a report row can carry more places than its text. */
export function valueShownTotals(
  totals: Iterable<MeasuredTotal>,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
  styles: ReadonlyMap<string, CommodityStyle>,
): readonly ShownAmount[] {
  const sums = new Map<string, Rational>();
  for (const total of totals) {
    const valued = valueMeasuredTotal(total, mode, at, table);
    const sum = sums.get(valued.commodity);
    sums.set(
      valued.commodity,
      sum === undefined ? valued.quantity : addRationals(sum, valued.quantity),
    );
  }
  return [...sums]
    .toSorted(([left], [right]) => compareCodePoints(left, right))
    .map(([commodity, sum]) => shown(commodity, sum, styles))
    .filter((amount) => amount.quantity !== 0n);
}

/** Market values of `totals` at `at`, summed exactly per resulting commodity, in code-point order of commodity, each rounded to its display precision in `styles`; one that rounds to zero is left out. */
export function valueMeasuredTotals(
  totals: Iterable<MeasuredTotal>,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
  styles: ReadonlyMap<string, CommodityStyle>,
): readonly Amount[] {
  return valueShownTotals(totals, mode, at, table, styles).map(
    ({ quantity, scale, commodity }): Amount => ({ quantity, scale, commodity }),
  );
}

/** Market values of `measured` amounts, as `valueMeasuredTotals` gives for their totals. */
export function valueMeasuredAmounts(
  measured: Iterable<MeasuredAmount>,
  mode: ValuationMode,
  at: PriceMoment,
  table: PriceTable,
  styles: ReadonlyMap<string, CommodityStyle>,
): readonly Amount[] {
  const totals = new Map<string, MeasuredTotal>();
  addMeasuredInto(totals, measured);
  return valueMeasuredTotals(totals.values(), mode, at, table, styles);
}

/** The price table of the journal, and the styles to show valued amounts in: the journal's own plus a default for commodities seen only in prices. */
export function valuedReportBasis(
  postedStyles: ReadonlyMap<string, CommodityStyle>,
  services: Pick<ServiceReader, "use">,
): {
  readonly table: PriceTable;
  readonly styles: ReadonlyMap<string, CommodityStyle>;
} {
  const table = services.use(priceTableKey);
  return {
    table,
    styles: withDefaultStyles(
      postedStyles,
      table.commodities,
      services.use(journalTablesKey).numberFormat.decimalMark,
    ),
  };
}

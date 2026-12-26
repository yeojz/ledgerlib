import type { CalendarDate } from "@ledgerlib/core";
import type { UnitPrice } from "../posting-weight/posting-weight.js";
import type { Rational } from "../rational/rational.js";

/** What an `instrument` tag on an `account` directive declares the account to hold. */
export type InstrumentKind = "deposit" | "bill" | "bond";

/** How the days between two dates count as a fraction of a year: actual days over 365 or 360, or 30E/360. */
export type DayCount = "act/365" | "act/360" | "30/360";

/** A period length, counted in whole months back from the maturity date. */
export type Frequency = "annual" | "semiannual" | "quarterly" | "monthly";

/** When interest joins the principal: never, or at the end of every period. */
export type Compounding = "simple" | Frequency;

/** When interest leaves the instrument: with the principal at maturity, or at the end of every period before it. */
export type Payout = "maturity" | Frequency;

/** An annual rate as an exact fraction, 3.50% as 7/200, in force from `from` until the next step, or for the whole term when `from` is undefined. */
export type RateStep = { readonly from: CalendarDate | undefined; readonly rate: Rational };

/** The terms of a deposit or a bond: principal earns interest at its rates until maturity. */
export type InterestTerms = {
  readonly kind: "deposit" | "bond";
  readonly maturity: CalendarDate;
  readonly dayCount: DayCount;
  readonly compounding: Compounding;
  readonly payout: Payout;
  /** Never empty: one undated step, or dated steps in ascending date order. */
  readonly rates: readonly RateStep[];
};

/** The terms of a bill: units bought below `face` per unit, each repaid at `face` on maturity. */
export type DiscountTerms = {
  readonly kind: "bill";
  readonly maturity: CalendarDate;
  readonly dayCount: DayCount;
  readonly face: UnitPrice;
};

export type InstrumentTerms = InterestTerms | DiscountTerms;

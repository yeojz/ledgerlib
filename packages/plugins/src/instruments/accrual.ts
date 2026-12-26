import type { CalendarDate } from "@ledgerlib/core";
import {
  addRationals,
  divideRationals,
  multiplyRationals,
  negateRational,
  oneRational,
  zeroRational,
} from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import type { DayCount, DiscountTerms, Frequency, InterestTerms } from "./instrument-terms.js";
import { daysBetween, lastDayOfMonth } from "../calendar-date/calendar-arithmetic.js";
import { compareDates } from "../calendar-date/compare-dates.js";

export type Accrual = { readonly earned: Rational; readonly accrued: Rational };

const monthsPerPeriod: Record<Frequency, number> = {
  annual: 12,
  semiannual: 6,
  quarterly: 3,
  monthly: 1,
};

function earlierOf(left: CalendarDate, right: CalendarDate): CalendarDate {
  return compareDates(left, right) <= 0 ? left : right;
}

function thirtyEPosition({ year, month, day }: CalendarDate): number {
  return 360 * year + 30 * month + Math.min(day, 30);
}

function thirtyEDays(from: CalendarDate, to: CalendarDate): number {
  return thirtyEPosition(to) - thirtyEPosition(from);
}

function wholeNumber(value: number): Rational {
  return { numerator: BigInt(value), denominator: 1n };
}

export function yearFraction(basis: DayCount, from: CalendarDate, to: CalendarDate): Rational {
  if (compareDates(to, from) < 0) {
    throw new RangeError("The end date is before the start date");
  }
  if (basis === "30/360") {
    return divideRationals(wholeNumber(thirtyEDays(from, to)), wholeNumber(360));
  }
  const yearLength = basis === "act/365" ? 365 : 360;
  return divideRationals(wholeNumber(daysBetween(from, to)), wholeNumber(yearLength));
}

function monthsBefore(date: CalendarDate, months: number): CalendarDate {
  const index = date.year * 12 + (date.month - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const endOfMonth = lastDayOfMonth(year, month);
  if (date.day === lastDayOfMonth(date.year, date.month)) {
    return { year, month, day: endOfMonth };
  }
  return { year, month, day: Math.min(date.day, endOfMonth) };
}

export function periodEnds(
  maturity: CalendarDate,
  frequency: Frequency,
  after: CalendarDate,
  until: CalendarDate,
): readonly CalendarDate[] {
  const ends: CalendarDate[] = [];
  for (let back = 0; ; back += 1) {
    const candidate = monthsBefore(maturity, back * monthsPerPeriod[frequency]);
    if (compareDates(candidate, after) <= 0) {
      break;
    }
    if (compareDates(candidate, until) <= 0) {
      ends.push(candidate);
    }
  }
  return ends.toReversed();
}

function rateOn(terms: InterestTerms, date: CalendarDate): Rational {
  let rate = zeroRational;
  for (const step of terms.rates) {
    if (step.from === undefined || compareDates(step.from, date) <= 0) {
      rate = step.rate;
    }
  }
  return rate;
}

function isStrictlyBetween(date: CalendarDate, after: CalendarDate, before: CalendarDate): boolean {
  return compareDates(date, after) > 0 && compareDates(date, before) < 0;
}

function containsDate(dates: readonly CalendarDate[], date: CalendarDate): boolean {
  return dates.some((candidate) => compareDates(candidate, date) === 0);
}

function segmentBoundaries(
  terms: InterestTerms,
  start: CalendarDate,
  end: CalendarDate,
  compoundingEnds: readonly CalendarDate[],
  payoutEnds: readonly CalendarDate[],
): readonly CalendarDate[] {
  const steps = terms.rates.flatMap((step) =>
    step.from !== undefined && isStrictlyBetween(step.from, start, end) ? [step.from] : [],
  );
  const boundaries = [...steps, ...compoundingEnds, ...payoutEnds, end];
  boundaries.sort(compareDates);
  return boundaries.filter(
    (date, index) => index === 0 || compareDates(boundaries[index - 1] ?? date, date) !== 0,
  );
}

export function accrueInterest(
  terms: InterestTerms,
  start: CalendarDate,
  to: CalendarDate,
): Accrual {
  const end = earlierOf(to, terms.maturity);
  if (compareDates(end, start) <= 0) {
    return { earned: zeroRational, accrued: zeroRational };
  }
  const compoundingEnds =
    terms.compounding === "simple" ? [] : periodEnds(terms.maturity, terms.compounding, start, end);
  const payoutEnds =
    terms.payout === "maturity"
      ? []
      : periodEnds(terms.maturity, terms.payout, start, end).filter(
          (date) => compareDates(date, terms.maturity) < 0,
        );
  let balance = oneRational;
  let earned = zeroRational;
  let unpaid = zeroRational;
  let uncompounded = zeroRational;
  let segmentStart = start;
  for (const boundary of segmentBoundaries(terms, start, end, compoundingEnds, payoutEnds)) {
    const interest = multiplyRationals(
      multiplyRationals(balance, rateOn(terms, segmentStart)),
      yearFraction(terms.dayCount, segmentStart, boundary),
    );
    earned = addRationals(earned, interest);
    unpaid = addRationals(unpaid, interest);
    uncompounded = addRationals(uncompounded, interest);
    if (containsDate(compoundingEnds, boundary)) {
      balance = addRationals(balance, uncompounded);
      uncompounded = zeroRational;
    }
    if (containsDate(payoutEnds, boundary)) {
      unpaid = zeroRational;
    }
    segmentStart = boundary;
  }
  return { earned, accrued: unpaid };
}

export function accreteDiscount(
  terms: DiscountTerms,
  price: Rational,
  start: CalendarDate,
  to: CalendarDate,
): Rational {
  if (compareDates(to, start) <= 0 || compareDates(start, terms.maturity) >= 0) {
    return zeroRational;
  }
  const discount = addRationals(terms.face.perUnit, negateRational(price));
  const term = yearFraction(terms.dayCount, start, terms.maturity);
  if (term.numerator === 0n) {
    // The day count puts start and maturity on the same day, so the discount is earned all at once, at maturity.
    return compareDates(to, terms.maturity) >= 0 ? discount : zeroRational;
  }
  const elapsed = yearFraction(terms.dayCount, start, earlierOf(to, terms.maturity));
  return multiplyRationals(discount, divideRationals(elapsed, term));
}

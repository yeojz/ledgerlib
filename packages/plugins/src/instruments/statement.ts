import type { Amount, CalendarDate } from "@ledgerlib/core";
import type { Disposal, Lot } from "../lots/lots-service.js";
import {
  addRationals,
  exactAmountOf,
  multiplyRationals,
  negateRational,
  oneRational,
  rationalOfAmount,
  zeroRational,
} from "../rational/rational.js";
import type { ExactAmount, Rational } from "../rational/rational.js";
import { accreteDiscount, accrueInterest } from "./accrual.js";
import type { Accrual } from "./accrual.js";
import type { Placement, PlacementStatement } from "./instruments-service.js";
import { compareDates } from "../calendar-date/compare-dates.js";

/** What one unit of a placement is worth at a date, in the commodity the statement reports. */
type UnitTerms = {
  readonly commodity: string;
  readonly principal: Rational;
  readonly accrualTo: (date: CalendarDate) => Accrual;
  readonly maturityValue: Rational;
};

function absoluteOf(value: Rational): Rational {
  return value.numerator < 0n ? { ...value, numerator: -value.numerator } : value;
}

function sumOf(values: readonly Rational[]): Rational {
  return values.reduce(addRationals, zeroRational);
}

function unitTermsOf(placement: Placement): UnitTerms {
  const { terms, lot } = placement;
  if (terms.kind !== "bill") {
    return {
      commodity: lot.commodity,
      principal: oneRational,
      accrualTo: (date) => accrueInterest(terms, lot.date, date),
      maturityValue: addRationals(
        oneRational,
        accrueInterest(terms, lot.date, terms.maturity).accrued,
      ),
    };
  }
  if (lot.basis === undefined || lot.basis.commodity !== terms.face.commodity) {
    throw new RangeError(
      `The bill placed in "${placement.account}" has no cost in ${terms.face.commodity}, so its discount cannot be worked out. Give the placement a cost in ${terms.face.commodity}, such as @ ${terms.face.commodity} 980.00.`,
    );
  }
  const cost = lot.basis.perUnit;
  const discountTo = (date: CalendarDate): Accrual => {
    const discount = accreteDiscount(terms, cost, lot.date, date);
    return { accrued: discount, earned: discount };
  };
  return {
    commodity: terms.face.commodity,
    principal: cost,
    accrualTo: discountTo,
    maturityValue: terms.face.perUnit,
  };
}

function disposalsUpTo(placement: Placement, asOf: CalendarDate): readonly Disposal[] {
  return placement.disposals.filter((disposal) => compareDates(disposal.date, asOf) <= 0);
}

function unitsDisposed(disposals: readonly Disposal[]): Rational {
  return sumOf(disposals.map((disposal) => absoluteOf(rationalOfAmount(disposal.quantity))));
}

// Keeps the scale the lot was written at, so 600 of a 1,000.00 lot stays 600.00.
function openQuantityOf(open: Rational, lot: Lot): Amount {
  const exact = exactAmountOf(open, lot.commodity);
  if (exact.scale >= lot.quantity.scale) {
    return exact;
  }
  return {
    ...exact,
    quantity: exact.quantity * 10n ** BigInt(lot.quantity.scale - exact.scale),
    scale: lot.quantity.scale,
  };
}

function lastDateOf(disposals: readonly Disposal[]): CalendarDate | undefined {
  return disposals
    .map((disposal) => disposal.date)
    .reduce<CalendarDate | undefined>(
      (latest, date) => (latest === undefined || compareDates(date, latest) > 0 ? date : latest),
      undefined,
    );
}

/** The placement at the end of `asOf`: units disposed on or before it are gone, each having earned up to its own disposal. */
export function statementOf(placement: Placement, asOf: CalendarDate): PlacementStatement {
  const { lot } = placement;
  const disposals = disposalsUpTo(placement, asOf);
  const open = addRationals(
    rationalOfAmount(lot.quantity),
    negateRational(unitsDisposed(disposals)),
  );
  const unit = unitTermsOf(placement);
  const money = (perUnit: Rational): ExactAmount => ({
    commodity: unit.commodity,
    quantity: multiplyRationals(open, perUnit),
  });
  const { accrued, earned } = unit.accrualTo(asOf);
  const earnedOnDisposed = sumOf(
    disposals.map((disposal) =>
      multiplyRationals(
        absoluteOf(rationalOfAmount(disposal.quantity)),
        unit.accrualTo(disposal.date).earned,
      ),
    ),
  );
  const earnedOnOpen = money(earned);
  return {
    placement,
    asOf,
    openQuantity: openQuantityOf(open, lot),
    principal: money(unit.principal),
    accrued: money(accrued),
    value: money(addRationals(unit.principal, accrued)),
    maturityValue: money(unit.maturityValue),
    earned: {
      commodity: unit.commodity,
      quantity: addRationals(earnedOnOpen.quantity, earnedOnDisposed),
    },
    closedOn: open.numerator === 0n ? lastDateOf(disposals) : undefined,
  };
}

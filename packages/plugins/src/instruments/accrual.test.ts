import { describe, expect, it } from "vitest";
import type { CalendarDate } from "@ledgerlib/core";
import { addRationals, multiplyRationals } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import { accreteDiscount, accrueInterest, periodEnds, yearFraction } from "./accrual.js";
import type { InterestTerms } from "./instrument-terms.js";

function date(year: number, month: number, day: number): CalendarDate {
  return { year, month, day };
}

function fraction(numerator: bigint, denominator: bigint): Rational {
  return { numerator, denominator };
}

function shown(value: Rational): string {
  return `${value.numerator}/${value.denominator}`;
}

function sum(...values: Rational[]): Rational {
  return values.reduce(addRationals, fraction(0n, 1n));
}

function product(...values: Rational[]): Rational {
  return values.reduce(multiplyRationals, fraction(1n, 1n));
}

function shownDates(dates: readonly CalendarDate[]): string[] {
  return dates.map(({ year, month, day }) => `${year}-${month}-${day}`);
}

const deposit: InterestTerms = {
  kind: "deposit",
  maturity: date(2026, 7, 15),
  dayCount: "act/365",
  compounding: "simple",
  payout: "maturity",
  rates: [{ from: undefined, rate: fraction(7n, 200n) }],
};

describe("yearFraction", () => {
  it("counts 30E/360 from 2026-01-31 to 2026-02-28 as 28/360", () => {
    // f(2026-02-28) - f(2026-01-31) = (360*2026 + 60 + 28) - (360*2026 + 30 + 30) = 28
    expect(shown(yearFraction("30/360", date(2026, 1, 31), date(2026, 2, 28)))).toBe("7/90");
  });

  it("clamps day 31 to 30 on both ends in 30E/360", () => {
    // 2026-01-31 to 2026-03-31: 60 days over 360
    expect(shown(yearFraction("30/360", date(2026, 1, 31), date(2026, 3, 31)))).toBe("1/6");
  });

  it("counts actual days over 365 on act/365", () => {
    expect(shown(yearFraction("act/365", date(2026, 1, 15), date(2026, 4, 15)))).toBe("18/73");
  });

  it("counts the leap day across 2028-02-29 on act/365", () => {
    // 2028-02-28 to 2028-03-01 is 2 actual days
    expect(shown(yearFraction("act/365", date(2028, 2, 28), date(2028, 3, 1)))).toBe("2/365");
  });

  it("counts actual days over 360 on act/360", () => {
    // 90 days over 360
    expect(shown(yearFraction("act/360", date(2026, 1, 15), date(2026, 4, 15)))).toBe("1/4");
  });

  it("is zero for the same date", () => {
    expect(shown(yearFraction("act/365", date(2026, 1, 1), date(2026, 1, 1)))).toBe("0/1");
  });

  it("throws a RangeError when to is before from", () => {
    expect(() => yearFraction("act/365", date(2026, 1, 2), date(2026, 1, 1))).toThrow(RangeError);
  });
});

describe("periodEnds", () => {
  it("clamps the day to the end of a shorter month without drifting", () => {
    // 2026-08-31 minus 6 months is 2026-02-28, minus 12 months is 2025-08-31, minus 18 is 2025-02-28
    expect(
      shownDates(periodEnds(date(2026, 8, 31), "semiannual", date(2025, 3, 1), date(2026, 8, 31))),
    ).toEqual(["2025-8-31", "2026-2-28", "2026-8-31"]);
  });

  it("counts monthly ends from the maturity day each time", () => {
    // 2026-05-31 minus 1, 2, 3 months: 04-30, 03-31, 02-28
    expect(
      shownDates(periodEnds(date(2026, 5, 31), "monthly", date(2026, 1, 31), date(2026, 5, 31))),
    ).toEqual(["2026-2-28", "2026-3-31", "2026-4-30", "2026-5-31"]);
  });

  it("excludes an end equal to after and includes an end equal to until", () => {
    expect(
      shownDates(periodEnds(date(2026, 12, 1), "quarterly", date(2026, 3, 1), date(2026, 9, 1))),
    ).toEqual(["2026-6-1", "2026-9-1"]);
  });

  it("steps annually", () => {
    expect(
      shownDates(periodEnds(date(2030, 1, 1), "annual", date(2027, 6, 1), date(2030, 1, 1))),
    ).toEqual(["2028-1-1", "2029-1-1", "2030-1-1"]);
  });

  it("ends every period on a month's last day when maturity is one", () => {
    // 2026-06-30 is June's last day, so the end six months before is 2025-12-31, not 2025-12-30
    expect(
      shownDates(periodEnds(date(2026, 6, 30), "semiannual", date(2025, 6, 1), date(2026, 6, 30))),
    ).toEqual(["2025-6-30", "2025-12-31", "2026-6-30"]);
  });

  it("ends every period on a month's last day when maturity is the last day of February", () => {
    expect(
      shownDates(periodEnds(date(2027, 2, 28), "quarterly", date(2026, 5, 1), date(2027, 2, 28))),
    ).toEqual(["2026-5-31", "2026-8-31", "2026-11-30", "2027-2-28"]);
  });

  it("ends periods on month-ends counted back from 29 February in a leap year", () => {
    expect(
      shownDates(periodEnds(date(2028, 2, 29), "quarterly", date(2027, 5, 1), date(2028, 2, 29))),
    ).toEqual(["2027-5-31", "2027-8-31", "2027-11-30", "2028-2-29"]);
  });

  it("ends a period on 29 February when counting back from 28 February into a leap year", () => {
    expect(
      shownDates(periodEnds(date(2029, 2, 28), "annual", date(2027, 6, 1), date(2029, 2, 28))),
    ).toEqual(["2028-2-29", "2029-2-28"]);
  });

  it("keeps the 28th when maturity is 28 February of a leap year", () => {
    expect(
      shownDates(periodEnds(date(2028, 2, 28), "semiannual", date(2027, 3, 1), date(2028, 2, 28))),
    ).toEqual(["2027-8-28", "2028-2-28"]);
  });

  it("keeps the maturity day when maturity is not a month's last day", () => {
    // 2026-08-30 minus 6 months clamps to 2026-02-28, minus 12 months is 2025-08-30
    expect(
      shownDates(periodEnds(date(2026, 8, 30), "semiannual", date(2025, 3, 1), date(2026, 8, 30))),
    ).toEqual(["2025-8-30", "2026-2-28", "2026-8-30"]);
  });

  it("is empty when no end falls in the window", () => {
    expect(periodEnds(date(2030, 1, 1), "annual", date(2029, 2, 1), date(2029, 12, 31))).toEqual(
      [],
    );
  });
});

describe("accrueInterest", () => {
  it("earns simple interest to 2026-04-15 as 7/200 * 90/365", () => {
    const result = accrueInterest(deposit, date(2026, 1, 15), date(2026, 4, 15));
    const expected = product(fraction(7n, 200n), fraction(90n, 365n));
    expect(shown(result.earned)).toBe(shown(expected));
    expect(shown(result.accrued)).toBe(shown(expected));
  });

  it("earns simple interest to maturity as 7/200 * 181/365", () => {
    const result = accrueInterest(deposit, date(2026, 1, 15), date(2026, 7, 15));
    expect(shown(result.earned)).toBe(shown(product(fraction(7n, 200n), fraction(181n, 365n))));
  });

  it("clamps a date past maturity to maturity", () => {
    const atMaturity = accrueInterest(deposit, date(2026, 1, 15), date(2026, 7, 15));
    const after = accrueInterest(deposit, date(2026, 1, 15), date(2026, 8, 1));
    expect(after).toEqual(atMaturity);
  });

  it("earns nothing when to is not after start", () => {
    const result = accrueInterest(deposit, date(2026, 1, 15), date(2026, 1, 15));
    expect(shown(result.earned)).toBe("0/1");
    expect(shown(result.accrued)).toBe("0/1");
  });

  it("compounds monthly: 1.0031 * 1.0028 * 1.0031 - 1 to maturity", () => {
    // 3.65% / 365 = 0.0001 per day: Jan 31 days, Feb 28 days, Mar 31 days
    const compounding: InterestTerms = {
      kind: "deposit",
      maturity: date(2026, 4, 1),
      dayCount: "act/365",
      compounding: "monthly",
      payout: "maturity",
      rates: [{ from: undefined, rate: fraction(73n, 2000n) }],
    };
    const result = accrueInterest(compounding, date(2026, 1, 1), date(2026, 4, 1));
    const grown = product(
      fraction(10031n, 10000n),
      fraction(10028n, 10000n),
      fraction(10031n, 10000n),
    );
    const expected = addRationals(grown, fraction(-1n, 1n));
    expect(shown(result.earned)).toBe(shown(expected));
    expect(shown(result.accrued)).toBe(shown(expected));
  });

  it("compounds the first month into the balance mid-period: 0.0031 + 1.0031 * 14 * 0.0001", () => {
    const compounding: InterestTerms = {
      kind: "deposit",
      maturity: date(2026, 4, 1),
      dayCount: "act/365",
      compounding: "monthly",
      payout: "maturity",
      rates: [{ from: undefined, rate: fraction(73n, 2000n) }],
    };
    const result = accrueInterest(compounding, date(2026, 1, 1), date(2026, 2, 15));
    const expected = sum(
      fraction(31n, 10000n),
      product(fraction(10031n, 10000n), fraction(14n, 10000n)),
    );
    expect(shown(result.earned)).toBe(shown(expected));
  });

  describe("bond with stepped rates and semiannual payout", () => {
    const bond: InterestTerms = {
      kind: "bond",
      maturity: date(2036, 1, 1),
      dayCount: "30/360",
      compounding: "simple",
      payout: "semiannual",
      rates: [
        { from: date(2026, 1, 1), rate: fraction(1n, 40n) },
        { from: date(2027, 1, 1), rate: fraction(11n, 400n) },
        { from: date(2028, 1, 1), rate: fraction(3n, 100n) },
      ],
    };

    it("earns across the first rate step and accrues only since the last payout", () => {
      // 0.025*0.5 (to 2026-07-01) + 0.025*0.5 (to 2027-01-01) + 0.0275*90/360 (to 2027-04-01)
      const result = accrueInterest(bond, date(2026, 1, 1), date(2027, 4, 1));
      const sinceLastPayout = product(fraction(11n, 400n), fraction(90n, 360n));
      const expected = sum(
        product(fraction(1n, 40n), fraction(1n, 2n)),
        product(fraction(1n, 40n), fraction(1n, 2n)),
        sinceLastPayout,
      );
      expect(shown(result.earned)).toBe(shown(expected));
      expect(shown(result.accrued)).toBe(shown(sinceLastPayout));
    });

    it("accrues only the last half year at maturity: 0.03 * 0.5 since 2035-07-01", () => {
      const result = accrueInterest(bond, date(2026, 1, 1), date(2036, 1, 1));
      expect(shown(result.accrued)).toBe(shown(product(fraction(3n, 100n), fraction(1n, 2n))));
    });

    it("earns nothing before the first dated rate is in force", () => {
      const result = accrueInterest(bond, date(2025, 7, 1), date(2026, 1, 1));
      expect(shown(result.earned)).toBe("0/1");
    });
  });
});

describe("accrueInterest near a payout on a month's last day", () => {
  const semiannualDeposit: InterestTerms = {
    kind: "deposit",
    maturity: date(2026, 6, 30),
    dayCount: "act/365",
    compounding: "simple",
    payout: "semiannual",
    rates: [{ from: undefined, rate: fraction(73n, 2000n) }],
  };

  it("pays out on 2025-12-31 on act/365, leaving nothing accrued: 184 days at 0.0001", () => {
    // 3.65% / 365 = 0.0001 per day; 2025-06-30 to 2025-12-31 is 31+31+30+31+30+31 = 184 days
    const result = accrueInterest(semiannualDeposit, date(2025, 6, 30), date(2025, 12, 31));
    expect(shown(result.earned)).toBe(shown(product(fraction(184n, 10000n))));
    expect(shown(result.accrued)).toBe("0/1");
  });

  it("accrues 5 days since the 2025-12-31 payout on act/365: 0.0005", () => {
    const result = accrueInterest(semiannualDeposit, date(2025, 6, 30), date(2026, 1, 5));
    expect(shown(result.earned)).toBe(shown(product(fraction(189n, 10000n))));
    expect(shown(result.accrued)).toBe(shown(product(fraction(5n, 10000n))));
  });

  it("compounds monthly on month-ends: 1.0030 * 1.0031 * 1.0015 - 1 to 2026-06-15", () => {
    // 3.65% / 365 = 0.0001 per day: 2026-03-31 to 04-30 is 30 days, to 05-31 is 31, to 06-15 is 15
    const compounding: InterestTerms = {
      kind: "deposit",
      maturity: date(2026, 6, 30),
      dayCount: "act/365",
      compounding: "monthly",
      payout: "maturity",
      rates: [{ from: undefined, rate: fraction(73n, 2000n) }],
    };
    const result = accrueInterest(compounding, date(2026, 3, 31), date(2026, 6, 15));
    const grown = product(
      fraction(10030n, 10000n),
      fraction(10031n, 10000n),
      fraction(10015n, 10000n),
    );
    const expected = addRationals(grown, fraction(-1n, 1n));
    expect(shown(result.earned)).toBe(shown(expected));
    expect(shown(result.accrued)).toBe(shown(expected));
  });

  it("accrues 15 days since the 2026-11-30 payout on 30/360: 0.03 * 15/360", () => {
    // 30E/360 counts 2026-11-28 to 2026-11-30 as 2 days, so a payout clamped to the 28th would accrue 17
    const bond: InterestTerms = {
      kind: "bond",
      maturity: date(2027, 2, 28),
      dayCount: "30/360",
      compounding: "simple",
      payout: "quarterly",
      rates: [{ from: undefined, rate: fraction(3n, 100n) }],
    };
    const result = accrueInterest(bond, date(2026, 8, 31), date(2026, 12, 15));
    // 2026-08-31 to 2026-12-15 in 30E/360: (30*12 + 15) - (30*8 + 30) = 105 days
    expect(shown(result.earned)).toBe(shown(product(fraction(3n, 100n), fraction(105n, 360n))));
    expect(shown(result.accrued)).toBe(shown(product(fraction(3n, 100n), fraction(15n, 360n))));
  });
});

describe("accreteDiscount", () => {
  const bill = {
    kind: "bill",
    maturity: date(2026, 8, 1),
    dayCount: "act/365",
    face: { commodity: "SGD", perUnit: fraction(1000n, 1n) },
  } as const;
  const price = fraction(980n, 1n);

  it("accretes 20 * 89/181 from 2026-02-01 to 2026-05-01", () => {
    // 89 days elapsed out of 181 to maturity
    const result = accreteDiscount(bill, price, date(2026, 2, 1), date(2026, 5, 1));
    expect(shown(result)).toBe(shown(product(fraction(20n, 1n), fraction(89n, 181n))));
  });

  it("accretes the whole discount at maturity and not beyond", () => {
    expect(shown(accreteDiscount(bill, price, date(2026, 2, 1), date(2026, 9, 1)))).toBe("20/1");
  });

  it("is zero when to is not after start", () => {
    expect(shown(accreteDiscount(bill, price, date(2026, 2, 1), date(2026, 2, 1)))).toBe("0/1");
  });

  it("is zero when start is not before maturity", () => {
    expect(shown(accreteDiscount(bill, price, date(2026, 8, 1), date(2026, 9, 1)))).toBe("0/1");
  });

  describe("when the day count puts start and maturity on the same day", () => {
    const thirtyDay = { ...bill, maturity: date(2026, 5, 31), dayCount: "30/360" } as const;

    it("earns the whole discount once to is on or after maturity", () => {
      expect(shown(accreteDiscount(thirtyDay, price, date(2026, 5, 30), date(2026, 5, 31)))).toBe(
        "20/1",
      );
    });

    it("earns nothing on the start date", () => {
      expect(shown(accreteDiscount(thirtyDay, price, date(2026, 5, 30), date(2026, 5, 30)))).toBe(
        "0/1",
      );
    });
  });
});

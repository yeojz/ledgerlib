import type { CalendarDate } from "@ledgerlib/core";
import { addDays, dayOfWeek, firstOfMonthAfter } from "../calendar-date/calendar-arithmetic.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import type { Interval } from "./period-expression.js";

const monthsIn: Readonly<Record<"month" | "quarter" | "year", number>> = {
  month: 1,
  quarter: 3,
  year: 12,
};

/** The first day of the interval holding `date`: weeks start on Sunday, quarters in January, April, July and October. */
export function intervalStart(date: CalendarDate, interval: Interval): CalendarDate {
  switch (interval) {
    case "day":
      return date;
    case "week":
      return addDays(date, -dayOfWeek(date));
    case "month":
    case "quarter":
    case "year": {
      const months = monthsIn[interval];
      const month = Math.floor((date.month - 1) / months) * months + 1;
      return { year: date.year, month, day: 1 };
    }
  }
}

export function nextIntervalStart(start: CalendarDate, interval: Interval): CalendarDate {
  switch (interval) {
    case "day":
      return addDays(start, 1);
    case "week":
      return addDays(start, 7);
    case "month":
    case "quarter":
    case "year":
      return firstOfMonthAfter(start, monthsIn[interval]);
  }
}

export function isIntervalStart(date: CalendarDate, interval: Interval): boolean {
  return compareDates(intervalStart(date, interval), date) === 0;
}

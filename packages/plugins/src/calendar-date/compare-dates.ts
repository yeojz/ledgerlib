import type { CalendarDate } from "@ledgerlib/core";

/** Negative, zero or positive as `left` is before, on or after `right`. */
export function compareDates(left: CalendarDate, right: CalendarDate): number {
  return left.year - right.year || left.month - right.month || left.day - right.day;
}

import type { CalendarDate } from "@ledgerlib/core";

const millisecondsPerDay = 86_400_000;

function utcOf({ year, month, day }: CalendarDate): number {
  return Date.UTC(year, month - 1, day);
}

function dateOfUtc(milliseconds: number): CalendarDate {
  const date = new Date(milliseconds);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((utcOf(to) - utcOf(from)) / millisecondsPerDay);
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return dateOfUtc(utcOf(date) + days * millisecondsPerDay);
}

/** The first day of the month `months` after the month of `date`. */
export function firstOfMonthAfter(date: CalendarDate, months: number): CalendarDate {
  const index = date.year * 12 + (date.month - 1) + months;
  return { year: Math.floor(index / 12), month: (index % 12) + 1, day: 1 };
}

/** 0 for Sunday through 6 for Saturday. */
export function dayOfWeek(date: CalendarDate): number {
  return new Date(utcOf(date)).getUTCDay();
}

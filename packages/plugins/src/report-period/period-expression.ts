import { parseCalendarDate } from "@ledgerlib/core";
import type { CalendarDate } from "@ledgerlib/core";
import { addDays, firstOfMonthAfter } from "../calendar-date/calendar-arithmetic.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import { ReportArgsError } from "../report-args/report-args-error.js";

export type Interval = "day" | "week" | "month" | "quarter" | "year";

/** `end` is excluded; an absent bound leaves that side open. */
export type PeriodExpression = {
  readonly interval: Interval | undefined;
  readonly begin: CalendarDate | undefined;
  readonly end: CalendarDate | undefined;
};

type Span = { readonly begin: CalendarDate; readonly end: CalendarDate };

const intervalWords: ReadonlyMap<string, Interval> = new Map([
  ["daily", "day"],
  ["weekly", "week"],
  ["monthly", "month"],
  ["quarterly", "quarter"],
  ["yearly", "year"],
]);

const beginWords: ReadonlySet<string> = new Set(["from", "since"]);
const endWords: ReadonlySet<string> = new Set(["to", "until"]);

const yearPattern = /^\d{4}$/;
const monthPattern = /^(\d{4})[-/](\d{2})$/;

const dateForms = "YYYY-MM-DD, YYYY-MM or YYYY, for example 2024-02-01";

function yearOf(text: string): number | undefined {
  const date = parseCalendarDate(`${text}-01-01`);
  return date?.year;
}

/** The days a date written in full, as a year and month, or as a year names. */
function spanOf(text: string): Span | undefined {
  if (yearPattern.test(text)) {
    const year = yearOf(text);
    return year === undefined
      ? undefined
      : { begin: { year, month: 1, day: 1 }, end: { year: year + 1, month: 1, day: 1 } };
  }
  const month = monthPattern.exec(text);
  if (month !== null) {
    const begin = parseCalendarDate(`${month[1]}-${month[2]}-01`);
    return begin === undefined ? undefined : { begin, end: firstOfMonthAfter(begin, 1) };
  }
  const date = parseCalendarDate(text);
  return date === undefined ? undefined : { begin: date, end: addDays(date, 1) };
}

/** A period that cannot be read, naming the word where reading stopped. */
export class PeriodWordError extends ReportArgsError {
  readonly word: string;

  constructor(word: string, message: string) {
    super(message);
    this.word = word;
  }
}

/** A period whose end comes on or before its begin, naming the words that set the end. */
export class PeriodOrderError extends ReportArgsError {}

function unreadWord(word: string): ReportArgsError {
  return new PeriodWordError(
    word,
    `"${word}" in a period cannot be read. Write dates as ${dateForms}, with an interval such as monthly and the words from, to or in; relative dates such as last month are not read.`,
  );
}

function spanAfter(keyword: string, word: string | undefined): Span {
  if (word === undefined) {
    throw new PeriodWordError(
      keyword,
      `"${keyword}" needs a date after it, written as ${dateForms}.`,
    );
  }
  const span = spanOf(word);
  if (span === undefined) {
    throw unreadWord(word);
  }
  return span;
}

type Reading = {
  interval: Interval | undefined;
  begin: CalendarDate | undefined;
  end: CalendarDate | undefined;
  spanWritten: boolean;
};

function readWord(reading: Reading, words: readonly string[], position: number): number {
  const word = words[position] ?? "";
  const lower = word.toLowerCase();
  const interval = intervalWords.get(lower);
  if (interval !== undefined && reading.interval === undefined && position === 0) {
    reading.interval = interval;
    return position + 1;
  }
  if (beginWords.has(lower) && reading.begin === undefined && !reading.spanWritten) {
    reading.begin = spanAfter(lower, words[position + 1]).begin;
    return position + 2;
  }
  if (endWords.has(lower) && reading.end === undefined && !reading.spanWritten) {
    reading.end = spanAfter(lower, words[position + 1]).begin;
    return position + 2;
  }
  const alone = lower === "in" ? spanAfter(lower, words[position + 1]) : spanOf(word);
  if (alone === undefined || reading.begin !== undefined || reading.end !== undefined) {
    throw unreadWord(word);
  }
  reading.begin = alone.begin;
  reading.end = alone.end;
  reading.spanWritten = true;
  return position + (lower === "in" ? 2 : 1);
}

/**
 * Reads the absolute part of ledger's period expressions: an optional interval, then `from` or `since` a date,
 * `to` or `until` a date, both, or one date alone or after `in`. Words are read in any case.
 */
export function parsePeriodExpression(text: string): PeriodExpression {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) {
    throw new ReportArgsError(
      `A period is empty. Give one such as 2024-02, monthly or from 2024-01-01 to 2024-07-01.`,
    );
  }
  const reading: Reading = {
    interval: undefined,
    begin: undefined,
    end: undefined,
    spanWritten: false,
  };
  for (let position = 0; position < words.length;) {
    position = readWord(reading, words, position);
  }
  const { interval, begin, end } = reading;
  if (begin !== undefined && end !== undefined && compareDates(end, begin) <= 0) {
    throw new PeriodOrderError(
      `The period "${text.trim()}" ends before it begins. Give an end date after the begin date.`,
    );
  }
  return { interval, begin, end };
}

/** The first day a begin or end date names, as ledger's `--begin` and `--end` read it. */
export function parseBoundary(text: string, field: "begin" | "end"): CalendarDate {
  const span = spanOf(text.trim());
  if (span === undefined) {
    throw new ReportArgsError(
      `The ${field} date "${text}" cannot be read. Write it as ${dateForms}.`,
    );
  }
  return span.begin;
}

export function parseInterval(text: string): Interval {
  const interval = intervalWords.get(text.trim().toLowerCase());
  if (interval === undefined) {
    throw new ReportArgsError(
      `"${text}" is not an interval ledgerlib reads. Use one of daily, weekly, monthly, quarterly or yearly.`,
    );
  }
  return interval;
}

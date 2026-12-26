import { parseCalendarDate } from "@ledgerlib/core";
import type { CalendarDate } from "@ledgerlib/core";
import { addDays } from "../calendar-date/calendar-arithmetic.js";

/*
 * What ledger 3.4.1 makes of a periodic transaction's period, as running its `bal` and `budget`
 * commands shows it, for the periods ledgerlib's own reader does not read. Its period
 * expressions are those of the manual's §8.4, which these words follow.
 */

/** Why ledgerlib stops at a word of a period, as its message states what ledger does there. */
export type StopReason =
  | "refuses"
  | "budget"
  | "range"
  | "late"
  | "early"
  | "long"
  | "far"
  | "leap"
  | "undescribed";

/** The word of a period ledgerlib stops at, and why. */
export type Stop = { readonly word: string; readonly reason: StopReason };

type Unit = "day" | "week" | "month" | "quarter" | "year";

/** An interval or a date shift: a count of a unit, as `every 2 weeks` or `3 days ago` write it. */
type Span = { readonly text: string; readonly unit: Unit; readonly count: number };

/** A period read whole as forms ledger reads, with what the budget checks need of it. */
export type Forms = {
  readonly intervals: readonly Span[];
  /** How many dates the period names, alone or after a bound. */
  readonly dates: number;
  readonly shifts: readonly Span[];
  /**
   * The begin ledger budgets from, when ledgerlib can date it. It is `sure` when a bound sets it,
   * or a date alone with no end beside it; ledger budgets `in 1400 to 1401` as it does not
   * `from 1400 to 1401`.
   */
  readonly begin: Begin | undefined;
  /** Every date the period begins at or spans, for the checks when ledgerlib cannot date its begin. */
  readonly dated: readonly Dated[];
};

type Dated = { readonly text: string; readonly date: CalendarDate };
type Begin = Dated & { readonly sure: boolean };

const units: readonly Unit[] = ["day", "week", "month", "quarter", "year"];
const singularUnits: ReadonlySet<string> = new Set(units);
const pluralUnits: ReadonlyMap<string, Unit> = new Map(units.map((unit) => [`${unit}s`, unit]));

const intervalWords: ReadonlyMap<string, Omit<Span, "text">> = new Map([
  ["daily", { unit: "day", count: 1 }],
  ["weekly", { unit: "week", count: 1 }],
  ["biweekly", { unit: "week", count: 2 }],
  ["monthly", { unit: "month", count: 1 }],
  ["bimonthly", { unit: "month", count: 2 }],
  ["quarterly", { unit: "quarter", count: 1 }],
  ["yearly", { unit: "year", count: 1 }],
]);

const monthNames = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const weekdayNames = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const shortened = (names: readonly string[]): ReadonlySet<string> =>
  new Set(names.flatMap((name) => [name, name.slice(0, 3)]));
const months = shortened(monthNames);
const monthIndex = (word: string): number =>
  monthNames.findIndex((name) => name.slice(0, 3) === word.slice(0, 3)) + 1;
const weekdays = shortened(weekdayNames);

const days: ReadonlySet<string> = new Set(["today", "tomorrow", "yesterday", "yday"]);
const shiftWords: ReadonlySet<string> = new Set(["this", "next", "last"]);
const directions: ReadonlySet<string> = new Set(["ago", "hence"]);

type Bound = "begin" | "end" | "span";
const bounds: ReadonlyMap<string, Bound> = new Map([
  ["from", "begin"],
  ["since", "begin"],
  ["to", "end"],
  ["until", "end"],
  ["in", "span"],
]);

/** Every word ledger reads in a period; any other word it refuses, except where it skips one. */
const vocabulary: ReadonlySet<string> = new Set([
  ...intervalWords.keys(),
  "every",
  ...singularUnits,
  ...pluralUnits.keys(),
  ...months,
  ...weekdays,
  ...days,
  ...shiftWords,
  ...directions,
  ...bounds.keys(),
  // ledger reads a lone `-` between dates, which the manual does not describe.
  "-",
]);

/** The most of each unit ledgerlib reads in an interval or a date shift: 100 years of it. */
const mostOf: Readonly<Record<Unit, number>> = {
  day: 36_500,
  week: 5200,
  month: 1200,
  quarter: 400,
  year: 100,
};

const daysIn: Readonly<Partial<Record<Unit, number>>> = { day: 1, week: 7 };
const monthsIn: Readonly<Partial<Record<Unit, number>>> = { month: 1, quarter: 3, year: 12 };

/** The largest number ledger reads; it refuses a larger one in any place. */
const largestNumber = 65_535;

/** The years ledger's budget report works within. */
const firstYear = 1400;
const lastYear = 9999;

const digits = /^\d+$/u;

/** A date as ledger reads one: a year of four digits, a month and maybe a day, or a month and a day. */
const dateShape = /^(\d+)[-/.](\d+)(?:[-/.](\d+))?$/u;

type DateWord =
  | { readonly kind: "dated"; readonly date: CalendarDate }
  | { readonly kind: "yearless" }
  | { readonly kind: "leap" };

const padded = (part: string): string => part.padStart(2, "0");

/** What ledger reads a date such as `2024/1/1` or `10/1` as, or undefined when it refuses it. */
function dateWordOf(word: string): DateWord | undefined {
  const match = dateShape.exec(word);
  if (match === null) {
    return undefined;
  }
  const [, first = "", second = "", third] = match;
  if (first.length === 4) {
    const date = parseCalendarDate(`${first}-${padded(second)}-${padded(third ?? "1")}`);
    return date === undefined ? undefined : { kind: "dated", date };
  }
  if (first.length > 2 || third !== undefined) {
    return undefined;
  }
  if (parseCalendarDate(`2000-${padded(first)}-${padded(second)}`) === undefined) {
    return undefined;
  }
  // ledger reads a date without its year in the current year, which has 29 February only in a leap year.
  return Number(first) === 2 && Number(second) === 29 ? { kind: "leap" } : { kind: "yearless" };
}

/**
 * The first word ledger refuses wherever it stands: a character outside letters, digits, `-`, `/`
 * and `.`, a no-break space among them; a number above 65535; or a date that names no day.
 */
export function lexStopOf(words: readonly string[]): Stop | undefined {
  for (const word of words) {
    if (/[^A-Za-z0-9./-]/u.test(word)) {
      return { word, reason: "refuses" };
    }
    if (digits.test(word)) {
      if (Number(word) > largestNumber) {
        return { word, reason: "refuses" };
      }
    } else if (/^\d/u.test(word)) {
      const date = dateWordOf(word);
      if (date === undefined) {
        return { word, reason: "refuses" };
      }
      if (date.kind === "leap") {
        return { word, reason: "leap" };
      }
    }
  }
  return undefined;
}

type Spec = {
  readonly next: number;
  readonly date?: CalendarDate;
  readonly shift?: Span;
  /** The words of the date, when it is more than one, as in `jan 1400`. */
  readonly text?: string;
};

/**
 * The stop at a word no form takes. ledger refuses `ago` or `hence` out of place, and reads any
 * other word after a number, a month name or this, next or last; elsewhere it refuses a word it
 * does not know, and a bound, `every` or a unit out of place. A word, number or date it knows in any other place the manual does not
 * describe.
 */
function stopAt(words: readonly string[], lower: readonly string[], at: number): Stop {
  const word = words[at] ?? "";
  const lowered = lower[at] ?? "";
  const before = lower[at - 1] ?? "";
  // A shift word never stands before a stop: `specAt` reads it with the word after it.
  const skipped =
    digits.test(before) || (months.has(before) && !shiftWords.has(lower[at - 2] ?? ""));
  const misplaced =
    (!vocabulary.has(lowered) && !/^\d/u.test(lowered)) ||
    bounds.has(lowered) ||
    lowered === "every" ||
    singularUnits.has(lowered) ||
    pluralUnits.has(lowered);
  if (directions.has(lowered) || (!skipped && misplaced)) {
    return { word, reason: "refuses" };
  }
  return { word, reason: "undescribed" };
}

function unitOf(word: string): Unit | undefined {
  return singularUnits.has(word) ? (word as Unit) : pluralUnits.get(word);
}

/** The date a period's words name from `at`, as the manual's SPEC lists them, or where ledgerlib stops. */
function specAt(
  words: readonly string[],
  lower: readonly string[],
  at: number,
  bounded: boolean,
): Spec | Stop {
  const word = lower[at] ?? "";
  if (digits.test(word)) {
    const unit = unitOf(lower[at + 1] ?? "");
    if (unit !== undefined) {
      if (directions.has(lower[at + 2] ?? "")) {
        const text = words.slice(at, at + 3).join(" ");
        return { next: at + 3, shift: { text, unit, count: Number(word) } };
      }
      return at + 2 < words.length
        ? stopAt(words, lower, at + 2)
        : { word: words[at + 1] ?? "", reason: "refuses" };
    }
    const value = Number(word);
    if (value === 0) {
      return { word: words[at] ?? "", reason: "refuses" };
    }
    return value >= firstYear && value <= lastYear
      ? { next: at + 1, date: { year: value, month: 1, day: 1 } }
      : { next: at + 1 };
  }
  const date = /^\d/u.test(word) ? dateWordOf(word) : undefined;
  if (date !== undefined) {
    return date.kind === "dated" ? { next: at + 1, date: date.date } : { next: at + 1 };
  }
  const year = lower[at + 1] ?? "";
  if (months.has(word) && digits.test(year)) {
    // ledger reads a month name and a year as the first of that month, as in `from jan 1400`.
    const value = Number(year);
    const month = monthIndex(word);
    const text = words.slice(at, at + 2).join(" ");
    return value >= firstYear && value <= lastYear
      ? { next: at + 2, text, date: { year: value, month, day: 1 } }
      : { next: at + 2, text };
  }
  if (months.has(word) || weekdays.has(word) || days.has(word)) {
    return { next: at + 1 };
  }
  if (shiftWords.has(word)) {
    const after = lower[at + 1];
    if (after !== undefined && (singularUnits.has(after) || months.has(after))) {
      return { next: at + 2 };
    }
    // ledger refuses this, next or last and a weekday after a bound, and reads it alone.
    if (after !== undefined && weekdays.has(after)) {
      return { word: words[at + 1] ?? "", reason: bounded ? "refuses" : "undescribed" };
    }
    return { word: words[at + 1] ?? words[at] ?? "", reason: "undescribed" };
  }
  return stopAt(words, lower, at);
}

/** The interval `every` starts at `at`: a singular unit, or a count and a plural unit. */
function everyAt(
  words: readonly string[],
  lower: readonly string[],
  at: number,
): { readonly next: number; readonly interval: Span } | Stop {
  const after = lower[at + 1] ?? "";
  if (singularUnits.has(after)) {
    const text = words.slice(at, at + 2).join(" ");
    return { next: at + 2, interval: { text, unit: after as Unit, count: 1 } };
  }
  const unit = pluralUnits.get(lower[at + 2] ?? "");
  if (digits.test(after) && unit !== undefined) {
    const text = words.slice(at, at + 3).join(" ");
    return { next: at + 3, interval: { text, unit, count: Number(after) } };
  }
  return { word: words[at] ?? "", reason: "refuses" };
}

const isStop = (read: object): read is Stop => "reason" in read;

/**
 * Reads a period whole as the forms of the manual's §8.4 that ledger reads and budgets: intervals,
 * a begin, an end, and a date alone or after `in`, in any order. Where a word fits no form, it
 * gives the stop there.
 */
export function readForms(words: readonly string[]): Forms | Stop {
  const lower = words.map((word) => word.toLowerCase());
  const intervals: Span[] = [];
  const shifts: Span[] = [];
  const seen = new Set<Bound>();
  let begin: Dated | undefined;
  let spanBegin: Dated | undefined;
  const dated: Dated[] = [];
  let dates = 0;
  // ledger refuses a begin or an end after this, next or last and a week or a quarter alone, as
  // in `last week to 2025`, and reads one after `last month`.
  let shiftedAlone = false;
  let sawIn = false;
  let at = 0;
  while (at < words.length) {
    const word = lower[at] ?? "";
    const named = intervalWords.get(word);
    if (named !== undefined) {
      intervals.push({ text: words[at] ?? "", ...named });
      at += 1;
      continue;
    }
    if (word === "every") {
      const read = everyAt(words, lower, at);
      if (isStop(read)) {
        return read;
      }
      intervals.push(read.interval);
      at = read.next;
      continue;
    }
    const bound = bounds.get(word);
    if (bound !== undefined && (seen.has(bound) || shiftedAlone)) {
      // ledger refuses a second `in`, and reads `in` after a date alone in ways the manual does not describe.
      const alone = bound === "span" && !sawIn;
      return { word: words[at] ?? "", reason: alone ? "undescribed" : "refuses" };
    }
    if (bound === undefined && seen.has("span")) {
      return stopAt(words, lower, at);
    }
    sawIn ||= bound === "span";
    const from = bound === undefined ? at : at + 1;
    if (from >= words.length) {
      return { word: words[at] ?? "", reason: "refuses" };
    }
    const spec = specAt(words, lower, from, bound !== undefined);
    if (isStop(spec)) {
      return spec;
    }
    seen.add(bound ?? "span");
    dates += 1;
    shiftedAlone ||=
      bound === undefined &&
      shiftWords.has(word) &&
      ["week", "quarter"].includes(lower[at + 1] ?? "");
    if (spec.shift !== undefined) {
      shifts.push(spec.shift);
    }
    const dating =
      spec.date === undefined
        ? undefined
        : { text: spec.text ?? words[from] ?? "", date: spec.date };
    if (dating !== undefined && bound !== "end") {
      dated.push(dating);
    }
    if (bound === "begin") {
      begin = dating;
    } else if (bound !== "end") {
      spanBegin = dating;
    }
    // A begin ledgerlib cannot date, such as `from 1 month ago`, still sets the begin ledger budgets from.
    at = spec.next;
  }
  const sure = seen.has("begin") || !seen.has("end");
  const chosen = seen.has("begin") ? begin : spanBegin;
  return {
    intervals,
    dates,
    shifts,
    dated,
    begin: chosen === undefined ? undefined : { ...chosen, sure },
  };
}

/** The date `count` intervals after `date`, its day of the month kept for a unit of months or longer. */
function intervalsAfter(date: CalendarDate, interval: Span, count: number): CalendarDate {
  const unitDays = daysIn[interval.unit];
  if (unitDays !== undefined) {
    return addDays(date, count * interval.count * unitDays);
  }
  const index = date.month - 1 + count * interval.count * (monthsIn[interval.unit] ?? 0);
  return { year: date.year + Math.floor(index / 12), month: (index % 12) + 1, day: date.day };
}

/** Whether `date` falls before 1400-01-01, the first day of ledger's years. */
const beforeFirstYear = (date: CalendarDate): boolean => date.year < firstYear;

/** Whether `date` falls after 10000-01-01, the first day past ledger's years. */
const pastLastYear = (date: CalendarDate): boolean =>
  date.year > lastYear + 1 || (date.year === lastYear + 1 && (date.month > 1 || date.day > 1));

/**
 * What ledger's budget makes of a period read whole as forms: it fails or never finishes on
 * `every 0` and a unit, on an interval of years whose second interval from the begin ends after
 * 9999, and on an interval of weeks that begins less than one interval after 1400-01-01;
 * ledgerlib refuses an interval or a date shift of more than 100 years, a begin from which two
 * intervals of another unit pass 9999, and an interval of weeks that begins less than two
 * intervals after 1400-01-01, on many of which ledger fails.
 */
export function budgetStopOf(forms: Forms): Stop | undefined {
  for (const interval of forms.intervals) {
    if (interval.count === 0) {
      return { word: interval.text, reason: "budget" };
    }
    if (interval.count > mostOf[interval.unit]) {
      return { word: interval.text, reason: "long" };
    }
  }
  const shift = forms.shifts.find((each) => each.count > mostOf[each.unit]);
  if (shift !== undefined) {
    return { word: shift.text, reason: "far" };
  }
  // ledger budgets with the last interval a period names.
  const interval = forms.intervals.at(-1);
  if (interval === undefined) {
    return undefined;
  }
  if (forms.begin !== undefined) {
    return nearBoundStopOf(interval, forms.begin);
  }
  // A begin ledgerlib cannot date, such as `monday`, beside a year near either end is refused
  // as if it began on that year's first or last day.
  for (const { text, date } of forms.dated) {
    const guess = guessOf(date);
    const stop =
      guess === undefined
        ? undefined
        : nearBoundStopOf(interval, { text, date: guess, sure: false });
    if (stop !== undefined) {
      return stop;
    }
  }
  return undefined;
}

/** The day a begin near either end of ledger's years is checked as when ledgerlib cannot date it. */
function guessOf(date: CalendarDate): CalendarDate | undefined {
  if (date.year <= firstYear + 1) {
    return { year: date.year, month: 1, day: 1 };
  }
  return date.year >= lastYear - 2 ? { year: date.year, month: 12, day: 31 } : undefined;
}

/**
 * The stop for an interval begun near either end of ledger's years. With a begin ledgerlib is
 * sure of, it says ledger's budget fails where every probe found it does: a one-year interval
 * whose second interval ends after 9999, and an interval of weeks less than one interval after
 * 1400-01-01. Elsewhere it refuses on many of which ledger fails.
 */
function nearBoundStopOf(interval: Span, begin: Begin): Stop | undefined {
  const { text, sure } = begin;
  if (pastLastYear(intervalsAfter(begin.date, interval, 2))) {
    const yearLong = interval.unit === "year" && interval.count === 1;
    return { word: text, reason: sure && yearLong ? "budget" : "late" };
  }
  // ledger's budget looks back from a week-long interval's begin, and fails before 1400.
  if (interval.unit === "week") {
    if (beforeFirstYear(intervalsAfter(begin.date, interval, -1))) {
      return { word: text, reason: sure ? "budget" : "early" };
    }
    if (beforeFirstYear(intervalsAfter(begin.date, interval, -2))) {
      return { word: text, reason: "early" };
    }
  }
  return undefined;
}

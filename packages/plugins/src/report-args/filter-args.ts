import type { CalendarDate } from "@ledgerlib/core";
import { compareDates } from "../calendar-date/compare-dates.js";
import { formatDate } from "../calendar-date/format-date.js";
import { intervalStart, isIntervalStart } from "../report-period/interval.js";
import { parseBoundary, parsePeriodExpression } from "../report-period/period-expression.js";
import type { Interval } from "../report-period/period-expression.js";
import { ReportArgsError } from "./report-args-error.js";

/** The dates a report reads: `begin` included, `end` excluded, an absent bound open. */
export type DateSpan = {
  readonly begin: CalendarDate | undefined;
  readonly end: CalendarDate | undefined;
};

export type ReportFilters = {
  readonly span: DateSpan;
  readonly interval: Interval | undefined;
  readonly depth: number | undefined;
  /** As written; each report reads the keys it sorts by. */
  readonly sort: string | undefined;
};

const intervalFlags: ReadonlyMap<string, Interval> = new Map([
  ["-D", "day"],
  ["--daily", "day"],
  ["-W", "week"],
  ["--weekly", "week"],
  ["-M", "month"],
  ["--monthly", "month"],
  ["--quarterly", "quarter"],
  ["-Y", "year"],
  ["--yearly", "year"],
]);

type ValueFlag = "begin" | "end" | "period" | "depth" | "sort";

const valueFlags: ReadonlyMap<string, ValueFlag> = new Map([
  ["-b", "begin"],
  ["--begin", "begin"],
  ["-e", "end"],
  ["--end", "end"],
  ["-p", "period"],
  ["--period", "period"],
  ["--depth", "depth"],
  ["-S", "sort"],
  ["--sort", "sort"],
]);

const valueNeeds: Readonly<Record<ValueFlag, string>> = {
  begin: "a date after it, such as 2024-01-01",
  end: "a date after it, such as 2024-02-01",
  period: "a period after it, such as 2024-02 or monthly",
  depth: "a whole number of 1 or more after it, such as 2",
  sort: "sort keys after it, such as date or -amount",
};

const intervalNames: Readonly<Record<Interval, string>> = {
  day: "day",
  week: "week, a Sunday",
  month: "month",
  quarter: "quarter",
  year: "year",
};

type Scanned = {
  values: Map<ValueFlag, string>;
  intervals: Interval[];
  filterArgs: string[];
  rest: string[];
};

function takeValue(scanned: Scanned, flag: string, kind: ValueFlag, value: string | undefined) {
  if (value === undefined || value.trim() === "" || (value.startsWith("-") && kind !== "sort")) {
    throw new ReportArgsError(`"${flag}" needs ${valueNeeds[kind]}.`);
  }
  if (scanned.values.has(kind)) {
    throw new ReportArgsError(`"${flag}" can be given only once. Keep one.`);
  }
  scanned.values.set(kind, value);
  scanned.filterArgs.push(flag, value);
}

function scan(args: readonly string[]): Scanned {
  const scanned: Scanned = { values: new Map(), intervals: [], filterArgs: [], rest: [] };
  const stop = args.indexOf("--");
  const end = stop === -1 ? args.length : stop;
  for (let position = 0; position < end; position += 1) {
    const arg = args[position] ?? "";
    const interval = intervalFlags.get(arg);
    const kind = valueFlags.get(arg);
    if (interval !== undefined) {
      scanned.intervals.push(interval);
      scanned.filterArgs.push(arg);
    } else if (kind !== undefined) {
      position += 1;
      takeValue(scanned, arg, kind, position < end ? args[position] : undefined);
    } else {
      scanned.rest.push(arg);
    }
  }
  for (let position = end; position < args.length; position += 1) {
    scanned.rest.push(args[position] ?? "");
  }
  return scanned;
}

function readDepth(text: string | undefined): number | undefined {
  if (text === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(text) || Number(text) < 1) {
    throw new ReportArgsError(`"--depth" needs ${valueNeeds.depth}, but got "${text}".`);
  }
  return Number(text);
}

function onlyInterval(intervals: readonly (Interval | undefined)[]): Interval | undefined {
  const given = intervals.filter((interval) => interval !== undefined);
  if (given.length > 1) {
    throw new ReportArgsError(
      "An interval can be given only once, in the period or as one of -D, -W, -M, --quarterly or -Y. Keep one.",
    );
  }
  return given[0];
}

function checkAligned(date: CalendarDate | undefined, interval: Interval, side: string): void {
  if (date === undefined || isIntervalStart(date, interval)) {
    return;
  }
  throw new ReportArgsError(
    `The report ${side} on ${formatDate(date)}, which does not begin a ${interval}. With an interval, begin and end on the first day of a ${intervalNames[interval]}, such as ${formatDate(intervalStart(date, interval))}.`,
  );
}

/**
 * Takes the date, period, interval, depth and sort flags out of report args, stopping at `--`, which it leaves in
 * `rest` with everything after it. `--begin` and `--end` replace the bounds of `--period`.
 */
export function splitFilterArgs(args: readonly string[]): {
  readonly filters: ReportFilters;
  /** The flags and their values as written, in order. */
  readonly filterArgs: readonly string[];
  readonly rest: readonly string[];
} {
  const scanned = scan(args);
  const { values } = scanned;
  const periodText = values.get("period");
  const period = periodText === undefined ? undefined : parsePeriodExpression(periodText);
  const beginText = values.get("begin");
  const endText = values.get("end");
  const span: DateSpan = {
    begin: beginText === undefined ? period?.begin : parseBoundary(beginText, "begin"),
    end: endText === undefined ? period?.end : parseBoundary(endText, "end"),
  };
  if (
    span.begin !== undefined &&
    span.end !== undefined &&
    compareDates(span.end, span.begin) <= 0
  ) {
    throw new ReportArgsError(
      `The report ends before it begins, on ${formatDate(span.end)}. Give an end date after ${formatDate(span.begin)}.`,
    );
  }
  const interval = onlyInterval([period?.interval, ...scanned.intervals]);
  if (interval !== undefined) {
    checkAligned(span.begin, interval, "starts");
    checkAligned(span.end, interval, "ends");
  }
  return {
    filters: { span, interval, depth: readDepth(values.get("depth")), sort: values.get("sort") },
    filterArgs: scanned.filterArgs,
    rest: scanned.rest,
  };
}

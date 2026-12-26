import { periodicTransactionsOf } from "@ledgerlib/core";
import type { Amount, CalendarDate, JournalTables } from "@ledgerlib/core";
import type { BalancedAmounts } from "../balancing/balancing.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import { intervalStart, nextIntervalStart } from "../report-period/interval.js";
import { parsePeriodExpression } from "../report-period/period-expression.js";
import type { Interval } from "../report-period/period-expression.js";
import { ReportArgsError } from "../report-args/report-args-error.js";

/** Days from `begin` up to the day before `end`. */
export type DateRange = { readonly begin: CalendarDate; readonly end: CalendarDate };

/** One posting of a periodic transaction: its account and what it budgets each time the period comes round. */
export type BudgetPosting = { readonly account: string; readonly amounts: readonly Amount[] };

/** A periodic transaction as a budget reads it: its interval, its own bounds, and its postings. */
export type BudgetEntry = {
  readonly interval: Interval;
  readonly begin: CalendarDate | undefined;
  readonly end: CalendarDate | undefined;
  readonly postings: readonly BudgetPosting[];
};

/**
 * The periodic transactions of the journal that a budget reads, in file order. One whose period ledgerlib does not
 * read, or that has no interval, budgets nothing: the budget plugin's rules report it, and it reaches a report only
 * when a config lowers them.
 */
export function budgetEntriesOf(
  tables: JournalTables,
  balanced: BalancedAmounts,
): readonly BudgetEntry[] {
  const entries: BudgetEntry[] = [];
  for (const periodic of periodicTransactionsOf(tables)) {
    let period;
    try {
      period = parsePeriodExpression(periodic.period);
    } catch (error) {
      if (error instanceof ReportArgsError) {
        continue;
      }
      throw error;
    }
    const { interval, begin, end } = period;
    if (interval === undefined) {
      continue;
    }
    const postings = periodic.postings.map((posting) => ({
      account: posting.account,
      amounts: balanced.amountsOf(posting),
    }));
    entries.push({ interval, begin, end, postings });
  }
  return entries;
}

/** From the first day of the interval holding `first` to the end of the one holding `last`. */
export function alignedRange(
  interval: Interval,
  first: CalendarDate,
  last: CalendarDate,
): DateRange {
  return {
    begin: intervalStart(first, interval),
    end: nextIntervalStart(intervalStart(last, interval), interval),
  };
}

function later(left: CalendarDate, right: CalendarDate | undefined): CalendarDate {
  return right === undefined || compareDates(left, right) >= 0 ? left : right;
}

function earlier(left: CalendarDate, right: CalendarDate | undefined): CalendarDate {
  return right === undefined || compareDates(left, right) <= 0 ? left : right;
}

/**
 * The days within `range` the entry's budget falls on, in order: its begin, when it has one, then the first day of
 * each of its intervals after that, before its end. A yearly budget so falls whole on the first day of its year, and
 * one that begins mid-month falls on that day and then on each first of the month, as ledger dates them.
 */
export function instanceDates(entry: BudgetEntry, range: DateRange): readonly CalendarDate[] {
  const from = later(range.begin, entry.begin);
  const until = earlier(range.end, entry.end);
  const dates: CalendarDate[] = [];
  if (compareDates(from, until) >= 0) {
    return dates;
  }
  if (entry.begin !== undefined && compareDates(entry.begin, from) === 0) {
    dates.push(from);
  }
  let next = intervalStart(from, entry.interval);
  if (compareDates(next, from) < 0 || dates.length > 0) {
    next = nextIntervalStart(next, entry.interval);
  }
  for (; compareDates(next, until) < 0; next = nextIntervalStart(next, entry.interval)) {
    dates.push(next);
  }
  return dates;
}

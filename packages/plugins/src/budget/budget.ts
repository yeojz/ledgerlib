import { definePlugin, journalTablesKey, periodicTransactionsOf } from "@ledgerlib/core";
import type { PeriodicTransactionView, Plugin, Span, ValidateContext } from "@ledgerlib/core";
import { accountTreeKey } from "../accounts/accounts.js";
import { balancedAmountsKey } from "../balancing/balancing.js";
import { commodityStylesKey } from "../commodities/commodities.js";
import { measuredCommodities } from "../commodity-totals/commodity-totals.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import {
  PeriodOrderError,
  PeriodWordError,
  parsePeriodExpression,
} from "../report-period/period-expression.js";
import { budgetStopOf, lexStopOf, readForms } from "./ledger-period.js";
import type { Stop, StopReason } from "./ledger-period.js";
import { readBudgetArgs } from "./budget-args.js";
import { budgetRows } from "./budget-rows.js";
import { summariseBudget } from "./budget-summary.js";
import { renderBudget } from "./render.js";

export type { BudgetAccountReportRow, BudgetTotalReportRow } from "./budget-rows.js";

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

// Words ledger 3.4.1 reads in a period expression (manual §8.4) that ledgerlib does not: intervals
// of more than one unit, month and weekday names, and dates read against today's date.
const unsupportedWords: ReadonlySet<string> = new Set([
  "biweekly",
  "bimonthly",
  "this",
  "next",
  "last",
  "today",
  "tomorrow",
  "yesterday",
  "yday",
  "ago",
  "hence",
  ...[...monthNames, ...weekdayNames].flatMap((name) => [name, name.slice(0, 3)]),
]);

/** The units `every` takes: alone in the singular, as `every month`, and after a count in the plural, as `every 2 months`. */
const singularUnits: ReadonlySet<string> = new Set(["day", "week", "month", "quarter", "year"]);
const pluralUnits: ReadonlySet<string> = new Set([...singularUnits].map((unit) => `${unit}s`));

/** The years ledger's budget report works within. */
const firstYear = 1400;
const lastYear = 9999;

/** The largest number ledger reads alone as a day of the month rather than as a year. */
const lastDay = 31;

const intervalWords: ReadonlySet<string> = new Set([
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "yearly",
]);

/** A date with its year, its parts joined by `-`, `/` or `.`, each month and day of one or two digits. */
const datePattern = /^(\d{4})([-/.])(\d{1,2})(?:([-/.])(\d{1,2}))?$/u;

/** A date written without its year, such as `10/1`, which ledger reads in the current year. */
const yearlessDate = /^\d{1,2}[-/.]\d{1,2}$/u;

/** The blanks ledger separates a period's words by: C whitespace, never a no-break space. */
const wordSeparator = /[ \t\f\v\r]+/u;

const supportedForms =
  "an interval such as monthly, alone or followed by from, since, to, until or in and a date written as YYYY-MM-DD, YYYY-MM or YYYY";

/** Where a periodic transaction's period starts: after the `~` and the blanks the lexer reads after it. */
function periodStartOf(periodic: PeriodicTransactionView): number {
  const { text, start } = periodic;
  let offset = 1;
  while (text[offset] === " " || text[offset] === "\t") {
    offset += 1;
  }
  return start + offset;
}

/** The span of a periodic transaction's period, exactly as the lexer read it. */
function periodSpanOf(periodic: PeriodicTransactionView): Span {
  const start = periodStartOf(periodic);
  return { start, end: start + periodic.period.length };
}

/** The span of a periodic transaction's header: its `~` and its period. */
function headerSpanOf(periodic: PeriodicTransactionView): Span {
  const { start, period } = periodic;
  return { start, end: period === "" ? start + 1 : periodSpanOf(periodic).end };
}

/** The form of a period ledger reads and ledgerlib does not, and why when the form alone is not it. */
type UnsupportedForm = { readonly form: string; readonly why?: string };

const boundWords: ReadonlySet<string> = new Set(["from", "since", "to", "until"]);
const endBoundWords: ReadonlySet<string> = new Set(["to", "until"]);

/** The first form of a period, read whole as forms ledger reads, that ledgerlib's reader does not read. */
function unsupportedFormOf(words: readonly string[]): UnsupportedForm | undefined {
  for (const word of words) {
    const lower = word.toLowerCase();
    if (lower === "every" || unsupportedWords.has(lower) || yearlessDate.test(word)) {
      return { form: word };
    }
    const date = datePattern.exec(word);
    if (date !== null) {
      // ledgerlib reads a date with one `-` or `/` throughout and two-digit months and days; ledger reads the rest.
      const [, , separator, month = "", second, day] = date;
      const mixed = second !== undefined && second !== separator;
      if (separator === "." || mixed || month.length === 1 || day?.length === 1) {
        return { form: word };
      }
    }
  }
  const intervals = words.filter((word) => intervalWords.has(word.toLowerCase()));
  if (intervals.length > 1) {
    return { form: intervals[1] ?? "", why: " as a second interval" };
  }
  const lower = words.map((word) => word.toLowerCase());
  if (lower.includes("in") && lower.some((word) => boundWords.has(word))) {
    return { form: "in", why: " beside another bound" };
  }
  // ledger reads an interval after the dates; ledgerlib reads it only first.
  const late = words.findIndex(
    (word, position) => position > 0 && intervalWords.has(word.toLowerCase()),
  );
  const interval = words[late];
  if (interval !== undefined) {
    try {
      parsePeriodExpression(
        [interval, ...words.filter((_, position) => position !== late)].join(" "),
      );
      return { form: interval, why: " after its dates" };
    } catch (error) {
      if (!(error instanceof ReportArgsError)) {
        throw error;
      }
    }
  }
  return undefined;
}

/** The words that set a period's end, such as `until 2024-02-01`. */
function endWordsOf(words: readonly string[]): string {
  const at = words.findIndex((word) => ["to", "until"].includes(word.toLowerCase()));
  return at === -1 ? words.join(" ") : words.slice(at, at + 2).join(" ");
}

/** The year a word names, when it is a number alone or a date with its year. */
function yearOf(word: string): number | undefined {
  if (/^\d+$/u.test(word)) {
    return Number(word);
  }
  const date = /^(\d{4})[-/.]\d/u.exec(word);
  return date === null ? undefined : Number(date[1]);
}

/**
 * The year of a period ledger's budget cannot report or ledgerlib does not read: a number from 32
 * to 1399 or from 10000 to 65535, which ledger reads as a year its budget fails on when it is the
 * period's only date (`sole`); a number from 1 to 31, which ledger reads as a day of the month;
 * and a begin in 9999 with no end in 9999, on many of which ledger's budget fails. A number before
 * a unit, as in `every 2 weeks`, counts.
 */
function yearStopOf(words: readonly string[], sole: boolean): Stop | undefined {
  const lower = words.map((word) => word.toLowerCase());
  const counted = (position: number): boolean =>
    singularUnits.has(lower[position + 1] ?? "") || pluralUnits.has(lower[position + 1] ?? "");
  for (const [position, word] of words.entries()) {
    const year = counted(position) ? undefined : yearOf(word);
    if (year !== undefined && (year < firstYear || year > lastYear)) {
      return { word, reason: year > lastDay && sole ? "budget" : "range" };
    }
  }
  const ending = (position: number): boolean => endBoundWords.has(lower[position - 1] ?? "");
  const begin = words.find(
    (word, position) => !counted(position) && !ending(position) && yearOf(word) === lastYear,
  );
  const boundedThere = words.some(
    (word, position) => ending(position) && yearOf(word) === lastYear,
  );
  return begin !== undefined && !boundedThere ? { word: begin, reason: "range" } : undefined;
}

function reportUnsupported(
  context: ValidateContext,
  periodic: PeriodicTransactionView,
  form: string,
  why = "",
): void {
  context.diagnose(
    "unsupported-period",
    periodSpanOf(periodic),
    `The period "${periodic.period}" uses "${form}"${why}, which ledger reads and ledgerlib does not. Write ${supportedForms}.`,
  );
}

/** What ledger does with a period ledgerlib stops reading, as the message says it. */
const stopWording: Readonly<Record<StopReason, string>> = {
  refuses: "ledger refuses it",
  budget: "ledger reads it, but ledger's budget report fails on it",
  range:
    "ledgerlib does not read a year outside 1400 to 9999, or a begin in 9999 without an end there; ledger's budget report fails on many such periods",
  late: "ledgerlib does not read a period whose second interval ends after 9999; ledger's budget report fails on many such periods",
  early:
    "ledgerlib does not read a period of weeks that begins within two intervals of 1400; ledger's budget report fails on many such periods",
  long: "ledgerlib does not read an interval longer than 100 years; ledger's budget report fails on many such intervals",
  far: "ledgerlib does not read a date more than 100 years from today; ledger refuses one that falls outside 1400 to 9999",
  leap: "ledger reads a date without its year in the current year, so it refuses 29 February outside a leap year",
  undescribed: "ledger's manual describes no period written this way",
};

function reportUnread(
  context: ValidateContext,
  periodic: PeriodicTransactionView,
  stop: Stop,
): void {
  context.diagnose(
    "unread-period",
    periodSpanOf(periodic),
    `The period "${periodic.period}" cannot be read at "${stop.word}": ${stopWording[stop.reason]}. Write ${supportedForms}; nothing may follow the period on its line, a note included.`,
  );
}

function reportNoInterval(context: ValidateContext, periodic: PeriodicTransactionView): void {
  const { period } = periodic;
  context.diagnose(
    "no-interval",
    headerSpanOf(periodic),
    `The period "${period}" has no interval, so no budget can repeat it. Start it with daily, weekly, monthly, quarterly or yearly, such as ~ monthly ${period}.`,
  );
}

function checkPeriod(context: ValidateContext, periodic: PeriodicTransactionView): void {
  const { period } = periodic;
  if (period === "") {
    context.diagnose(
      "no-interval",
      headerSpanOf(periodic),
      "This periodic transaction has no period. Write one with an interval after the ~, such as ~ monthly.",
    );
    return;
  }
  const words = period.split(wordSeparator).filter((word) => word !== "");
  // Only a period ledger reads whole, with nothing left over, can be a form it reads.
  const lexed = lexStopOf(words);
  if (lexed !== undefined) {
    reportUnread(context, periodic, lexed);
    return;
  }
  const forms = readForms(words);
  if ("reason" in forms) {
    // A period the manual does not describe may still hold a year ledgerlib does not read.
    const year = forms.reason === "undescribed" ? yearStopOf(words, false) : undefined;
    reportUnread(context, periodic, year ?? forms);
    return;
  }
  const failing = yearStopOf(words, forms.dates === 1) ?? budgetStopOf(forms);
  if (failing !== undefined) {
    reportUnread(context, periodic, failing);
    return;
  }
  if (forms.intervals.length === 0) {
    reportNoInterval(context, periodic);
    return;
  }
  try {
    parsePeriodExpression(words.join(" "));
  } catch (error) {
    if (!(error instanceof ReportArgsError)) {
      throw error;
    }
    if (error instanceof PeriodOrderError) {
      reportUnsupported(context, periodic, endWordsOf(words), ", an end before its begin");
      return;
    }
    const unsupported = unsupportedFormOf(words);
    const stopped = error instanceof PeriodWordError ? error.word : period;
    reportUnsupported(context, periodic, unsupported?.form ?? stopped, unsupported?.why);
  }
}

function checkPostings(context: ValidateContext, periodic: PeriodicTransactionView): void {
  const [only, ...others] = periodic.postings;
  if (only !== undefined && others.length === 0 && only.amount === undefined) {
    context.diagnose(
      "empty-posting",
      only,
      "This periodic transaction's only posting leaves out its amount, so nothing fills it and it budgets nothing; ledger's budget report stops on it with \"Cannot negate an uninitialized amount\". Write the budgeted amount, or add the posting it balances against.",
    );
  }
  for (const posting of periodic.postings) {
    if (posting.cost !== undefined || posting.lot !== undefined) {
      context.diagnose(
        "annotated-posting",
        posting,
        "This posting of a periodic transaction has a cost or a lot annotation, which a budget does not read. Write the budgeted amount alone.",
      );
    }
  }
}

// Without the journal-references plugin no posting resolves, so each is read under its own account.
const noReferences = { pairs: [] };

/**
 * Checks each periodic transaction for what a budget needs: a period ledgerlib reads,
 * with an interval, and postings that carry only an amount. Its `budget` report sets them against
 * the journal's postings, reading resolved journal postings when journal-references is
 * loaded and leaving every posting under its own account when it is not.
 */
export const budgetPlugin: Plugin = definePlugin({
  name: "budget",
  requires: ["balancing", "accounts", "commodities"],
  rules: {
    "unread-period": {
      description:
        "A periodic transaction's period is one ledgerlib does not read: one ledger refuses, such as a word that names no period, a day that does not exist or a note after the period; one ledger reads but cannot budget, such as a year from 32 to 1399; one ledger's manual does not describe; or one ledgerlib refuses though ledger budgets some like it, such as a number from 1 to 31 alone, a begin in 9999 with no end there, or an interval longer than 100 years.",
      severity: "error",
    },
    "unsupported-period": {
      description:
        "A periodic transaction's period is made only of forms ledger reads and budgets, and uses one ledgerlib does not read yet, such as biweekly, every, a month or weekday name, a relative date, a date with unpadded, dotted or mixed separators or without its year, a second interval or one after the dates, in beside another bound, or an end before the begin.",
      severity: "error",
      floor: "warning",
    },
    "no-interval": {
      description:
        "A periodic transaction's period has no interval, such as monthly, so no budget can repeat it; ledger's budget report fails on most such periods, though it budgets one whose begin is still to come.",
      severity: "error",
    },
    "empty-posting": {
      description:
        "A periodic transaction's only posting leaves out its amount, so nothing fills it; ledger's budget report stops on it. Lowered, the posting budgets nothing and its account counts as budgeted.",
      severity: "error",
    },
    "annotated-posting": {
      description: "A posting of a periodic transaction has a cost or a lot annotation.",
      severity: "error",
    },
  },
  validate: (context) => {
    for (const periodic of periodicTransactionsOf(context.use(journalTablesKey))) {
      checkPeriod(context, periodic);
      checkPostings(context, periodic);
    }
  },
  reports: {
    budget: ({ use, useIfProvided, args, decimalsMax }) => {
      const query = readBudgetArgs(args);
      const tables = use(journalTablesKey);
      const summary = summariseBudget(
        tables,
        {
          tree: use(accountTreeKey),
          balanced: use(balancedAmountsKey),
          postings: useIfProvided(journalReferencesKey) ?? noReferences,
        },
        query,
      );
      const styles = withDefaultStyles(
        use(commodityStylesKey),
        measuredCommodities(tables, use(balancedAmountsKey), "amount"),
        tables.numberFormat.decimalMark,
      );
      return {
        text: renderBudget(
          summary,
          styles,
          tables.numberFormat.decimalMark,
          query.interval !== undefined,
        ),
        rows: budgetRows(summary, styles, decimalsMax),
      };
    },
  },
});

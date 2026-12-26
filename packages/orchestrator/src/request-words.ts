import { AccountPatternError, ReportArgsError, ReportTooLongError } from "@ledgerlib/plugins";
import {
  createAccountMatcher,
  createPayeeMatcher,
  isJournalName,
  joinPatternWords,
  splitFilterArgs,
  splitValuationArgs,
} from "@ledgerlib/plugins/internal";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { formatMoment } from "./format-moment.js";
import { requestIssue, type RequestIssue } from "./issues.js";
import type {
  Command,
  JournalInput,
  ReportFilterRequest,
  ReportInterval,
  ValuationRequest,
} from "./types.js";

function valuationWords(valuation: ValuationRequest): readonly string[] {
  const words: string[] = [];
  if (valuation.market === true) {
    words.push("-V");
  }
  if (valuation.exchange !== undefined) {
    words.push("-X", valuation.exchange);
  }
  if (valuation.basis === true) {
    words.push("-B");
  }
  if (valuation.now !== undefined) {
    words.push("--now", valuation.now);
  }
  return words;
}

const intervalFlags: ReadonlyMap<string, string> = new Map<ReportInterval, string>([
  ["daily", "--daily"],
  ["weekly", "--weekly"],
  ["monthly", "--monthly"],
  ["quarterly", "--quarterly"],
  ["yearly", "--yearly"],
]);

function intervalWords(command: Command, interval: string | undefined): Attempt<readonly string[]> {
  if (interval === undefined) {
    return succeeded([]);
  }
  const flag = intervalFlags.get(interval);
  return flag === undefined
    ? failed([
        invalidRequestIssue(
          command,
          `"${interval}" is not an interval. Use one of daily, weekly, monthly, quarterly or yearly.`,
        ),
      ])
    : succeeded([flag]);
}

/** The report reads dates, periods, depth and sort as command-line words; the report checks them again when it runs. */
export function resolveFilterWords(
  command: Command,
  filters: ReportFilterRequest,
): Attempt<readonly string[]> {
  const interval = intervalWords(command, filters.interval);
  if (!interval.ok) {
    return interval;
  }
  const words: string[] = [...interval.value];
  const valued: readonly [string, string | undefined][] = [
    ["--begin", filters.begin],
    ["--end", filters.end],
    ["--period", filters.period],
    ["--depth", filters.depth === undefined ? undefined : String(filters.depth)],
    ["--sort", filters.sort],
  ];
  for (const [flag, value] of valued) {
    if (value !== undefined) {
      words.push(flag, value);
    }
  }
  try {
    splitFilterArgs(words);
  } catch (error) {
    if (error instanceof ReportArgsError) {
      return failed([invalidRequestIssue(command, error.message)]);
    }
    throw error;
  }
  return succeeded(words);
}

/** The report reads account and payee patterns as ledger's words: any account, paid to any payee. */
export function patternWords({
  patterns = [],
  payees = [],
}: ReportFilterRequest): readonly string[] {
  return joinPatternWords({ accounts: patterns, payees });
}

export function invalidRequestIssue(command: Command, message: string): RequestIssue {
  return requestIssue({ code: "request/invalid", subject: command, message });
}

/** The report reads the valuation as command-line words, with the clock's moment added when it needs one and the request gave none. */
export function resolveValuationWords(
  command: Command,
  valuation: ValuationRequest,
  now: () => Date,
): Attempt<readonly string[]> {
  try {
    const { valuationArgs } = splitValuationArgs(valuationWords(valuation), () =>
      formatMoment(now()),
    );
    // The instruments report is always as of a date, which a valuation does not otherwise supply.
    const needsReportMoment = command === "instruments" && !valuationArgs.includes("--now");
    return succeeded(
      needsReportMoment ? [...valuationArgs, "--now", formatMoment(now())] : valuationArgs,
    );
  } catch (error) {
    if (error instanceof ReportArgsError) {
      return failed([invalidRequestIssue(command, error.message)]);
    }
    throw error;
  }
}

export function checkJournalNames(
  command: Command,
  journals: readonly JournalInput[],
): Attempt<undefined> {
  if (journals.length === 0) {
    return failed([invalidRequestIssue(command, "Give at least one journal to read.")]);
  }
  const seen = new Set<string>();
  for (const { name } of journals) {
    if (!isJournalName(name)) {
      return failed([
        invalidRequestIssue(
          command,
          `"${name}" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.`,
        ),
      ]);
    }
    if (seen.has(name)) {
      return failed([
        invalidRequestIssue(
          command,
          `The journal name "${name}" is used twice. Give each journal its own name.`,
        ),
      ]);
    }
    seen.add(name);
  }
  return succeeded(undefined);
}

/** A write changes the text at the focus journal's address, so an inline journal cannot be the focus. */
export function checkFocusAddress({
  command,
  journals,
}: {
  command: Command;
  journals: readonly JournalInput[];
}): Attempt<string> {
  const [focus] = journals;
  if (focus === undefined || "source" in focus) {
    return failed([
      invalidRequestIssue(
        command,
        "The first journal is the one this changes, so give it by address rather than as inline source.",
      ),
    ]);
  }
  return succeeded(focus.address);
}

export function checkPatterns(
  command: Command,
  { patterns = [], payees = [] }: ReportFilterRequest,
): Attempt<undefined> {
  try {
    createAccountMatcher(patterns);
    createPayeeMatcher(payees);
  } catch (error) {
    if (error instanceof AccountPatternError) {
      return failed([invalidRequestIssue(command, error.message)]);
    }
    throw error;
  }
  return succeeded(undefined);
}

/** A report's own refusal: of a request it cannot read, or of one that would be too large to build. */
export function reportRefusalIssue(command: Command, error: unknown): RequestIssue {
  if (error instanceof ReportTooLongError) {
    return requestIssue({
      code: "request/answer-too-long",
      subject: command,
      message: error.message,
    });
  }
  if (error instanceof ReportArgsError) {
    return invalidRequestIssue(command, error.message);
  }
  throw error;
}

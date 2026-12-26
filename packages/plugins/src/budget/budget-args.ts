import { createAccountMatcher } from "../account-pattern/account-pattern.js";
import { splitFilterArgs } from "../report-args/filter-args.js";
import { splitPayeePatterns } from "../report-args/payee-patterns.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { splitValuationRequest } from "../valuation/valuation.js";
import type { BudgetQuery, BudgetUnbudgeted } from "./budget-summary.js";

const switches = ["--flat", "--add-budget", "--unbudgeted"] as const;

type Switch = (typeof switches)[number];

const valuationFlags: ReadonlySet<string> = new Set([
  "-V",
  "--market",
  "-X",
  "--exchange",
  "-B",
  "--basis",
]);

/** Takes the budget's own switches out of the words before `--`, each read however many times it is given, as ledger reads them. */
function splitSwitches(args: readonly string[]): {
  readonly given: ReadonlySet<Switch>;
  readonly rest: readonly string[];
} {
  const stop = args.indexOf("--");
  const options = stop === -1 ? args : args.slice(0, stop);
  const after = stop === -1 ? [] : args.slice(stop);
  const given = new Set<Switch>(switches.filter((flag) => options.includes(flag)));
  const rest = options.filter((arg) => !(switches as readonly string[]).includes(arg));
  return { given, rest: [...rest, ...after] };
}

function unbudgetedOf(given: ReadonlySet<Switch>): BudgetUnbudgeted {
  if (given.has("--add-budget") && given.has("--unbudgeted")) {
    throw new ReportArgsError(
      'The budget report takes "--add-budget" or "--unbudgeted", not both: one adds the unbudgeted accounts to the budgeted ones, the other shows them alone. Keep one.',
    );
  }
  if (given.has("--add-budget")) {
    return "add";
  }
  return given.has("--unbudgeted") ? "only" : "hide";
}

/**
 * Reads the budget report's words: ledger's -p, -b, -e, an interval, --depth, --flat, --now, --add-budget and
 * --unbudgeted, then account patterns. It values nothing, sorts nothing and reads no payee pattern.
 */
export function readBudgetArgs(args: readonly string[]): BudgetQuery {
  const { filters, rest: unfiltered } = splitFilterArgs(args);
  if (filters.sort !== undefined) {
    throw new ReportArgsError(
      'The budget report does not sort its accounts, and ledger\'s budget report fails on "-S". Remove "-S" or "--sort".',
    );
  }
  const { given, rest } = splitSwitches(unfiltered);
  const flat = given.has("--flat");
  if (flat && filters.depth !== undefined) {
    throw new ReportArgsError(
      'The budget report takes "--flat" or "--depth", not both: ledger then prints nothing. Remove one of them.',
    );
  }
  const stop = rest.indexOf("--");
  const valuation = (stop === -1 ? rest : rest.slice(0, stop)).find((arg) =>
    valuationFlags.has(arg),
  );
  if (valuation !== undefined) {
    throw new ReportArgsError(
      `The budget report does not value amounts or report their cost, so it takes no "${valuation}". Remove it.`,
    );
  }
  const { now, rest: patterns } = splitValuationRequest(rest);
  const { accounts, payees } = splitPayeePatterns(patterns);
  if (payees.length > 0) {
    throw new ReportArgsError(
      "The budget report takes account patterns and no payee pattern, since a budget has no payee. Remove the patterns that start with @.",
    );
  }
  return {
    span: filters.span,
    interval: filters.interval,
    now: now?.date,
    accounts: createAccountMatcher(accounts),
    depth: filters.depth,
    flat,
    unbudgeted: unbudgetedOf(given),
  };
}

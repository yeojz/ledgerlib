import { readIncludeLines, type DecimalMark, type Host } from "@ledgerlib/core";
import { configRequestIssues, createConfiguredHost } from "./configured-host.js";
import { responseLineIssues } from "./response-line-issues.js";
import { diagnosticsOf } from "./diagnostics.js";
import { listJournalAddresses, listPlugins, listRules } from "./listings.js";
import { createOneAtATime } from "./one-at-a-time.js";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { checkRequestShape, journalsOfRequest } from "./check-request-shape.js";
import { checkPage } from "./page-request.js";
import { guardEveryMethod, hasErrorsIssue, readCommandOf } from "./guard.js";
import { responseJournalsOf, readJournals } from "./read-journals.js";
import { writeCommandOf } from "./write-commands.js";
import { isReportCommand, reportArguments } from "./report-arguments.js";
import {
  checkJournalNames,
  checkPatterns,
  patternWords,
  reportRefusalIssue,
  invalidRequestIssue,
  resolveFilterWords,
  resolveValuationWords,
} from "./request-words.js";
import type { ReportWords } from "./report-arguments.js";
import { runJournals, type RunContext } from "./run-journals.js";
import { createRunResultCache } from "./run-result-cache.js";
import { createIncludeLinesMemo } from "./include/include-lines-memo.js";
import { includeLimitsOf, type IncludeLimits } from "./include/include-rules.js";
import { stopped } from "./stopped.js";
import { createWriteMethods } from "./write/write-methods.js";
import type {
  Orchestrator,
  OrchestratorDependencies,
  BudgetRequest,
  Response,
  JournalSetRequest,
  PrintRequest,
  ReadOrchestrator,
  ReadOrchestratorDependencies,
  ReadCommand,
  ReportFilterRequest,
  ValuationRequest,
} from "./types.js";

type Question = {
  readonly command: ReadCommand;
  readonly request: JournalSetRequest;
  readonly valuation: ValuationRequest;
  readonly filters: ReportFilterRequest;
  /** The balance and budget reports list accounts flat. */
  readonly flat?: boolean | undefined;
  /** The budget report alone shows unbudgeted accounts, as plain data may give any value. */
  readonly unbudgeted?: unknown;
  /** Why the request is refused before any word is built, naming its fields, or undefined. */
  readonly refusal?: string | undefined;
  /** The print report alone prints transactions as written whatever the style. */
  readonly raw?: boolean | undefined;
};

const unbudgetedWords: ReadonlyMap<unknown, readonly string[]> = new Map([
  ["hide", []],
  ["add", ["--add-budget"]],
  ["only", ["--unbudgeted"]],
]);

/** The fields of a budget request beyond its own: the report sorts, values and selects payees never. */
type BudgetExtras = {
  readonly sort?: string;
  readonly payees?: readonly string[];
  readonly market?: boolean;
  readonly exchange?: string;
  readonly basis?: boolean;
};

/**
 * Refuses, by its name, a field the budget report does not read when it asks for something: a sort,
 * payees, a valuation, or flat beside depth. A field sent at its default, such as `market: false`,
 * `payees: []` or `sort: ""`, asks for nothing and is read as absent. The request's shape is
 * already checked, so each field has its type.
 */
function budgetRefusal(request: BudgetRequest & BudgetExtras): string | undefined {
  const { sort = "", payees = [], market = false, exchange = "", basis = false } = request;
  if (sort !== "") {
    return "The budget report does not sort its accounts, so it takes no sort. Remove the sort.";
  }
  if (payees.length > 0) {
    return "The budget report takes no payees, since a budget has no payee. Remove the payees.";
  }
  const valuation = [
    ["market", market],
    ["exchange", exchange !== ""],
    ["basis", basis],
  ].find(([, asked]) => asked === true)?.[0];
  if (valuation !== undefined) {
    return `The budget report does not value amounts or report their cost, so it takes no ${valuation}. Remove the ${valuation}.`;
  }
  if (request.flat === true && request.depth !== undefined) {
    return "The budget report takes flat or depth, not both: ledger then prints nothing. Remove one of them.";
  }
  return undefined;
}

/** The filters a budget report reads: every one but a sort and payees, which `budgetRefusal` has seen are empty. */
function budgetFilters({ sort: _sort, payees: _payees, ...filters }: BudgetRequest & BudgetExtras) {
  return filters;
}

function providesReport(host: Host, reportName: string): boolean {
  return host.plugins.some((plugin) => Object.hasOwn(plugin.reports, reportName));
}

function checkRequest(question: Question, now: () => Date): Attempt<ReportWords> {
  const {
    command,
    request,
    valuation,
    filters,
    flat,
    raw,
    unbudgeted = "hide",
    refusal,
  } = question;
  const shown = unbudgetedWords.get(unbudgeted);
  if (shown === undefined) {
    return failed([
      invalidRequestIssue(
        command,
        `The unbudgeted must be hide, add or only, not ${JSON.stringify(unbudgeted)}.`,
      ),
    ]);
  }
  if (refusal !== undefined) {
    return failed([invalidRequestIssue(command, refusal)]);
  }
  const valuationWords = resolveValuationWords(command, valuation, now);
  if (!valuationWords.ok) {
    return valuationWords;
  }
  const filterWords = resolveFilterWords(command, filters);
  if (!filterWords.ok) {
    return filterWords;
  }
  const names = checkJournalNames(command, request.journals);
  if (!names.ok) {
    return names;
  }
  const checkedPatterns = checkPatterns(command, filters);
  if (!checkedPatterns.ok) {
    return checkedPatterns;
  }
  return succeeded({
    valuation: valuationWords.value,
    filters: [
      ...filterWords.value,
      ...(flat === true ? ["--flat"] : []),
      ...(raw === true ? ["--raw"] : []),
      ...shown,
    ],
    patterns: patternWords(filters),
  });
}

/**
 * What a caller may send beside a print request's own fields, each checked for its type by the
 * request's shape. They reach the print report, which refuses them rather than dropping them.
 */
type UnreadPrintFields = ValuationRequest &
  Omit<ReportFilterRequest, keyof PrintRequest> & { readonly flat?: boolean };

// lots and instruments read account patterns and none of the other filters.
function patternsOnly({
  patterns,
}: {
  readonly patterns?: readonly string[];
}): ReportFilterRequest {
  return patterns === undefined ? {} : { patterns };
}

// Writing needs both a way to make uuids and a store that can write.
function canWrite(
  dependencies: ReadOrchestratorDependencies | OrchestratorDependencies,
): dependencies is OrchestratorDependencies {
  const { store } = dependencies;
  return "newUuid" in dependencies && "write" in store && typeof store.write === "function";
}

/** The write methods exist only when the dependencies carry `newUuid`, with a store that can write. */
/**
 * The decimal mark of journals that declare none, and what gave it: a request's own mark, which
 * the command-line tool sends for its --decimal-comma flag, or the config's.
 */
function defaultDecimalMarkOf(
  requested: DecimalMark | undefined,
  configured: DecimalMark | undefined,
): Pick<RunContext, "decimalMark" | "decimalMarkFrom"> {
  if (requested !== undefined) {
    return { decimalMark: requested, decimalMarkFrom: "flag" };
  }
  if (configured !== undefined) {
    return { decimalMark: configured, decimalMarkFrom: "config" };
  }
  return { decimalMark: "." };
}

export function createOrchestrator(dependencies: OrchestratorDependencies): Orchestrator;
export function createOrchestrator(dependencies: ReadOrchestratorDependencies): ReadOrchestrator;
export function createOrchestrator(
  dependencies: ReadOrchestratorDependencies | OrchestratorDependencies,
): ReadOrchestrator | Orchestrator {
  const { store, config: loaded, now } = dependencies;
  const limits: IncludeLimits = includeLimitsOf(dependencies.includeLimits);
  const hosted = createConfiguredHost(loaded);
  const cache = createRunResultCache();
  const includeLines = createIncludeLinesMemo(readIncludeLines);
  const oneAtATime = createOneAtATime();

  async function answer(question: Question): Promise<Response> {
    const { command, request } = question;
    // Every journal the request names is listed, without a version until it is read.
    const named = journalsOfRequest(request);
    const shape = checkRequestShape({ command, request });
    if (!shape.ok) {
      return stopped({ command, requestIssues: shape.failure, journals: named });
    }
    const page = checkPage(command, request);
    if (!page.ok) {
      return stopped({ command, requestIssues: page.failure, journals: named });
    }
    const words = checkRequest(question, now);
    if (!words.ok) {
      return stopped({ command, requestIssues: words.failure, journals: named });
    }
    if (!hosted.ok) {
      return stopped({ command, requestIssues: hosted.failure, journals: named });
    }
    const host = hosted.value;
    if (isReportCommand(command) && !providesReport(host, command)) {
      return stopped({
        command,
        requestIssues: configRequestIssues(
          loaded.source,
          [
            `No loaded plugin provides the "${command}" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.`,
          ],
          "config/missing-plugin",
        ),
        journals: named,
      });
    }
    const linesRun = includeLines.forRun();
    const read = await readJournals({
      store,
      inputs: request.journals,
      missingFocus: "refuse",
      limits,
      includeLines: linesRun,
    }).finally(linesRun.finish);
    if (!read.ok) {
      return stopped({
        command,
        requestIssues: read.failure,
        journals: responseJournalsOf({ inputs: request.journals, read: read.read }),
      });
    }
    const journals = responseJournalsOf({ inputs: request.journals, read: read.value });
    const run = await runJournals(
      {
        host,
        cache,
        configSource: loaded.source,
        oneAtATime,
        ...defaultDecimalMarkOf(request.decimalMark, loaded.decimalMark),
      },
      request.journals[0].name,
      read.value,
    );
    if (!run.ok) {
      return stopped({ command, requestIssues: run.failure, journals });
    }
    const lineIssues = responseLineIssues(run.value);
    const withErrors = hasErrorsIssue({ command, lineIssues, refused: "did not run" });
    if (!isReportCommand(command)) {
      return { ok: withErrors === undefined, command, diagnostics: lineIssues, journals };
    }
    if (withErrors !== undefined) {
      return {
        ok: false,
        command,
        diagnostics: diagnosticsOf(lineIssues, [withErrors]),
        journals,
      };
    }
    try {
      const { text, rows, rowCount } = run.value.result.report(
        command,
        reportArguments(command, words.value),
        page.value,
      );
      if (page.value === undefined) {
        return { ok: true, command, output: text, rows, diagnostics: lineIssues, journals };
      }
      // A report that gives no row count gave every row, whatever the page; that is not a page.
      if (rowCount === undefined) {
        return {
          ok: false,
          command,
          diagnostics: diagnosticsOf(lineIssues, [
            invalidRequestIssue(
              command,
              `The ${command} report the config loads gave every row and no row count, so it does not give its rows a page at a time. Ask without offset and limit, or load a plugin whose ${command} report pages.`,
            ),
          ]),
          journals,
        };
      }
      return {
        ok: true,
        command,
        output: text,
        rows,
        rowCount,
        diagnostics: lineIssues,
        journals,
      };
    } catch (error) {
      return {
        ok: false,
        command,
        diagnostics: diagnosticsOf(lineIssues, [reportRefusalIssue(command, error)]),
        journals,
      };
    }
  }

  const readOrchestrator: ReadOrchestrator = {
    validate: (request) => answer({ command: "validate", request, valuation: {}, filters: {} }),
    balance: (request) =>
      answer({
        command: "balance",
        request,
        valuation: request,
        filters: request,
        flat: request.flat,
      }),
    register: (request) =>
      answer({ command: "register", request, valuation: request, filters: request }),
    // A field the report does not read is refused by its name when it asks for something, and left out when it does not.
    budget: (request) =>
      answer({
        command: "budget",
        request,
        valuation: request.now === undefined ? {} : { now: request.now },
        filters: budgetFilters(request),
        flat: request.flat,
        unbudgeted: request.unbudgeted,
        refusal: budgetRefusal(request),
      }),
    lots: (request) =>
      answer({ command: "lots", request, valuation: {}, filters: patternsOnly(request) }),
    instruments: (request) =>
      answer({
        command: "instruments",
        request,
        valuation: request,
        filters: patternsOnly(request),
      }),
    transactions: (request) =>
      answer({
        command: "transactions",
        request,
        valuation: {},
        filters: {},
      }),
    print: (request) => {
      const sent: PrintRequest & UnreadPrintFields = request;
      return answer({
        command: "print",
        request,
        valuation: sent,
        filters: sent,
        flat: sent.flat,
        raw: sent.raw,
      });
    },
    rules: () => Promise.resolve(listRules(hosted, loaded)),
    plugins: () => Promise.resolve(listPlugins(hosted, loaded)),
    journalAddresses: () => listJournalAddresses(store),
  };
  const guardedReadOrchestrator = guardEveryMethod(readOrchestrator, readCommandOf, loaded.source);
  if (!canWrite(dependencies)) {
    return guardedReadOrchestrator;
  }
  return {
    ...guardedReadOrchestrator,
    ...guardEveryMethod(
      createWriteMethods({
        store: dependencies.store,
        hosted,
        run: {
          cache,
          configSource: loaded.source,
          oneAtATime,
          ...defaultDecimalMarkOf(undefined, loaded.decimalMark),
        },
        newUuid: dependencies.newUuid,
        limits,
        includeLines,
        writes: createOneAtATime(),
      }),
      writeCommandOf,
      loaded.source,
    ),
  };
}

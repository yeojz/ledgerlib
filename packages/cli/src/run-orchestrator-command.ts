import type {
  Response,
  JournalSetRequest,
  ReadOrchestrator,
  RegisterRequest,
  ReportFilterRequest,
  ValuationRequest,
} from "@ledgerlib/orchestrator";
import { requestIssue } from "@ledgerlib/orchestrator/internal";
import { ReportArgsError } from "@ledgerlib/plugins";
import { isJournalName, splitPayeePatterns } from "@ledgerlib/plugins/internal";
import { isJournalStoreError } from "@ledgerlib/store";
import type { CliIo } from "./cli-io.js";
import { createCliStore } from "./cli-store.js";
import { loadOrchestrator } from "./load-orchestrator.js";
import { printRegister } from "./print-register.js";
import { renderResponseAsJson, renderResponseAsText } from "./render-response.js";

import type { JournalsNamedBy, ReportCommand, Unbudgeted } from "./read-arguments.js";

export type OrchestratorInvocation = {
  readonly command: ReportCommand;
  readonly configPath: string | undefined;
  readonly journals: JournalSetRequest["journals"];
  readonly journalsNamedBy: JournalsNamedBy;
  readonly patterns: readonly string[];
  readonly valuation: ValuationRequest;
  readonly filters: ReportFilterRequest;
  readonly json: boolean;
  readonly flat: boolean;
  readonly unbudgeted: Unbudgeted;
  readonly raw: boolean;
  /** Whether --decimal-comma asked for the journals that declare no number format to be read with a decimal comma. */
  readonly decimalComma: boolean;
};

/** The journals of the request, read with a decimal comma when --decimal-comma asked for it. */
function journalSetOf(invocation: OrchestratorInvocation): JournalSetRequest {
  return {
    journals: invocation.journals,
    ...(invocation.decimalComma ? { decimalMark: "," } : {}),
  };
}

// Payee patterns are written @PATTERN among the patterns, as ledger writes them.
function filtersWithPatterns(invocation: OrchestratorInvocation): ReportFilterRequest {
  const { accounts, payees } = splitPayeePatterns(invocation.patterns);
  return {
    ...invocation.filters,
    ...(accounts.length === 0 ? {} : { patterns: accounts }),
    ...(payees.length === 0 ? {} : { payees }),
  };
}

/**
 * The flags the budget report does not read, refused by the flag a person typed: it values nothing, sorts nothing
 * and has no payee. `--now` alone sets where its period may end.
 */
function budgetFlagRefusal(invocation: OrchestratorInvocation): string | undefined {
  const { valuation, filters } = invocation;
  if (valuation.market === true || valuation.exchange !== undefined || valuation.basis === true) {
    return "budget compares amounts as written, so it does not take -V, -X or -B. Remove them.";
  }
  if (filters.sort !== undefined) {
    return "budget prints its accounts in the order of the account tree, so it does not take -S. Remove it.";
  }
  if (splitPayeePatterns(invocation.patterns).payees.length > 0) {
    return "budget takes no payee pattern, since a budget has no payee. Remove the patterns written @PATTERN.";
  }
  return undefined;
}

function askBudget(
  orchestrator: ReadOrchestrator,
  invocation: OrchestratorInvocation,
): Promise<Response> {
  const { valuation, flat, unbudgeted } = invocation;
  const { sort: _sort, payees: _payees, ...filters } = filtersWithPatterns(invocation);
  return orchestrator.budget({
    ...journalSetOf(invocation),
    ...filters,
    ...(valuation.now === undefined ? {} : { now: valuation.now }),
    ...(flat ? { flat } : {}),
    unbudgeted,
  });
}

/** The commands answered by one request; the register is printed a page at a time. */
type WholeCommand = Exclude<ReportCommand, "register">;

function ask(
  orchestrator: ReadOrchestrator,
  invocation: OrchestratorInvocation,
  command: WholeCommand,
): Promise<Response> {
  const { patterns, valuation, flat, raw } = invocation;
  switch (command) {
    case "balance":
      return orchestrator.balance({
        ...journalSetOf(invocation),
        ...valuation,
        ...filtersWithPatterns(invocation),
        ...(flat ? { flat } : {}),
      });
    case "budget":
      return askBudget(orchestrator, invocation);
    case "lots":
      return orchestrator.lots({ ...journalSetOf(invocation), patterns });
    case "instruments":
      return orchestrator.instruments({ ...journalSetOf(invocation), patterns, ...valuation });
    case "transactions":
      return orchestrator.transactions(journalSetOf(invocation));
    case "print":
      return orchestrator.print({
        ...journalSetOf(invocation),
        ...filtersWithPatterns(invocation),
        ...(raw ? { raw } : {}),
      });
  }
}

function refused(command: ReportCommand, message: string): Response {
  return {
    ok: false,
    command,
    diagnostics: [requestIssue({ code: "request/invalid", subject: command, message })],
    journals: [],
  };
}

// Splitting the payee patterns throws ReportArgsError for words it cannot read, so the budget's refusal runs inside the try.
async function answer(
  orchestrator: ReadOrchestrator,
  invocation: OrchestratorInvocation,
  command: WholeCommand,
): Promise<Response> {
  try {
    const refusal = invocation.command === "budget" ? budgetFlagRefusal(invocation) : undefined;
    if (refusal !== undefined) {
      return refused(invocation.command, refusal);
    }
    return await ask(orchestrator, invocation, command);
  } catch (error) {
    if (error instanceof ReportArgsError) {
      return refused(invocation.command, error.message);
    }
    throw error;
  }
}

/** The register's request, or its refusal when the payee patterns cannot be read. */
function registerRequestOf(invocation: OrchestratorInvocation): RegisterRequest | Response {
  try {
    return {
      ...journalSetOf(invocation),
      ...invocation.valuation,
      ...filtersWithPatterns(invocation),
    };
  } catch (error) {
    if (error instanceof ReportArgsError) {
      return refused(invocation.command, error.message);
    }
    throw error;
  }
}

function isResponse(value: RegisterRequest | Response): value is Response {
  return "ok" in value;
}

/**
 * A file given on its own whose name is no journal name is read before the name is refused, so a
 * path that cannot be read exits 1 as ledger does, and only a file that can be read is refused by
 * its name. A name written with -j is the person's own and is refused whatever its path.
 */
async function unreadableFileOf(
  invocation: OrchestratorInvocation,
  io: CliIo,
): Promise<Response | undefined> {
  const [journal] = invocation.journals;
  if (
    invocation.journalsNamedBy !== "file" ||
    journal === undefined ||
    !("address" in journal) ||
    isJournalName(journal.name)
  ) {
    return undefined;
  }
  const { name, address } = journal;
  try {
    await createCliStore({ io, named: [address] }).read(address);
    return undefined;
  } catch (error) {
    if (!isJournalStoreError(error)) {
      throw error;
    }
    return {
      ok: false,
      command: invocation.command,
      diagnostics: [requestIssue({ code: error.code, subject: address, message: error.message })],
      journals: [{ name, address }],
    };
  }
}

export async function runOrchestratorCommand(
  invocation: OrchestratorInvocation,
  io: CliIo,
): Promise<number> {
  const named = invocation.journals.flatMap((input) => ("address" in input ? [input.address] : []));
  const loaded = await loadOrchestrator({ configPath: invocation.configPath, io, named });
  const render = invocation.json ? renderResponseAsJson : renderResponseAsText;
  const { command } = invocation;
  if (!loaded.ok) {
    return render({ ok: false, command, diagnostics: loaded.issues, journals: [] }, io);
  }
  const unreadable = await unreadableFileOf(invocation, io);
  if (unreadable !== undefined) {
    return render(unreadable, io);
  }
  if (command !== "register") {
    return render(await answer(loaded.orchestrator, invocation, command), io);
  }
  const request = registerRequestOf(invocation);
  return isResponse(request)
    ? render(request, io)
    : printRegister({ orchestrator: loaded.orchestrator, request, json: invocation.json, io });
}

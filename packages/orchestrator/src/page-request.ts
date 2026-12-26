import type { ReportPage } from "@ledgerlib/core";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { requestIssue } from "./issues.js";
import { invalidRequestIssue } from "./request-words.js";
import type { Command, JournalSetRequest } from "./types.js";

/**
 * The most rows one page may hold. A page is for reading a report a part at a time, so it is far
 * under what a whole report may hold.
 */
export const maxPageRows = 10_000;

/** The reports that give their rows a page at a time. */
const pagedCommands: ReadonlySet<Command> = new Set(["transactions", "print", "register", "lots"]);

/** A whole number with its thousands set apart by commas, as 10,000, without the host's locales, which an engine without Intl lacks. */
function groupedDigits(count: number): string {
  return String(count).replace(/\B(?=(?:\d{3})+$)/gu, ",");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a request, as plain data, sends an offset or a limit. */
export function asksForPage(request: unknown): boolean {
  return isRecord(request) && (request["offset"] !== undefined || request["limit"] !== undefined);
}

/**
 * The page a request asks for, checked before any journal is read, so a page the orchestrator refuses costs
 * no read and no journal's errors can stand in front of its refusal: undefined without an offset or
 * a limit; `request/invalid` on a command that gives its rows whole, or for an offset or a limit
 * that is not a whole number, or a negative limit; `request/answer-too-long` for a limit past
 * `maxPageRows`. The request's shape is already checked, so each field is a number when present.
 */
export function checkPage(
  command: Command,
  request: JournalSetRequest & ReportPage,
): Attempt<ReportPage | undefined> {
  const { offset, limit } = request;
  if (offset === undefined && limit === undefined) {
    return succeeded(undefined);
  }
  if (!pagedCommands.has(command)) {
    return failed([
      invalidRequestIssue(
        command,
        `The ${command} command gives its rows whole, so it takes no offset or limit. Remove them.`,
      ),
    ]);
  }
  if (offset !== undefined && !Number.isSafeInteger(offset)) {
    return failed([
      invalidRequestIssue(
        command,
        `The offset must be a whole number, negative to count from the end, not ${String(offset)}.`,
      ),
    ]);
  }
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
    return failed([
      invalidRequestIssue(
        command,
        `The limit must be a whole number from 0 to ${groupedDigits(maxPageRows)}, not ${String(limit)}.`,
      ),
    ]);
  }
  if (limit !== undefined && limit > maxPageRows) {
    return failed([
      requestIssue({
        code: "request/answer-too-long",
        subject: command,
        message: `A page holds at most ${groupedDigits(maxPageRows)} rows, and this asks for ${groupedDigits(limit)}. Ask for a smaller limit, and for the rows after it with a later offset.`,
      }),
    ]);
  }
  return succeeded({
    ...(offset === undefined ? {} : { offset }),
    ...(limit === undefined ? {} : { limit }),
  });
}

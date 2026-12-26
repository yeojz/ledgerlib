import { diagnosticsOf } from "./diagnostics.js";
import type { RequestIssue } from "./issues.js";
import type { Command, Response, ResponseJournal, LineIssue } from "./types.js";

/** The response of a request stopped by request issues, listing the journals read before it stopped and the line issues that stopped it. */
export function stopped({
  command,
  requestIssues,
  journals = [],
  lineIssues = [],
}: {
  command: Command;
  requestIssues: readonly RequestIssue[];
  journals?: readonly ResponseJournal[];
  lineIssues?: readonly LineIssue[];
}): Response {
  return { ok: false, command, diagnostics: diagnosticsOf(lineIssues, requestIssues), journals };
}

import { type Response, type RequestIssue } from "@ledgerlib/orchestrator";
import {
  journalsOfRequest,
  requestIssue,
  type ConfigRequestIssue,
} from "@ledgerlib/orchestrator/internal";
import { commandOf, type OrchestratorMethod } from "./worker-messages.js";

/** What each method answers when the config file could not be loaded: a response of its request issues, the plugins listing naming the file. */
export function configFailure(
  { method, request }: { readonly method: OrchestratorMethod; readonly request: unknown },
  path: string,
  configRequestIssues: readonly ConfigRequestIssue[],
): Response {
  const requestIssues: readonly RequestIssue[] = configRequestIssues.map(({ code, message }) =>
    requestIssue({ code, subject: path, message }),
  );
  const command = commandOf[method];
  switch (method) {
    case "plugins":
      return {
        ok: false,
        command,
        rows: [{ kind: "config", origin: "file", path }],
        diagnostics: requestIssues,
        journals: [],
      };
    case "rules":
    case "journalAddresses":
      return { ok: false, command, rows: [], diagnostics: requestIssues, journals: [] };
    default:
      // The journals a request names are listed, unread.
      return {
        ok: false,
        command,
        diagnostics: requestIssues,
        journals: journalsOfRequest(request),
      };
  }
}

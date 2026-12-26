import type { RequestIssue } from "./issues.js";
import type { Diagnostic, LineIssue } from "./types.js";

/** An answer's diagnostics: its line issues, then its request issues. */
export function diagnosticsOf(
  lineIssues: readonly LineIssue[],
  requestIssues: readonly RequestIssue[],
): readonly Diagnostic[] {
  return [...lineIssues, ...requestIssues];
}

/** The line issues among `diagnostics`, in their order. */
export function lineIssuesOf(diagnostics: readonly Diagnostic[]): readonly LineIssue[] {
  return diagnostics.filter((diagnostic): diagnostic is LineIssue => diagnostic.on === "line");
}

/** The request issues among `diagnostics`, in their order. */
export function requestIssuesOf(diagnostics: readonly Diagnostic[]): readonly RequestIssue[] {
  return diagnostics.filter(
    (diagnostic): diagnostic is RequestIssue => diagnostic.on === "request",
  );
}

import type { Span } from "./span.js";

export type Severity = "error" | "warning";

/**
 * `code` is `syntax/<name>` for core parse failures and `<plugin>/<rule>`
 * for plugin rules, so config can address a rule by the same string.
 */
export type SpanIssue = {
  readonly severity: Severity;
  readonly code: string;
  readonly message: string;
  readonly span: Span;
};

import type { SpanIssue } from "@ledgerlib/core";
import type { CachedRun } from "./run-result-cache.js";
import type { LineIssue } from "./types.js";

function inSourceOrder(diagnostics: readonly SpanIssue[]): readonly SpanIssue[] {
  return diagnostics.toSorted((a, b) => a.span.start - b.span.start);
}

/**
 * Each journal's parse and run diagnostics in order of the spliced source, journals in set order,
 * so lines are not ascending within a part when another part sits between them. Each is located
 * in its own part: the address the request gave for the top part, the address the store resolved
 * for any other, with the include chain that reached it, nearest first, absent in the top part.
 */
export function responseLineIssues(run: CachedRun): readonly LineIssue[] {
  return run.parsed.flatMap(({ name, tables, parseDiagnostics }) => {
    const runDiagnostics = run.result.diagnostics.filter(({ journal }) => journal === name);
    return inSourceOrder([...parseDiagnostics, ...runDiagnostics]).map((diagnostic) => {
      const { address, line, column, includedFrom } = tables.locate(diagnostic.span.start);
      return {
        on: "line" as const,
        journal: name,
        ...(address === undefined ? {} : { address }),
        ...(includedFrom.length === 0
          ? {}
          : {
              includedFrom: includedFrom.map((link) => ({
                address: link.address ?? name,
                line: link.line,
                column: link.column,
              })),
            }),
        line,
        column,
        severity: diagnostic.severity,
        code: diagnostic.code,
        message: diagnostic.message,
      };
    });
  });
}

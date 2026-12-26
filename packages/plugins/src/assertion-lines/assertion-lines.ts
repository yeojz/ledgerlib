import type { Span } from "@ledgerlib/core";

/** A sub-directive line as the assertion checks read it: the part of a directive line view they need. */
export type AssertionLine = Span & { readonly keyword: string };

/** The `check` and `assert` sub-directives of a declaration, which ledger evaluates and ledgerlib does not. */
export function assertionLines<Line extends AssertionLine>(directive: {
  readonly body: readonly Line[];
}): readonly Line[] {
  return directive.body.filter((line) => line.keyword === "check" || line.keyword === "assert");
}

// ledger refuses the journal for a false `assert` and only warns for a false `check`, so each keyword has its own rule and severity.
export function unrunRule(line: AssertionLine): "unrun-assert" | "unrun-check" {
  return line.keyword === "assert" ? "unrun-assert" : "unrun-check";
}

export function unrunAssertionMessage(line: AssertionLine, plugin: string): string {
  const consequence = line.keyword === "assert" ? "refuses the journal" : "warns";
  return `This "${line.keyword}" line is not run: ledgerlib does not evaluate it, while ledger ${consequence} when it is false. Check the journal with ledger, then turn off ${plugin}/${unrunRule(line)} in the config file.`;
}

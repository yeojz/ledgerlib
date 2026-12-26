import type { ParseResult } from "../src/parser/parser.js";
import type { JournalSet } from "../src/plugin/types.js";

const singleJournalName = "main";

/**
 * A journal set from parse results: one journal, named "main" and in focus, or a map of named
 * journals in map order, in focus `focus` or else the first. Tests pass what `parse()` returns,
 * so a change to what the host takes changes this helper and not its callers.
 */
export function journalSetOf(parsed: ParseResult): JournalSet;
export function journalSetOf(parsed: ReadonlyMap<string, ParseResult>, focus?: string): JournalSet;
export function journalSetOf(
  parsed: ParseResult | ReadonlyMap<string, ParseResult>,
  focus?: string,
): JournalSet {
  if (!(parsed instanceof Map)) {
    const single = parsed as ParseResult;
    return { focus: singleJournalName, journals: new Map([[singleJournalName, single.tables]]) };
  }
  const named = parsed as ReadonlyMap<string, ParseResult>;
  return {
    focus: focus ?? named.keys().next().value ?? singleJournalName,
    journals: new Map([...named].map(([name, each]) => [name, each.tables])),
  };
}

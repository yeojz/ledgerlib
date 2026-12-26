import type { JournalTables } from "../src/tables/journal-tables.js";
import type { InvalidEntryView } from "../src/tables/views.js";
import type { SpanIssue } from "../src/diagnostics/diagnostic.js";
import { locate } from "../src/diagnostics/location.js";

const errorLocation = /^While parsing file ".*", line (\d+):$/gm;

/** The line of each error ledger reports, in the order it reports them. */
export function ledgerErrorLines(stderr: string): readonly number[] {
  return [...stderr.matchAll(errorLocation)].map((match) => Number(match[1]));
}

function invalidEntriesOf(tables: JournalTables): readonly InvalidEntryView[] {
  return tables.entries.filter((entry): entry is InvalidEntryView => entry.kind === "invalid");
}

/** The line of the first diagnostic inside each invalid entry, in file order. */
export function firstErrorLines(
  source: string,
  tables: JournalTables,
  diagnostics: readonly SpanIssue[],
): readonly number[] {
  return invalidEntriesOf(tables).map((entry) => {
    const first = diagnostics.find(
      (diagnostic) => diagnostic.span.start >= entry.start && diagnostic.span.start < entry.end,
    );
    if (first === undefined) {
      throw new Error(`the invalid entry at offset ${entry.start} has no diagnostic`);
    }
    return locate(source, first.span.start).line;
  });
}

/**
 * Keeps only the line endings of each invalid entry, so every other entry stays on
 * the line it was written on and ledger's transaction lines still match ours.
 */
export function blankInvalidEntries(source: string, tables: JournalTables): string {
  let blanked = "";
  let offset = 0;
  for (const entry of invalidEntriesOf(tables)) {
    blanked += source.slice(offset, entry.start) + entry.text.replaceAll(/[^\r\n]/g, "");
    offset = entry.end;
  }
  return blanked + source.slice(offset);
}

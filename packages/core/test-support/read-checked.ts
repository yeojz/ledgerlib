import { expect } from "vitest";
import type { SpanIssue } from "../src/diagnostics/diagnostic.js";
import { parse } from "../src/parser/parser.js";
import type { JournalTables } from "../src/tables/journal-tables.js";
import type { EntryView, TransactionView } from "../src/tables/views.js";
import { expectRowsTile } from "./tiling.js";

/** What the parser tests read: a journal's tables and its diagnostics. */
export type CheckedRead = {
  readonly tables: JournalTables;
  readonly diagnostics: readonly SpanIssue[];
};

const BLANKS = /^[ \t\r\n]*$/u;

/**
 * The journal's entries' text joined with the source between and around them, after checking
 * that the entries are in file order without overlap and that the source outside every entry
 * holds only blanks and line endings. Compared with the original string, it checks that the
 * entries and the blanks between them reassemble the source; the token rows' tiling of the
 * source is a separate, stronger check.
 */
export function reassembleEntries(tables: JournalTables, source: string): string {
  let reassembled = "";
  let offset = 0;
  for (const entry of tables.entries) {
    const at = `the ${entry.kind} entry at ${String(entry.start)}`;
    expect(entry.start, at).toBeGreaterThanOrEqual(offset);
    expect(entry.end, at).toBeGreaterThan(entry.start);
    const gap = source.slice(offset, entry.start);
    expect(gap, at).toMatch(BLANKS);
    reassembled += gap + entry.text;
    offset = entry.end;
  }
  const tail = source.slice(offset);
  expect(tail).toMatch(BLANKS);
  return reassembled + tail;
}

/**
 * Reads `source` with `parse()`, checks that its rows tile `source` and that its entries and the
 * blanks between them reassemble it, and returns its tables and diagnostics.
 */
export function readChecked(source: string): CheckedRead {
  const { tables, diagnostics } = parse(source);
  expectRowsTile(tables, source);
  expect(reassembleEntries(tables, source)).toBe(source);
  return { tables, diagnostics };
}

/** The kinds of the journal's entries, in file order. */
export const entryKindsOf = (tables: JournalTables): readonly string[] =>
  tables.entries.map((entry) => entry.kind);

/** The journal's first entry, which must be a transaction. */
export function onlyTransaction(tables: JournalTables): TransactionView {
  const [entry] = tables.entries;
  if (entry?.kind !== "transaction") {
    throw new Error(`expected a transaction, got ${entry?.kind}`);
  }
  return entry;
}

/** The journal's first entry. */
export function firstEntry(tables: JournalTables): EntryView {
  const [entry] = tables.entries;
  if (entry === undefined) {
    throw new Error("expected an entry");
  }
  return entry;
}

/** Each diagnostic's code and the source text it points at. */
export const codesAndTexts = (
  source: string,
  diagnostics: readonly SpanIssue[],
): (readonly [string, string])[] =>
  diagnostics.map((diagnostic) => [
    diagnostic.code,
    source.slice(diagnostic.span.start, diagnostic.span.end),
  ]);

import type { DecimalMark } from "../amount/commodity-style.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { JournalTables } from "../tables/journal-tables.js";
import { decodeTableColumns } from "../tables/table-columns.js";
import { readTreeTable } from "../tables/tree-table.js";

/** How a caller reads a journal: the decimal mark of a journal that declares none, a full stop by default. */
export type ParseOptions = { readonly decimalMark: DecimalMark };

/** What `parse()` reads from a journal: its tables and its syntax errors. */
export type ParseResult = {
  readonly tables: JournalTables;
  readonly diagnostics: readonly SpanIssue[];
};

/**
 * Reads a journal into its tables, with the syntax errors it finds; never throws. A mistake in
 * one entry turns only that entry invalid, and every other entry reads as it would alone.
 */
export function parse(source: string, options: ParseOptions = { decimalMark: "." }): ParseResult {
  const { decimalMark } = options;
  const { tree, diagnostics, markSwitches } = readTreeTable(source, {
    spanStarts: [],
    otherSpellings: false,
    decimalMark,
  });
  const columns = decodeTableColumns(source, tree, { decimalMark, markSwitches });
  return { tables: new JournalTables(columns), diagnostics };
}

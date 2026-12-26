import { definePlugin, readJournalOptions } from "@ledgerlib/core";
import type { SpanIssue, JournalTables } from "@ledgerlib/core";
import { formatOptions, formatRules, formatStyleKey } from "./format-style.js";
import type { FormatStyle } from "./format-style.js";

export const formatPlugin = definePlugin({
  name: "format",
  rules: formatRules,
  options: formatOptions,
});

/** A journal's formatter style read outside a run, with the issues found in its frontmatter. `style` is undefined when the frontmatter does not list `format`, so the journal prints as written. */
export type FormatStyleRead = {
  readonly style: FormatStyle | undefined;
  readonly diagnostics: readonly SpanIssue[];
};

export function readFormatStyle(tables: JournalTables, journalName: string): FormatStyleRead {
  const read = readJournalOptions({ journalName, tables }, formatPlugin, formatStyleKey);
  return { style: read.listed ? read.value : undefined, diagnostics: read.diagnostics };
}

import { parse } from "@ledgerlib/core";
import type { EntryView, JournalTables } from "@ledgerlib/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { generatedJournals } from "../../../core/test-support/journal-generator.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { formatJournal } from "./format-journal.js";
import type { FormatStyle } from "./format-style.js";

const parameters = propertyParameters(process.env);

const styles: fc.Arbitrary<FormatStyle> = fc.oneof(
  fc.record({ indent: fc.integer({ min: 1, max: 8 }) }),
  fc.record({
    indent: fc.integer({ min: 1, max: 8 }),
    amountColumn: fc.integer({ min: 1, max: 200 }),
  }),
);

// What each entry means to ledger: a transaction's fields, and every other entry's text, which formatting keeps.
function entriesOf(tables: JournalTables): unknown[] {
  return tables.entries.map((entry: EntryView) => {
    if (entry.kind !== "transaction") {
      return { kind: entry.kind, text: entry.text };
    }
    return {
      date: entry.date,
      status: entry.status,
      code: entry.code,
      payee: entry.payee,
      comments: entry.comments.map(({ text }) => text),
      postings: entry.postings.map((posting) => ({
        account: posting.account,
        amount: posting.amount?.text,
        lotPrice: posting.lot?.price?.amount.text,
        lotFixated: posting.lot?.price?.fixated,
        lotDate: posting.lot?.date,
        lotNote: posting.lot?.note,
        costKind: posting.cost?.kind,
        cost: posting.cost?.amount.text,
        costFixated: posting.cost?.fixated,
        comments: posting.comments.map(({ text }) => text),
      })),
    };
  });
}

function diagnosticCodesOf(source: string): readonly string[] {
  return parse(source).diagnostics.map(({ code }) => code);
}

describe(`formatting generated journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, () => {
  it("reads back as the same entries with the same diagnostics", async () => {
    await fc.assert(
      fc.property(generatedJournals, styles, ({ mixedSource }, style) => {
        const formatted = formatJournal(parse(mixedSource).tables, style);
        expect(entriesOf(parse(formatted).tables)).toEqual(entriesOf(parse(mixedSource).tables));
        expect(diagnosticCodesOf(formatted)).toEqual(diagnosticCodesOf(mixedSource));
      }),
      parameters,
    );
  });

  it("changes nothing the second time", async () => {
    await fc.assert(
      fc.property(generatedJournals, styles, ({ mixedSource }, style) => {
        const once = formatJournal(parse(mixedSource).tables, style);
        expect(formatJournal(parse(once).tables, style)).toBe(once);
      }),
      parameters,
    );
  });
});

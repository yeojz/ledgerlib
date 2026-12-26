import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import type { EntryView } from "../tables/views.js";
import {
  fieldsOfComment,
  fieldsOfCommentBlock,
  fieldsOfDirective,
  fieldsOfPeriodicTransaction,
  fieldsOfTransaction,
} from "../../test-support/entry-fields.js";
import { readChecked, reassembleEntries } from "../../test-support/read-checked.js";
import {
  generatedJournals,
  isReadable,
  onlyCoreRefuses,
} from "../../test-support/journal-generator.js";
import { propertyParameters, propertySeed } from "../../test-support/property-parameters.js";

const parameters = propertyParameters(process.env);
const over = `seed ${parameters.seed}, ${parameters.numRuns} runs`;
// Large enough to draw every production, whatever LEDGERLIB_PROPERTY_RUNS sets.
const coverageSample = { seed: propertySeed, numRuns: 100 };

function fieldsOfEntry(entry: EntryView): unknown {
  switch (entry.kind) {
    case "transaction":
      return fieldsOfTransaction(entry);
    case "periodic-transaction":
      return fieldsOfPeriodicTransaction(entry);
    case "directive":
      return fieldsOfDirective(entry);
    case "comment":
      return fieldsOfComment(entry);
    case "comment-block":
      return fieldsOfCommentBlock(entry);
    case "invalid":
      return { text: entry.text };
  }
}

/** An entry's reading without its offsets, which move when invalid entries are inserted. */
function readingOf(entry: EntryView): string {
  return JSON.stringify(
    { kind: entry.kind, fields: fieldsOfEntry(entry) },
    (key, value: unknown) => {
      if (key === "start" || key === "end") {
        return undefined;
      }
      return typeof value === "bigint" ? value.toString() : value;
    },
  );
}

function inside(entry: EntryView, diagnostic: SpanIssue): boolean {
  return diagnostic.span.start >= entry.start && diagnostic.span.end <= entry.end;
}

/**
 * The diagnostics outside invalid entries, each placed by the readable entry it falls in
 * and its offsets within that entry, so inserting invalid entries moves nothing.
 */
function readableDiagnosticsOf(source: string): readonly string[] {
  const { tables, diagnostics } = readChecked(source);
  const readable = tables.entries.filter((entry) => entry.kind !== "invalid");
  return diagnostics
    .filter(
      (diagnostic) =>
        !tables.entries.some((entry) => entry.kind === "invalid" && inside(entry, diagnostic)),
    )
    .map((diagnostic) => {
      const index = readable.findIndex((entry) => inside(entry, diagnostic));
      const entry = readable[index];
      if (entry === undefined) {
        throw new Error(
          `diagnostic ${diagnostic.code} at ${diagnostic.span.start} lies outside every entry`,
        );
      }
      const { severity, code, message } = diagnostic;
      return JSON.stringify([
        index,
        severity,
        code,
        message,
        diagnostic.span.start - entry.start,
        diagnostic.span.end - entry.start,
      ]);
    });
}

describe("recovery at entry boundaries, over generated journals", () => {
  it(`reassembles the source from its entries, without throwing (${over})`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ mixedSource }) => {
        const { tables } = readChecked(mixedSource);
        expect(reassembleEntries(tables, mixedSource)).toBe(mixedSource);
      }),
      parameters,
    );
  });

  it(`generates entries only the core refuses, as unexpected text and unsupported syntax (seed ${coverageSample.seed}, ${coverageSample.numRuns} journals)`, async () => {
    const samples = await fc.sample(generatedJournals, coverageSample);
    const coreOnly = samples.flatMap(({ entries }) => entries).filter(onlyCoreRefuses);
    const codes = new Set(
      coreOnly.flatMap((entry) => readChecked(entry.text).diagnostics.map(({ code }) => code)),
    );
    expect([...codes].toSorted()).toEqual(["syntax/unexpected-text", "syntax/unsupported"]);
  });

  it(`makes one invalid entry per invalid region (${over})`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ mixedSource, entries }) => {
        const { tables } = readChecked(mixedSource);
        const invalid = tables.entries.filter((entry) => entry.kind === "invalid");
        expect(invalid.length).toBe(entries.filter((entry) => !isReadable(entry)).length);
      }),
      parameters,
    );
  });

  it(`reads each readable entry as it reads it alone (${over})`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        const alone = readChecked(readableSource).tables.entries.map(readingOf);
        const among = readChecked(mixedSource)
          .tables.entries.filter((entry) => entry.kind !== "invalid")
          .map(readingOf);
        expect(among).toEqual(alone);
      }),
      parameters,
    );
  });

  it(`keeps the diagnostics outside invalid entries as they are without them (${over})`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expect(readableDiagnosticsOf(mixedSource)).toEqual(readableDiagnosticsOf(readableSource));
      }),
      parameters,
    );
  });

  it("keeps a readable entry's warning in place when an invalid entry comes before it", () => {
    const readable =
      "2024-01-05 Example Grocer\n  Expenses:Food  $5.00\n  Assets:Bank:Checking\n\ncomment\nnever closed\n";
    const mixed = readable.replace("\ncomment", "\n?? junk here\ncomment");
    const diagnostics = readableDiagnosticsOf(readable);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain("syntax/unclosed-comment-block");
    expect(readableDiagnosticsOf(mixed)).toEqual(diagnostics);
  });

  it(`reports at least one error inside each invalid entry (${over})`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ mixedSource }) => {
        const { tables, diagnostics } = readChecked(mixedSource);
        for (const entry of tables.entries.filter((candidate) => candidate.kind === "invalid")) {
          expect(
            diagnostics.some(
              (diagnostic) => diagnostic.severity === "error" && inside(entry, diagnostic),
            ),
          ).toBe(true);
        }
      }),
      parameters,
    );
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import type { JournalTables } from "../tables/journal-tables.js";
import type { CommentView } from "../tables/views.js";
import { parse } from "./parser.js";
import { readChecked, reassembleEntries } from "../../test-support/read-checked.js";
import { corruptedJournals } from "../../test-support/journal-generator.js";
import { propertyParameters } from "../../test-support/property-parameters.js";

const FIXTURES = join(import.meta.dirname, "../../fixtures");

function journalsUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return journalsUnder(path);
    }
    return entry.name.endsWith(".journal") ? [path] : [];
  });
}

const fixtures = journalsUnder(FIXTURES).toSorted();

function expectPlainSpan(span: unknown, context: string): void {
  expect(
    typeof span === "object" && span !== null ? Reflect.ownKeys(span).toSorted() : span,
    context,
  ).toEqual(["end", "start"]);
  expect(typeof Reflect.get(span as object, "start"), context).toBe("number");
  expect(typeof Reflect.get(span as object, "end"), context).toBe("number");
}

function expectCommentSpans(comments: readonly CommentView[], context: string): void {
  for (const comment of comments) {
    if (comment.metadata !== undefined) {
      expectPlainSpan(comment.metadata.span, `${context} comment metadata span`);
    }
  }
}

/**
 * Throws unless diagnostics, metadata and comment blocks' body spans are plain two-key spans,
 * as read through views.
 */
function expectPlainSpans(tables: JournalTables, diagnostics: readonly SpanIssue[]): void {
  for (const [index, diagnostic] of diagnostics.entries()) {
    expectPlainSpan(diagnostic.span, `diagnostic span ${String(index)}`);
  }
  for (const entry of tables.entries) {
    switch (entry.kind) {
      case "transaction":
        expectCommentSpans(entry.comments, "transaction");
        for (const [index, metadata] of entry.metadata.entries()) {
          expectPlainSpan(metadata.span, `transaction metadata span ${String(index)}`);
        }
        for (const posting of entry.postings) {
          expectCommentSpans(posting.comments, "posting");
          for (const [index, metadata] of posting.metadata.entries()) {
            expectPlainSpan(metadata.span, `posting metadata span ${String(index)}`);
          }
        }
        break;
      case "directive":
        expectCommentSpans(entry.comments, "directive");
        break;
      case "comment":
        expectCommentSpans([entry], "entry");
        break;
      case "comment-block":
        expectPlainSpan(entry.bodySpan, "comment-block bodySpan");
        break;
      case "invalid":
        break;
    }
  }
}

describe("round-trip over the fixtures", () => {
  it("finds fixtures", () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  describe.each(fixtures.map((path) => [path.slice(FIXTURES.length + 1), path]))(
    "%s",
    (name, path) => {
      const source = readFileSync(path, "utf8");
      const { tables, diagnostics } = parse(source);

      it("reassembles its source from its entries and the blanks between them", () => {
        expect(reassembleEntries(tables, source)).toBe(source);
      });

      it("keeps retained auxiliary ranges as plain spans", () => {
        expectPlainSpans(tables, diagnostics);
      });

      if (name.startsWith("accepted")) {
        it("has no diagnostics", () => {
          expect(diagnostics).toEqual([]);
        });
      } else {
        it("has at least one diagnostic", () => {
          expect(diagnostics.length).toBeGreaterThan(0);
        });
      }
    },
  );
});

describe("round-trip of notes ledger accepts", () => {
  it.each(["10 ACME (a (b)", "10 ACME ( @x)", "10 USD (lunch)", "10 ACME [2024-01-01 ; c"])(
    "reads %j as one entry with its text unchanged",
    (written) => {
      const source = `2024-01-05 Shop\n  Assets:Brokerage  ${written}\n  Assets:Cash\n`;
      const { tables } = readChecked(source);
      expect(tables.entries.map((entry) => entry.text)).toEqual([source]);
    },
  );
});

describe("round-trip over corrupted generated journals", () => {
  const parameters = propertyParameters(process.env);

  it(`reassembles the source from its entries, without throwing (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(corruptedJournals, (source) => {
        const { tables, diagnostics } = readChecked(source);
        expectPlainSpans(tables, diagnostics);
      }),
      parameters,
    );
  });
});

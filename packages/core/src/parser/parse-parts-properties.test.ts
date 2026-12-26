import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { expectRowsTile } from "../../test-support/tiling.js";
import { locate } from "../diagnostics/location.js";
import { columnsOf, type JournalTables } from "../tables/journal-tables.js";
import { readIncludeLines } from "./include-lines.js";
import { parseParts, type Part } from "./parse-parts.js";
import { parse } from "./parser.js";

/**
 * `parseParts` of one part with no include lines followed reads exactly what `parse` reads, but
 * for one difference no fixture or generated journal holds: a line starting `!include` or
 * `@include` is a directive there and unexpected text in `parse` (pinned in parse-parts.test.ts).
 */
function expectSameAsParse(text: string): void {
  const alone = parse(text);
  const asPart = parseParts({ address: undefined, text });
  expect(asPart.tables.source).toBe(text);
  expect(columnsOf(asPart.tables)).toEqual(columnsOf(alone.tables));
  expect(asPart.diagnostics).toEqual(alone.diagnostics);
  expect(asPart.tables.readings).toEqual(alone.tables.readings);
  expect(asPart.tables.partSpans).toEqual(alone.tables.partSpans);
}

describe("parseParts of one part", () => {
  it("reads every fixture and edge case as parse does", () => {
    for (const path of fixtures) {
      expectSameAsParse(readFixture(path));
    }
    for (const [, source] of edgeCases) {
      expectSameAsParse(source);
    }
  });

  it("reads generated and corrupted journals as parse does", async () => {
    await fc.assert(
      fc.property(generatedJournals, (journal) => {
        expectSameAsParse(journal.mixedSource);
      }),
      propertyParameters(process.env),
    );
    await fc.assert(
      fc.property(corruptedJournals, (source) => {
        expectSameAsParse(source);
      }),
      propertyParameters(process.env),
    );
  });
});

type Shape = {
  readonly texts: readonly string[];
  readonly inserts: readonly (readonly [number, number, boolean])[];
  readonly picks: readonly number[];
};

/** Inserts include lines at line starts of a text; `lastLine` drops the inserted line's ending at the end of the text. */
function withIncludeLines(text: string, inserts: Shape["inserts"]): string {
  return inserts.reduce((current, [at, name, lastLine]) => {
    const lineStart = current.lastIndexOf("\n", at % (current.length + 1)) + 1;
    const line = `include p${name % 4}.journal`;
    if (lastLine) {
      return current.endsWith("\n") || current === "" ? current + line : `${current}\n${line}`;
    }
    return `${current.slice(0, lineStart)}${line}\n${current.slice(lineStart)}`;
  }, text);
}

/** A tree of parts: part i's followable include lines read parts after it, so the tree has no cycle. */
function treeOf({ texts, inserts, picks }: Shape): Part {
  const parts: Part[] = [];
  let pick = 0;
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = withIncludeLines(texts[index] ?? "", inserts.slice(index * 2, index * 2 + 2));
    const includes = new Map<number, Part[]>();
    for (const line of readIncludeLines(text)) {
      if (line.inCommentBlock || line.code !== undefined) {
        continue;
      }
      const later = parts.slice(0, texts.length - 1 - index);
      const chosen = later.filter((_, at) => ((picks[pick % picks.length] ?? 0) >> at) % 2 === 1);
      pick += 1;
      includes.set(line.span.start, chosen);
    }
    parts.unshift({ address: `p${index}.journal`, text, includes });
  }
  const [top] = parts;
  if (top === undefined) {
    throw new Error("a shape has at least one text");
  }
  return top;
}

const partTexts = fc.oneof(
  generatedJournals.map((journal) => journal.mixedSource),
  corruptedJournals,
  fc.constantFrom("", "comment\nhidden\n", "    Expenses:Food\n", "; note\r", "test"),
);

const shapes: fc.Arbitrary<Shape> = fc.record({
  texts: fc.array(partTexts, { minLength: 1, maxLength: 4 }),
  inserts: fc.array(fc.tuple(fc.nat(), fc.nat(), fc.boolean()), { maxLength: 8 }),
  picks: fc.array(fc.nat(15), { minLength: 1, maxLength: 8 }),
});

/** The text of every reading, rebuilt from its part spans. */
function textsOfReadings(tables: JournalTables): string[] {
  const texts = tables.readings.map(() => "");
  for (const span of tables.partSpans) {
    texts[span.reading] += tables.source.slice(span.start, span.end);
  }
  return texts;
}

/** The parts read, in reading order, as `parseParts` reads them depth first. */
function readingsOf(top: Part): Part[] {
  const read: Part[] = [top];
  for (const [, parts] of [...(top.includes ?? [])].toSorted(([left], [right]) => left - right)) {
    for (const child of parts) {
      read.push(...readingsOf(child));
    }
  }
  return read;
}

function expectSplicedJournalHolds(top: Part): void {
  const { tables, diagnostics } = parseParts(top);
  const read = readingsOf(top);
  expectRowsTile(tables, tables.source);
  expect(tables.readings.map(({ address }) => address)).toEqual(read.map(({ address }) => address));
  expect(textsOfReadings(tables)).toEqual(read.map(({ text }) => text));

  // Every span is non-empty and starts a line, and spans are in source order without overlap.
  let previousEnd = 0;
  for (const span of tables.partSpans) {
    expect(span.end).toBeGreaterThan(span.start);
    expect(span.start).toBeGreaterThanOrEqual(previousEnd);
    expect(span.start === 0 || tables.source[span.start - 1] === "\n").toBe(true);
    previousEnd = span.end;
  }

  // Every offset in a span is found at its offset in its part, at its part's line and column.
  for (const span of tables.partSpans) {
    const text = read[span.reading]?.text ?? "";
    for (let offset = span.start; offset < span.end; offset += 1) {
      const location = tables.locate(offset);
      expect(location.reading).toBe(span.reading);
      expect(tables.splicedOffsetOf(location.reading, location.partOffset)).toBe(offset);
      expect(text[location.partOffset]).toBe(tables.source[offset]);
      expect({ line: location.line, column: location.column }).toEqual(
        locate(text, location.partOffset),
      );
    }
  }

  // No entry reaches the next span's first character, and every entry reads as it does in its part
  // alone. One exception is pinned in parse-parts.test.ts rather than generated here: a part's last
  // line ending in a lone CR becomes a CRLF with the added LF, so the CR leaves a payee it ends.
  const starts = tables.partSpans.map(({ start }) => start);
  for (const entry of tables.entries) {
    const next = starts.find((start) => start > entry.start) ?? tables.source.length;
    expect(entry.end).toBeLessThanOrEqual(next);
  }
  const alone = read.map(({ text }) => parseParts({ address: undefined, text }));
  const entriesByReading = tables.readings.map(() => [] as string[]);
  for (const entry of tables.entries) {
    const location = tables.locate(entry.start);
    const span = tables.partSpans.find(
      ({ start, end }) => start <= entry.start && entry.start < end,
    );
    const text = tables.source.slice(entry.start, Math.min(entry.end, span?.end ?? entry.end));
    entriesByReading[location.reading]?.push(`${entry.kind}@${location.partOffset}:${text}`);
  }
  expect(entriesByReading).toEqual(
    alone.map(({ tables: part }) =>
      part.entries.map((entry) => `${entry.kind}@${entry.start}:${entry.text}`),
    ),
  );
  const diagnosticsByReading = tables.readings.map(() => [] as string[]);
  for (const diagnostic of diagnostics) {
    const location = tables.locate(diagnostic.span.start);
    diagnosticsByReading[location.reading]?.push(`${diagnostic.code}@${location.partOffset}`);
  }
  expect(diagnosticsByReading).toEqual(
    alone.map(({ diagnostics: found }) =>
      found.map((diagnostic) => `${diagnostic.code}@${diagnostic.span.start}`),
    ),
  );
}

describe("a journal spliced from parts", () => {
  it("tiles, rebuilds each part from its spans, locates every offset and reads every entry as its part alone", async () => {
    await fc.assert(
      fc.property(shapes, (shape) => {
        expectSplicedJournalHolds(treeOf(shape));
      }),
      propertyParameters(process.env),
    );
  });
});

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { readFrontmatter } from "./read-frontmatter.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";

/*
 * The frontmatter reader over a journal's tables, on hand cases that reach every outcome and on
 * generated and corrupted journals with ledgerlib lines put in: it never throws, every issue
 * and every place it gives lies on one line that names ledgerlib, and a journal reads alike with
 * LF and CRLF.
 */

const parameters = propertyParameters(process.env);

/** Lines that reach every outcome of the reader, with the blanks around them that it must read past. */
const lines = [
  "#ledgerlib plugin uses accounts",
  "#ledgerlib plugin uses accounts tags",
  "#ledgerlib plugin accounts",
  "#ledgerlib plugin",
  "#ledgerlib option format indent 4",
  "#ledgerlib option format indent 2",
  '#ledgerlib option prices from ["market"]',
  "#ledgerlib option tax year-end 12-31",
  "#ledgerlib option format",
  "#ledgerlib rule tags/undeclared-tag error",
  "#ledgerlib rule tags/undeclared-tag warning",
  "#ledgerlib rule tags/undeclared-tag loud",
  "#ledgerlib",
  "#ledgerlib set mcp timeout 60",
  "#ledgerlib\toption\tformat\tindent\t4\t",
  "# ledgerlib plugin uses tags",
  "#Ledgerlib rule tags/undeclared-tag error",
  "# ledgerlib notes",
  "    #ledgerlib plugin uses format",
  "\t#ledgerlib rule tags/undeclared-tag off",
];

const ledgerlibLines: fc.Arbitrary<string> = fc.constantFrom(...lines).map((line) => `${line}\n`);

/** A journal with ledgerlib lines put in at the start of some of its lines. */
const withLines = (sources: fc.Arbitrary<string>): fc.Arbitrary<string> =>
  fc
    .tuple(
      sources,
      fc.array(fc.tuple(fc.nat(), ledgerlibLines), { minLength: 1, maxLength: 6 }),
      fc.boolean(),
    )
    .map(([source, inserts, atTop]) => {
      const split = source.split(/(?<=\n)/);
      for (const [at, line] of inserts) {
        split.splice(atTop ? 0 : at % (split.length + 1), 0, line);
      }
      return split.join("");
    });

function expectReadOnItsLines(source: string): void {
  const { tables } = parse(source);
  const read = readFrontmatter(tables);
  const spans = [
    ...read.issues.map(({ span }) => span),
    ...read.places.plugins.values(),
    ...read.places.rules.values(),
    ...[...read.places.options.values()].flatMap((options) => [...options.values()]),
  ];
  for (const span of spans) {
    const text = source.slice(span.start, span.end);
    expect(text, JSON.stringify({ source, span })).not.toMatch(/[\r\n]/);
    // A frontmatter line is a ledgerlib line or ledger's --decimal-comma line.
    expect(text.toLowerCase(), JSON.stringify({ source, span })).toMatch(
      /ledgerlib|^--decimal-comma$/,
    );
  }
  for (const span of read.places.plugins.values()) {
    expect(tables.locate(span.start).reading).toBe(0);
    expect(source.startsWith("#ledgerlib", span.start)).toBe(true);
  }
}

function summaryOf(source: string) {
  const { issues, frontmatter } = readFrontmatter(parse(source).tables);
  return { codes: issues.map(({ code }) => code), frontmatter };
}

/** The same journal with CRLF line endings reads to the same settings and issues. */
function expectSameWithCrlf(source: string): void {
  const crlf = source.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n");
  expect(summaryOf(crlf), JSON.stringify(source)).toEqual(summaryOf(source));
  expectReadOnItsLines(crlf);
}

const handCases = lines.map((line) => `${line}\n`);

describe("the frontmatter read from tables", () => {
  it.each(handCases)("reads %j on its own line, alike with CRLF", (source) => {
    expectReadOnItsLines(source);
    expectSameWithCrlf(source);
  });

  it.each(fixtures)("reads %s on its lines, alike with CRLF", (path) => {
    const source = readFixture(path);
    expectReadOnItsLines(source);
    expectSameWithCrlf(source);
  });

  it.each(edgeCases)("reads the edge case %s on its lines, alike with CRLF", (_name, source) => {
    expectReadOnItsLines(source);
    expectSameWithCrlf(source);
  });

  it("reaches settings and every issue among the hand cases", () => {
    const reads = handCases.map((source) => readFrontmatter(parse(source).tables));
    expect(reads.some(({ frontmatter }) => "format" in frontmatter.plugins)).toBe(true);
    expect(reads.some(({ frontmatter }) => "tags/undeclared-tag" in frontmatter.rules)).toBe(true);
    expect(new Set(reads.flatMap(({ issues }) => issues.map(({ code }) => code)))).toEqual(
      new Set([
        "core/frontmatter-invalid-line",
        "core/frontmatter-invalid-value",
        "core/frontmatter-unknown-keyword",
        "core/frontmatter-near-miss",
        "core/frontmatter-indented-line",
      ]),
    );
  });

  it(`reads generated journals with ledgerlib lines on their lines (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(withLines(generatedJournals.map(({ mixedSource }) => mixedSource)), (source) => {
        expectReadOnItsLines(source);
        expectSameWithCrlf(source);
      }),
      parameters,
    );
  });

  it(`reads corrupted journals with ledgerlib lines on their lines (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(fc.property(withLines(corruptedJournals), expectReadOnItsLines), parameters);
  });
});

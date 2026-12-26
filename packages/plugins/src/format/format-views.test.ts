import { join } from "node:path";
import { parse } from "@ledgerlib/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatJournal } from "./format-journal.js";
import type { FormatStyle } from "./format-style.js";
import { journalSets } from "../../test-support/journal-sets.js";
import {
  corruptedJournals,
  generatedJournals,
} from "../../../core/test-support/journal-generator.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "format-views");

/*
 * The formatter over rows prints, byte for byte, the outputs saved on main while the formatter
 * over the object tree still checked them, for every journal and every
 * style.
 */

const parameters = propertyParameters(process.env);

// Every indent alone, and amount columns from too narrow for any line to past the widest.
const styles: readonly FormatStyle[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((indent) => ({ indent })),
  ...[1, 12, 30, 40, 48, 52, 64, 80, 200].map((amountColumn, index) => ({
    indent: (index % 8) + 1,
    amountColumn,
  })),
];
const anyStyle: fc.Arbitrary<FormatStyle> = fc.oneof(
  fc.record({ indent: fc.integer({ min: 1, max: 8 }) }),
  fc.record({
    indent: fc.integer({ min: 1, max: 8 }),
    amountColumn: fc.integer({ min: 1, max: 200 }),
  }),
);

/** The journal as written, with CRLF line endings, with tabs for runs of blanks, and with no final line ending. */
function variantsOf(source: string): readonly string[] {
  return [
    source,
    source.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"),
    source.replaceAll(/ {2,}/g, "\t").replaceAll(/^ +/gm, "\t"),
    source.replace(/(?:\r?\n)+$/, ""),
  ];
}

function moved(source: string, style: FormatStyle): string {
  return formatJournal(parse(source).tables, style);
}

/** A text's lines, without the empty one after a final line ending. */
function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

const isBlank = (line: string): boolean => /^[ \t\r]*$/u.test(line);

/** A text's non-blank lines, each with its spaces and tabs removed. */
const squeezedLines = (text: string): string[] =>
  linesOf(text)
    .filter((line) => !isBlank(line))
    .map((line) => line.replaceAll(/[ \t\r]/gu, ""));

const blankLines = (text: string): number => linesOf(text).filter(isBlank).length;

/**
 * Formatting changes only whitespace, which ledger does not read. Its non-blank lines, each with
 * spaces and tabs removed, are the source's, in order, so no line is joined, split or moved; and
 * it never adds a blank line, though it may remove one.
 */
function expectOnlyWhitespaceChanged(source: string, formatted: string): void {
  expect(squeezedLines(formatted)).toEqual(squeezedLines(source));
  expect(blankLines(formatted)).toBeLessThanOrEqual(blankLines(source));
}

function expectSameEverywhere(source: string, chosen: readonly FormatStyle[] = styles): void {
  const outputs: string[] = [];
  for (const variant of variantsOf(source)) {
    for (const style of chosen) {
      outputs.push(moved(variant, style));
    }
  }
  saved.expect(outputs);
}

// Each case reaches a hazard of the move: which amounts get the gap, where lines split, and what is copied as written.
const handCases: readonly (readonly [string, string])[] = [
  [
    "a rejected transaction between two that have amounts",
    [
      "2024-01-01 Grocer",
      "    Expenses:Food    $20.00",
      "    Assets:Bank:Checking",
      "",
      "2024-01-02 Broken",
      "    Expenses:Food    $1.00 $2.00",
      "    Assets:Bank:Checking  ===",
      "",
      "2024-01-03 Bakery",
      "  Expenses:Food:Bread        $3.00",
      "  Expenses:Food:Cake   $4.00",
      "  Assets:Bank:Checking    $-7.00",
      "",
    ].join("\n"),
  ],
  [
    "rejected transactions back to back, then an accepted one",
    [
      "2024-01-01 One",
      "    Expenses:Food    $1.00 $2.00",
      "2024-01-02 Two",
      "    Expenses:Food    = $3.00",
      "2024-01-03 Three",
      "    Expenses:Food      $3.00",
      "    Assets:Bank:Checking   $-3.00",
      "",
    ].join("\n"),
  ],
  [
    "costs and lot prices, which are amounts but not the posting's",
    [
      "2024-02-01 Broker",
      "    Assets:Broker      10 ABC  @  $5.00",
      "    Assets:Broker   5 ABC {$4.00}  [2024-01-01]  (first)  @@  $25.00",
      "    Assets:Broker   2 ABC {{$8.00}}",
      "    Assets:Broker   1 ABC {=$4.00} @ =$5.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "elided postings, postings with comments and notes",
    [
      "2024-03-01 * (42) Grocer   ; a header note",
      "    ; a transaction note",
      "    Expenses:Food     $20.00   ; a posting note",
      "        ; a posting comment line",
      "    Assets:Bank:Checking   ; no amount",
      "    Assets:Bank:Savings",
      "",
    ].join("\n"),
  ],
  [
    "amount forms",
    [
      "2024-04-01 ! Forms",
      "    Expenses:A    -$10.00",
      "    Expenses:B    $ -10.00",
      "    Expenses:C    10 EUR",
      "    Expenses:D    -10.5EUR",
      '    Expenses:E    3 "AC ME"',
      "    Expenses:F    1,000.00 USD",
      "    (Assets:Virtual)    $1",
      "    [Budget:Food]    $-1",
      "    Expenses:G",
      "",
    ].join("\n"),
  ],
  [
    "wide accounts past the amount column and wide characters",
    [
      "2024-05-01 Wide",
      "    Expenses:A:Very:Long:Account:Name:That:Runs:Past:Every:Column:We:Try    $1.00",
      "    Expenses:日本:食品    ¥500",
      "    Expenses:Café    €2.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "blank lines, spaces-only lines and trailing blanks with no final newline",
    [
      "",
      "   ",
      "2024-06-01 Grocer   ",
      "    Expenses:Food    $20.00   ",
      "    Assets:Bank:Checking  ",
      "",
      "",
      "\t",
      "",
      "2024-06-02 Grocer",
      "    Expenses:Food    $20.00",
      "    Assets:Bank:Checking",
      "   \t ",
    ].join("\n"),
  ],
  [
    "directives, sub-directive lines, unknown directives and comment blocks",
    [
      "; a top-level comment",
      "# another",
      "account Assets:Bank:Checking",
      "    note   The main account",
      "    alias  checking",
      "commodity $",
      "  format $1,000.00",
      "unknownword   with   arguments",
      "    and an indented line",
      "comment ledgerlib",
      '{ "plugins": { "format": { "indent": 2 } } }',
      "end comment",
      "test something",
      "   kept    as written",
      "end test",
      "P 2024-01-15 ACME   $20.00",
      "2024-07-01 Grocer",
      "    Expenses:Food    $20.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  [
    "invalid entries and an orphan indented line",
    [
      "    Expenses:Orphan    $1.00",
      "garbage at the top",
      "end comment",
      "2024-13-45 Bad date",
      "    Expenses:Food    $1.00",
      "2024-08-01 Good",
      "    Expenses:Food    $1.00",
      "    Assets:Bank:Checking",
    ].join("\n"),
  ],
  [
    "headers with every field and odd spacing",
    [
      "2024-09-01=2024-09-03   *   (A-1)    Payee   Name   ; note",
      "    Expenses:Food    $1.00",
      "    Assets:Bank:Checking",
      "2024-09-02 !(7) Payee",
      "    Expenses:Food    $1.00",
      "    Assets:Bank:Checking",
      "2024-09-03     Payee only",
      "\tExpenses:Food\t$1.00",
      "\tAssets:Bank:Checking",
      "2024-09-04",
      "    Expenses:Food    $1.00",
      "    Assets:Bank:Checking",
    ].join("\n"),
  ],
  [
    "a transaction ending the file with no line ending after an amount",
    "2024-10-01 Grocer\n    Assets:Bank:Checking\n    Expenses:Food    $20.00",
  ],
  [
    "trailing blanks ending the file after an account",
    "2024-10-02 Grocer\n    Expenses:Food    $20.00\n    Assets:Bank:Checking   ",
  ],
  [
    "trailing blanks ending the file after an amount",
    "2024-10-03 Grocer\n    Assets:Bank:Checking\n    Expenses:Food    $20.00  \t ",
  ],
  ["trailing blanks ending the file after a header", "2024-10-04 * Grocer   "],
  ["an empty journal", ""],
  ["only line endings", "\n\n\r\n\n"],
];

describe("the formatter over rows", () => {
  it.each(fixtures)("prints %s under every style", (path) => {
    expectSameEverywhere(readFixture(path));
  });

  it.each(edgeCases)("prints the edge case %s under every style", (_name, source) => {
    expectSameEverywhere(source);
  });

  it.each(handCases)("prints %s under every style", (_name, source) => {
    expectSameEverywhere(source);
  });

  it("gives the gap only to a posting's own amount after a rejected transaction", () => {
    const source = handCases[0]?.[1] ?? "";
    const style = { indent: 2, amountColumn: 40 };
    const formatted = moved(source, style);
    expect(formatted).toContain(`  Expenses:Food:Bread${" ".repeat(14)}$3.00\n`);
    saved.expect(formatted);
  });

  it(`changes only whitespace in generated journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(generatedJournals, anyStyle, ({ readableSource, mixedSource }, style) => {
        for (const source of [readableSource, mixedSource]) {
          for (const variant of variantsOf(source)) {
            const formatted = moved(variant, style);
            expectOnlyWhitespaceChanged(variant, formatted);
          }
        }
      }),
      parameters,
    );
  });

  it(`changes only whitespace in corrupted journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(corruptedJournals, anyStyle, (source, style) => {
        for (const variant of variantsOf(source)) {
          const formatted = moved(variant, style);
          expectOnlyWhitespaceChanged(variant, formatted);
        }
      }),
      parameters,
    );
  });

  it(`changes only whitespace in each journal of a set at shared offsets (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(journalSets, anyStyle, ({ sources }, style) => {
        const parsed = Object.values(sources).map((source) => parse(source));
        // Formats every journal after all are parsed, so nothing read from one journal can stand in for another.
        for (const { tables } of parsed) {
          const formatted = formatJournal(tables, style);
          expectOnlyWhitespaceChanged(tables.source, formatted);
        }
      }),
      parameters,
    );
  });
});

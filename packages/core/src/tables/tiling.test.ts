import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { expectRowsTile } from "../../test-support/tiling.js";
import { columnsOf } from "./journal-tables.js";
import { BRANCH_KIND, rowKindName } from "./row-kinds.js";
import { readTreeTable } from "./tree-table.js";
import { JournalTables } from "./journal-tables.js";
import { decodeTableColumns } from "./table-columns.js";

const parameters = propertyParameters(process.env);

/** Characters that start or end the syntax the lexer reads, so arbitrary text reaches its rules. */
const journalCharacters = fc.constantFrom(
  ..."0123456789-/.,;:#%|*@=~$!()[]{} \t\r\nPACDNabcdefgjlmnoprstuxyzé日\u0000\u007f",
);

const journalLikeText = fc.string({ unit: journalCharacters, maxLength: 200 });

function expectTiles(source: string): void {
  expectRowsTile(parse(source).tables, source);
}

describe("the tiling invariant", () => {
  it.each(fixtures)("holds for %s", (path) => {
    expectTiles(readFixture(path));
  });

  it.each(edgeCases)("holds for the edge case %s", (_, source) => {
    expectTiles(source);
  });

  // Sources the printer's round-trip cases read, which no fixture or edge case writes.
  it.each([
    "2024-01-05 Shop\n  A  10 ACME {= USD 20.00}\t[2024/01/05](n; m)@@=USD 200.00 ; why\n  B\n",
    "2024-01-05 Shop\r\n  A  10 ACME@USD 20\r\n  B\r\n",
    "2024-01-05 Shop\n  A  10 ACME {{USD 200}}\n  B",
    "; one\r\n; two\n",
  ])("holds for %j", (source) => {
    expectTiles(source);
  });

  it(`holds on generated journals, readable and mixed (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expectTiles(readableSource);
        expectTiles(mixedSource);
      }),
      parameters,
    );
  });

  it(`holds on corrupted journals (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(corruptedJournals, (source) => {
        expectTiles(source);
      }),
      parameters,
    );
  });

  it(`holds on arbitrary text (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(
        fc.oneof(fc.string({ unit: "binary", maxLength: 200 }), journalLikeText),
        (source) => {
          expectTiles(source);
        },
      ),
      parameters,
    );
  });
});

function expectOwnShape(source: string): void {
  const { tree } = readTreeTable(source);
  expect(Object.hasOwn(tree, "source")).toBe(false);
  for (const column of [tree.kind, tree.start, tree.end, tree.next]) {
    expect(column.length).toBe(tree.count);
  }
}

/** Every row of a table as its kind's name, start, end and the row past its subtree. */
function rowsOf(source: string): (readonly [string, number, number, number])[] {
  const { tree } = readTreeTable(source);
  return Array.from({ length: tree.count }, (_, row) => [
    rowKindName(tree.kind[row] ?? 0),
    tree.start[row] ?? -1,
    tree.end[row] ?? -1,
    tree.next[row] ?? -1,
  ]);
}

describe("the tree table", () => {
  it.each(fixtures)("keeps no source and sizes every column to its rows for %s", (path) => {
    expectOwnShape(readFixture(path));
  });

  it.each(edgeCases)("keeps no source and sizes every column to its rows for %s", (_, source) => {
    expectOwnShape(source);
  });

  it(`keeps no source and sizes every column to its rows on generated text (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(fc.oneof(corruptedJournals, journalLikeText), expectOwnShape),
      parameters,
    );
  });

  it("writes the rows of a small journal exactly", () => {
    // A transaction with a lifted comment and an elided posting, a directive with a sub-line,
    // and a line of neither kind, which is an invalid entry over its tokens.
    const source = "2024-01-15 Shop\n  ; why\n  A  $1\n  B\naccount C\n  note x\n=== bad\n";
    expect(rowsOf(source)).toEqual([
      ["journal", 0, 63, 36],
      ["transaction", 0, 36, 22],
      ["date", 0, 10, 3],
      ["whitespace", 10, 11, 4],
      ["payee", 11, 15, 5],
      ["newline", 15, 16, 6],
      ["whitespace", 16, 18, 7],
      ["comment", 18, 23, 9],
      ["comment", 18, 23, 9],
      ["newline", 23, 24, 10],
      ["posting", 24, 32, 18],
      ["whitespace", 24, 26, 12],
      ["account", 26, 27, 13],
      ["whitespace", 27, 29, 14],
      ["amount", 29, 31, 17],
      ["commodity", 29, 30, 16],
      ["number", 30, 31, 17],
      ["newline", 31, 32, 18],
      ["posting", 32, 36, 22],
      ["whitespace", 32, 34, 20],
      ["account", 34, 35, 21],
      ["newline", 35, 36, 22],
      ["directive", 36, 55, 33],
      ["keyword", 36, 43, 24],
      ["whitespace", 43, 44, 25],
      ["argument", 44, 45, 26],
      ["newline", 45, 46, 27],
      ["directive-line", 46, 55, 33],
      ["whitespace", 46, 48, 29],
      ["keyword", 48, 52, 30],
      ["whitespace", 52, 53, 31],
      ["argument", 53, 54, 32],
      ["newline", 54, 55, 33],
      ["invalid", 55, 63, 36],
      ["invalid", 55, 62, 35],
      ["newline", 62, 63, 36],
    ]);
  });
});

describe("expectRowsTile", () => {
  const source = "2024-01-15 Grocer\n    Expenses:Food    $20.00\n    Assets:Bank:Checking\n";

  /** The tables of `source` with one column value changed, so the check must refuse them. */
  function broken(
    column: "start" | "end" | "next" | "kind",
    row: number,
    value: number,
  ): JournalTables {
    const { tree, diagnostics, markSwitches } = readTreeTable(source);
    expect(diagnostics).toEqual([]);
    const copy = { ...tree, [column]: tree[column].slice() };
    copy[column][row] = value;
    return new JournalTables(decodeTableColumns(source, copy, { decimalMark: ".", markSwitches }));
  }

  const { tree } = columnsOf(parse(source).tables);
  const lastToken = tree.count - 1;
  const firstPosting = tree.kind.indexOf(BRANCH_KIND.posting);

  it("accepts the tables of the source they were read from", () => {
    expectRowsTile(parse(source).tables, source);
  });

  it("refuses tables of another source", () => {
    expect(() => {
      expectRowsTile(parse(source).tables, `${source}\n`);
    }).toThrow();
  });

  it.each([
    ["a gap between token rows", "start", lastToken, (tree.start[lastToken] ?? 0) + 1],
    ["an overlap between token rows", "start", lastToken, (tree.start[lastToken] ?? 0) - 1],
    ["a token row that stops short of the source's end", "end", lastToken, source.length - 1],
    ["a token row with a row inside it", "next", lastToken, lastToken + 2],
    ["a journal row that does not span the source", "end", 0, source.length - 1],
    ["a branch row that ends past its last row", "end", firstPosting, source.length],
    ["a subtree that ends outside its parent", "next", 2, tree.count + 1],
    ["an empty token row", "end", lastToken, tree.start[lastToken] ?? 0],
    ["a row 0 that is not the journal", "kind", 0, BRANCH_KIND.posting],
    ["a journal row whose subtree stops short", "next", 0, tree.count - 1],
  ] as const)("refuses %s", (_, column, row, value) => {
    expect(() => {
      expectRowsTile(broken(column, row, value), source);
    }).toThrow(/do not tile|tables hold the source|texts join/u);
  });
});

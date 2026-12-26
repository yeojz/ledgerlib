import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { createHost } from "../plugin/host.js";
import { columnsOf } from "../tables/journal-tables.js";
import { DirectiveView } from "../tables/views.js";
import { readIncludeLines } from "./include-lines.js";
import { parseParts } from "./parse-parts.js";
import { parse } from "./parser.js";

function argumentOf(source: string): string | undefined {
  const [entry] = parse(source).tables.entries;
  return entry?.kind === "directive" ? (entry as DirectiveView).argument : undefined;
}

describe("the lexer reads an include line's path as ledger does", () => {
  it.each([
    ["include a.journal\n", "a.journal"],
    ["include a.journal ; note\n", "a.journal ; note"],
    ["include a.journal  ; note\n", "a.journal  ; note"],
    ["include a.journal\t; note\n", "a.journal\t; note"],
    ["include ;x\n", ";x"],
    ["include  ; note\n", "; note"],
    ["include my part.journal  \n", "my part.journal"],
    ['include "a b.journal"\n', '"a b.journal"'],
    ["include\ta.journal\r\n", "a.journal"],
    ["include\n", ""],
    ["include   \n", ""],
    ["include a.journal\r", "a.journal"],
    ["include \r", ""],
    ["include\r", ""],
    ["include a\r\r\n", "a"],
    ["include a\r \n", "a"],
  ])("reads %j with the argument %j and no comment", (source, path) => {
    const { tables, diagnostics } = parse(source);
    expect(diagnostics).toEqual([]);
    const [entry] = tables.entries;
    expect(entry?.kind).toBe("directive");
    const directive = entry as DirectiveView;
    expect(directive.keyword).toBe("include");
    expect(directive.argument).toBe(path);
    expect(directive.comments).toEqual([]);
  });

  it("leaves another keyword's note a comment", () => {
    expect(argumentOf("account Assets:Bank:Checking  ; note\n")).toBe("Assets:Bank:Checking");
  });

  it("reads only the word include, not a longer word or another case", () => {
    expect(argumentOf("includes a.journal\n")).toBe("a.journal");
    const { tables } = parse("includes a.journal\nInclude a.journal\n");
    expect(tables.entries.map((entry) => (entry as DirectiveView).keyword)).toEqual([
      "includes",
      "Include",
    ]);
  });
});

describe("readIncludeLines", () => {
  it("finds each include line with its path, line, column and span", () => {
    const text =
      "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\ninclude parts/2024.journal\n\ninclude  my part.journal ; note  \n";
    const first = text.indexOf("include parts");
    const second = text.indexOf("include  my");
    expect(readIncludeLines(text)).toEqual([
      {
        path: "parts/2024.journal",
        line: 4,
        column: 1,
        span: { start: first, end: first + "include parts/2024.journal".length },
        inCommentBlock: false,
        code: undefined,
      },
      {
        path: "my part.journal ; note",
        line: 6,
        column: 1,
        span: { start: second, end: text.length - 1 },
        inCommentBlock: false,
        code: undefined,
      },
    ]);
  });

  it("marks an include line inside a comment or test block, and gives it no issue", () => {
    const text =
      "comment\ninclude a.journal\n!include\nend comment\ntest\n include b.journal\ninclude\nend test\ninclude c.journal\n";
    expect(
      readIncludeLines(text).map(({ path, line, inCommentBlock, code }) => ({
        path,
        line,
        inCommentBlock,
        code,
      })),
    ).toEqual([
      { path: "a.journal", line: 2, inCommentBlock: true, code: undefined },
      { path: "", line: 3, inCommentBlock: true, code: undefined },
      { path: "", line: 7, inCommentBlock: true, code: undefined },
      { path: "c.journal", line: 9, inCommentBlock: false, code: undefined },
    ]);
  });

  it("finds include lines after an unclosed comment block as inside it", () => {
    expect(readIncludeLines("comment\ninclude a.journal\n")[0]?.inCommentBlock).toBe(true);
  });

  it("gives each line shape its issue, in order of precedence", () => {
    const text = [
      "include",
      "include   ",
      "!include a.journal",
      "@include a.journal",
      "@include",
      "include b.journal",
      "    ; note",
      "include",
      "    ; note",
      "include c.journal",
      "    ",
      "include d.journal",
      "",
      "    Expenses:Food",
      "include e.journal",
    ].join("\n");
    expect(readIncludeLines(text).map(({ line, code }) => [line, code])).toEqual([
      [1, "core/include-without-path"],
      [2, "core/include-without-path"],
      [3, "core/include-other-spelling"],
      [4, "core/include-other-spelling"],
      [5, "core/include-other-spelling"],
      [6, "core/include-indented-line"],
      [8, "core/include-without-path"],
      [10, undefined],
      [12, undefined],
      [15, undefined],
    ]);
  });

  it("leaves a lone CR at the end of a text out of the path, as ledger 3.4.1 does", () => {
    expect(readIncludeLines("include a.journal\r").map(({ path, code }) => [path, code])).toEqual([
      ["a.journal", undefined],
    ]);
    expect(readIncludeLines("include \r").map(({ path, code }) => [path, code])).toEqual([
      ["", "core/include-without-path"],
    ]);
    expect(readIncludeLines("include\r").map(({ path, code }) => [path, code])).toEqual([
      ["", "core/include-without-path"],
    ]);
  });

  it("reads CRLF line endings and a last line without one", () => {
    const text = "include a.journal\r\ninclude b.journal";
    expect(readIncludeLines(text).map(({ path, line, span }) => ({ path, line, span }))).toEqual([
      { path: "a.journal", line: 1, span: { start: 0, end: 17 } },
      { path: "b.journal", line: 2, span: { start: 19, end: text.length } },
    ]);
  });

  it("finds nothing in an empty text or one without include lines", () => {
    expect(readIncludeLines("")).toEqual([]);
    expect(readIncludeLines("; include a.journal\n2024-01-02 include\n")).toEqual([]);
  });

  it("gives frozen lines and spans", () => {
    const read = readIncludeLines("include a.journal\n");
    expect(Object.isFrozen(read)).toBe(true);
    expect(Object.isFrozen(read[0])).toBe(true);
    expect(Object.isFrozen(read[0]?.span)).toBe(true);
  });
});

/** The include lines the lexer and host find in a journal parsed with `parseParts`, as the reader gives them outside comment blocks. */
async function includeLinesOfTables(
  text: string,
): Promise<{ start: number; path: string; code: string | undefined }[]> {
  const { tables } = parseParts({ address: undefined, text });
  const result = await createHost({ plugins: [] }).run({
    focus: "main",
    journals: new Map([["main", tables]]),
  });
  const columns = columnsOf(tables);
  const found: { start: number; path: string; code: string | undefined }[] = [];
  for (let row = 0; row < columns.directives.count; row += 1) {
    const view = new DirectiveView(tables, columns, row);
    if (!["include", "!include", "@include"].includes(view.keyword)) {
      continue;
    }
    const issue = result.diagnostics.find(
      ({ code, span }) =>
        code.startsWith("core/include-") && span.start >= view.start && span.start < view.end,
    );
    found.push({ start: view.start, path: view.argument, code: issue?.code });
  }
  return found;
}

async function expectReaderAgrees(text: string): Promise<void> {
  const fromReader = readIncludeLines(text)
    .filter(({ inCommentBlock }) => !inCommentBlock)
    .map(({ span, path, code }) => ({ start: span.start, path, code }));
  expect(fromReader).toEqual(await includeLinesOfTables(text));
}

const includeLineTexts = fc.constantFrom(
  "include a.journal\n",
  "include  my part.journal ; note \n",
  "include\n",
  "include ;x\n",
  "!include a.journal\n",
  "@include\n",
  "include b.journal\n    ; note\n",
  "include c.journal\n    \n",
  "include d.journal\r\n",
  "comment\ninclude e.journal\n",
  "end comment\n",
  "test\n",
  "include f.journal",
  "include g.journal\r",
  "include\r",
  "; note\r",
);

const withIncludeLines: fc.Arbitrary<string> = fc
  .tuple(
    corruptedJournals,
    fc.array(fc.tuple(fc.nat(), includeLineTexts), { minLength: 1, maxLength: 6 }),
  )
  .map(([journal, inserts]) =>
    inserts.reduce((text, [at, line]) => {
      const lineStart = text.lastIndexOf("\n", at % (text.length + 1)) + 1;
      return text.slice(0, lineStart) + line + text.slice(lineStart);
    }, journal),
  );

describe("the reader and the lexer agree on every include line", () => {
  it("when a part's last line ends in a lone CR and a part follows it in a splice", async () => {
    for (const text of [
      "include p.journal\r",
      "include \r",
      "include\r",
      "; note\ninclude p.journal  \r",
    ]) {
      const [line] = readIncludeLines(text).filter(({ inCommentBlock }) => !inCommentBlock);
      const { tables } = parseParts({
        address: "top.journal",
        text: "include a.journal\ninclude b.journal\n",
        includes: new Map([
          [0, [{ address: "a.journal", text }]],
          [18, [{ address: "b.journal", text: "; next\n" }]],
        ]),
      });
      const result = await createHost({ plugins: [] }).run({
        focus: "main",
        journals: new Map([["main", tables]]),
      });
      const offset = tables.partSpans[1]?.start ?? -1;
      const directive = tables
        .directives("include")
        .find((view) => tables.locate(view.start).reading === 1);
      expect(directive?.argument).toBe(line?.path);
      expect(directive?.start).toBe(offset + (line?.span.start ?? 0));
      const issue = result.diagnostics.find(({ code }) => code.startsWith("core/include-"));
      expect(issue?.code).toBe(line?.code);
    }
  });

  it("in every fixture and edge case", async () => {
    for (const path of fixtures) {
      await expectReaderAgrees(readFixture(path));
    }
    for (const [, source] of edgeCases) {
      await expectReaderAgrees(source);
    }
  });

  it("in generated and corrupted journals", async () => {
    await fc.assert(
      fc.asyncProperty(generatedJournals, async (journal) => {
        await expectReaderAgrees(journal.mixedSource);
      }),
      propertyParameters(process.env),
    );
    await fc.assert(
      fc.asyncProperty(corruptedJournals, async (source) => {
        await expectReaderAgrees(source);
      }),
      propertyParameters(process.env),
    );
  });

  it("in journals with include lines of every shape", async () => {
    await fc.assert(
      fc.asyncProperty(withIncludeLines, async (source) => {
        await expectReaderAgrees(source);
      }),
      propertyParameters(process.env),
    );
  });
});

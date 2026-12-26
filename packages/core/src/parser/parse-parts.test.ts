import { describe, expect, it } from "vitest";
import { expectRowsTile } from "../../test-support/tiling.js";
import { createHost } from "../plugin/host.js";
import type { DirectiveView, TransactionView } from "../tables/views.js";
import { readIncludeLines } from "./include-lines.js";
import { parseParts, type Part } from "./parse-parts.js";
import { parse } from "./parser.js";

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";
const grocer =
  "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n";

/** A part whose include lines, in text order, read the given parts. */
function part(address: string | undefined, text: string, ...reads: (readonly Part[])[]): Part {
  const lines = readIncludeLines(text).filter(({ inCommentBlock }) => !inCommentBlock);
  return {
    address,
    text,
    includes: new Map(reads.map((parts, index) => [lines[index]?.span.start ?? -1, parts])),
  };
}

function leafPart(name: string): Part {
  return { address: name, text: grocer };
}

function payeesOf(top: Part): string[] {
  return parseParts(top).tables.transactions.map((transaction) => transaction.payee);
}

describe("parseParts splices parts at their include lines", () => {
  it("puts a part in right after the include line that reads it", () => {
    const top = part("top.journal", `${opening}include a.journal\n${grocer}`, [
      {
        address: "a.journal",
        text: "2024-01-15 Middle\n    Expenses:Food  1.00 SGD\n    Assets:Bank:Checking\n",
      },
    ]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics).toEqual([]);
    expect(tables.source).toBe(
      `${opening}include a.journal\n2024-01-15 Middle\n    Expenses:Food  1.00 SGD\n    Assets:Bank:Checking\n${grocer}`,
    );
    expect(tables.transactions.map(({ payee }) => payee)).toEqual([
      "Opening",
      "Middle",
      "Example Grocer",
    ]);
    expectRowsTile(tables, tables.source);
  });

  it("keeps the include line as a directive with its path", () => {
    const { tables } = parseParts(part("top.journal", "include a.journal ; note\n", []));
    const [entry] = tables.entries;
    expect(entry?.kind).toBe("directive");
    expect((entry as DirectiveView).keyword).toBe("include");
    expect((entry as DirectiveView).argument).toBe("a.journal ; note");
  });

  it("reads a part twice when it is read twice, each with its own reading", () => {
    const repeated: Part = { address: "a.journal", text: grocer };
    const top = part(
      "top.journal",
      "include a.journal\ninclude a.journal\n",
      [repeated],
      [repeated],
    );
    const { tables } = parseParts(top);
    expect(tables.transactions.map(({ payee }) => payee)).toEqual([
      "Example Grocer",
      "Example Grocer",
    ]);
    expect(tables.readings.map(({ address, includedFrom }) => ({ address, includedFrom }))).toEqual(
      [
        { address: "top.journal", includedFrom: [] },
        { address: "a.journal", includedFrom: [{ address: "top.journal", line: 1, column: 1 }] },
        { address: "a.journal", includedFrom: [{ address: "top.journal", line: 2, column: 1 }] },
      ],
    );
  });

  it("reads the parts of one include line in the order given", () => {
    const top = part("top.journal", "include parts/*.journal\n", [
      { address: "parts/b.journal", text: grocer.replace("Example Grocer", "Second") },
      { address: "parts/a.journal", text: grocer.replace("Example Grocer", "First") },
    ]);
    expect(payeesOf(top)).toEqual(["Second", "First"]);
  });

  it("reads an empty part as nothing, with a reading and no span", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      { address: "a.journal", text: "" },
    ]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics).toEqual([]);
    expect(tables.source).toBe(`include a.journal\n${grocer}`);
    expect(tables.readings[1]).toEqual({
      address: "a.journal",
      includedFrom: [{ address: "top.journal", line: 1, column: 1 }],
      start: 18,
      end: 18,
    });
    expect(tables.partSpans.map(({ reading }) => reading)).toEqual([0, 0]);
  });

  it("reads an include line that names no parts, or has no key, as reading nothing", () => {
    const text = `include a.journal\ninclude b.journal\n${grocer}`;
    const lines = readIncludeLines(text);
    const top: Part = {
      address: "top.journal",
      text,
      includes: new Map([[lines[0]?.span.start ?? -1, []]]),
    };
    const { tables } = parseParts(top);
    expect(tables.source).toBe(text);
    expect(tables.readings).toHaveLength(1);
    expect(tables.partSpans).toEqual([
      { reading: 0, start: 0, end: 18, partStart: 0, line: 1 },
      { reading: 0, start: 18, end: text.length, partStart: 18, line: 2 },
    ]);
  });

  it("follows include lines in parts it reads, building each include chain nearest first", () => {
    const leaf: Part = { address: "c.journal", text: grocer };
    const middle = part("b/b.journal", `; middle\ninclude ../c.journal\n`, [leaf]);
    const top = part("top.journal", `${opening}\ninclude b/b.journal\n`, [middle]);
    const { tables } = parseParts(top);
    expect(tables.readings.map(({ address, includedFrom }) => ({ address, includedFrom }))).toEqual(
      [
        { address: "top.journal", includedFrom: [] },
        { address: "b/b.journal", includedFrom: [{ address: "top.journal", line: 5, column: 1 }] },
        {
          address: "c.journal",
          includedFrom: [
            { address: "b/b.journal", line: 2, column: 1 },
            { address: "top.journal", line: 5, column: 1 },
          ],
        },
      ],
    );
    expect(tables.readings[0]).toMatchObject({ start: 0, end: tables.source.length });
    expect(tables.readings[1]?.end).toBe(tables.source.length);
  });

  it("numbers readings depth first in reading order: a part, then each part its include lines read, in turn", () => {
    const b = part(
      "b.journal",
      "include c.journal\ninclude d.journal\n",
      [leafPart("c.journal")],
      [leafPart("d.journal")],
    );
    const top = part(
      "top.journal",
      "include b.journal\ninclude e.journal\n",
      [b],
      [leafPart("e.journal")],
    );
    expect(parseParts(top).tables.readings.map(({ address }) => address)).toEqual([
      "top.journal",
      "b.journal",
      "c.journal",
      "d.journal",
      "e.journal",
    ]);
  });

  it("shares one frozen include chain among the parts of one include line", () => {
    const top = part("top.journal", "include *.journal\n", [
      { address: "a.journal", text: grocer },
      { address: "b.journal", text: grocer },
    ]);
    const { tables } = parseParts(top);
    const [, first, second] = tables.readings;
    expect(first?.includedFrom).toBe(second?.includedFrom);
    expect(Object.isFrozen(first?.includedFrom)).toBe(true);
    expect(Object.isFrozen(first?.includedFrom[0])).toBe(true);
    expect(Object.isFrozen(tables.readings)).toBe(true);
    expect(Object.isFrozen(tables.readings[0])).toBe(true);
    expect(Object.isFrozen(tables.partSpans)).toBe(true);
    expect(Object.isFrozen(tables.partSpans[0])).toBe(true);
  });
});

describe("a part boundary, as ledger 3.4.1 reads one", () => {
  it("is an entry boundary: a part's first indented line is an orphan line, not a posting above it", () => {
    const top = part(
      "top.journal",
      "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\ninclude a.journal\n",
      [{ address: "a.journal", text: "    Equity:Opening\n" }],
    );
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/orphan-line"]);
    expect(tables.locate(diagnostics[0]?.span.start ?? -1)).toMatchObject({
      address: "a.journal",
      line: 1,
      column: 1,
    });
    expect((tables.transactions[0] as TransactionView).postings).toHaveLength(1);
  });

  it("ends a transaction a part leaves open, so the part after it does not continue it", () => {
    const top = part(
      "top.journal",
      "include a.journal\ninclude b.journal\n",
      [{ address: "a.journal", text: "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD" }],
      [{ address: "b.journal", text: "    Equity:Opening\n" }],
    );
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/orphan-line"]);
    expect(tables.transactions[0]?.postings).toHaveLength(1);
  });

  it("closes a comment block a part leaves open, with a warning, so the lines after the include line are read", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      { address: "a.journal", text: "comment\nhidden\n" },
    ]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: "syntax/unclosed-comment-block",
        message: "This comment block is never closed, so it runs to the end of this part",
      },
    ]);
    expect(tables.locate(diagnostics[0]?.span.start ?? -1)).toMatchObject({
      address: "a.journal",
      line: 1,
    });
    expect(tables.transactions.map(({ payee }) => payee)).toEqual(["Example Grocer"]);
    expect(tables.entries.map(({ kind }) => kind)).toEqual([
      "directive",
      "comment-block",
      "transaction",
    ]);
  });

  it("closes a test block the same way", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      { address: "a.journal", text: "test\nhidden" },
    ]);
    expect(payeesOf(top)).toEqual(["Example Grocer"]);
  });

  it("keeps the journal-end wording for a block left open at the end of the source", () => {
    const top = part("top.journal", "include a.journal\n", [
      { address: "a.journal", text: "comment\nhidden\n" },
    ]);
    expect(parseParts(top).diagnostics.map(({ message }) => message)).toEqual([
      "This comment block is never closed, so it runs to the end of the journal",
    ]);
  });

  it("adds a line ending after a part that lacks one, belonging to no part", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      {
        address: "a.journal",
        text: "2024-01-02 Opening\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening",
      },
    ]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics).toEqual([]);
    expect(tables.transactions.map(({ payee }) => payee)).toEqual(["Opening", "Example Grocer"]);
    const [, partSpan, after] = tables.partSpans;
    expect(partSpan?.end).toBe((after?.start ?? 0) - 1);
    expect(tables.source[partSpan?.end ?? 0]).toBe("\n");
  });

  it("keeps a part's CR on its last line and adds only the LF", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      { address: "a.journal", text: "; note\r" },
    ]);
    const { tables } = parseParts(top);
    expect(tables.source).toBe(`include a.journal\n; note\r\n${grocer}`);
    expect(tables.partSpans[1]).toMatchObject({ start: 18, end: 25 });
  });

  it("adds a line ending after an include line that is the last line of its part, three levels deep", () => {
    const r: Part = {
      address: "r.journal",
      text: "2024-01-02 Deepest\n    Assets:Bank:Checking  2.00 SGD\n    Equity:Opening",
    };
    const q = part("q.journal", "include r.journal", [r]);
    const p = part(
      "p.journal",
      "2024-01-01 Middle\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening\ninclude q.journal",
      [q],
    );
    const top = part("top.journal", "include p.journal", [p]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics).toEqual([]);
    expect(tables.transactions.map(({ payee }) => payee)).toEqual(["Middle", "Deepest"]);
    expect(tables.source).toBe(
      "include p.journal\n2024-01-01 Middle\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening\ninclude q.journal\ninclude r.journal\n2024-01-02 Deepest\n    Assets:Bank:Checking  2.00 SGD\n    Equity:Opening",
    );
  });

  it("reads a byte order mark at a part's start as unexpected text, as at the start of a journal", () => {
    const top = part("top.journal", "include a.journal\n", [
      { address: "a.journal", text: `﻿${grocer}` },
    ]);
    const { tables, diagnostics } = parseParts(top);
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/unexpected-text"]);
    expect(tables.locate(diagnostics[0]?.span.start ?? -1)).toMatchObject({
      address: "a.journal",
      line: 1,
      column: 1,
    });
  });

  it("leaves directives in file order, so state set in a part reaches the lines after it", () => {
    const top = part("top.journal", "include a.journal\nyear 2019\n", [
      { address: "a.journal", text: "apply account Home\nalias Checking=Assets:Bank:Checking\n" },
    ]);
    const { tables } = parseParts(top);
    expect(tables.entries.map((entry) => (entry as DirectiveView).keyword)).toEqual([
      "include",
      "apply",
      "alias",
      "year",
    ]);
  });
});

describe("where a splice reads differently from its part alone", () => {
  it("lets the last entry of a part lacking a final line ending end one past its span, on the added line ending", () => {
    const top = part("top.journal", `include a.journal\n${grocer}`, [
      { address: "a.journal", text: "; note" },
    ]);
    const { tables } = parseParts(top);
    const [, span, next] = tables.partSpans;
    const [, comment] = tables.entries;
    expect(span).toMatchObject({ start: 18, end: 24 });
    expect(comment).toMatchObject({ kind: "comment", start: 18, end: 25 });
    expect(next?.start).toBe(25);
    expect(tables.source.slice(span?.end, comment?.end)).toBe("\n");
  });

  it("reads a part's last line ending in a lone CR as a CRLF, so the CR leaves a payee it ends", () => {
    const shop = "2024-01-01 Shop\r";
    expect(parse(shop).tables.transactions[0]?.payee).toBe("Shop\r");
    const top = part("top.journal", "include a.journal\n; after\n", [
      { address: "a.journal", text: shop },
    ]);
    expect(parseParts(top).tables.transactions[0]?.payee).toBe("Shop");
  });

  it("reads !include and @include as directives, where parse reads them as unexpected text", () => {
    const text = "!include a.journal\n@include\n";
    expect(parse(text).diagnostics.map(({ code }) => code)).toEqual([
      "syntax/unexpected-text",
      "syntax/unexpected-text",
    ]);
    const { tables, diagnostics } = parseParts({ address: undefined, text });
    expect(diagnostics).toEqual([]);
    expect(tables.entries.map((entry) => (entry as DirectiveView).keyword)).toEqual([
      "!include",
      "@include",
    ]);
  });

  it("reports an include line whose path is only a lone CR as having no path", async () => {
    const top: Part = {
      address: "top.journal",
      text: "include \r",
      includes: new Map(),
    };
    expect(readIncludeLines(top.text)[0]?.code).toBe("core/include-without-path");
    expect(await codesOf(parseParts(top).tables)).toEqual(["core/include-without-path"]);
  });
});

describe("what parseParts refuses from the orchestrator", () => {
  it("throws for parts keyed at an offset that is not an include line", () => {
    const top: Part = {
      address: "top.journal",
      text: `${opening}include a.journal\n`,
      includes: new Map([[1, [{ address: "a.journal", text: grocer }]]]),
    };
    expect(() => parseParts(top)).toThrow(
      "parseParts was given parts for offset 1 of top.journal, which is not an include line it may follow",
    );
  });

  it.each([
    ["inside a comment block", "comment\ninclude a.journal\nend comment\n", 8],
    ["with no path", "include\n", 0],
    ["spelled otherwise", "!include a.journal\n", 0],
    ["followed by an indented line", "include a.journal\n    ; note\n", 0],
  ])("throws for an include line %s", (_, text, offset) => {
    const top: Part = {
      address: undefined,
      text,
      includes: new Map([[offset, [{ address: "a.journal", text: grocer }]]]),
    };
    expect(() => parseParts(top)).toThrow(
      `parseParts was given parts for offset ${offset} of an inline part, which is not an include line it may follow`,
    );
  });

  it("throws for a part object that includes itself, rather than reading without end", () => {
    const lines = readIncludeLines("include top.journal\n");
    const includes = new Map<number, Part[]>();
    const top: Part = { address: "top.journal", text: "include top.journal\n", includes };
    includes.set(lines[0]?.span.start ?? -1, [top]);
    expect(() => parseParts(top)).toThrow(
      "parseParts was given a part that includes itself: top.journal",
    );
  });

  it("reads one part object reached twice side by side, which is no cycle", () => {
    const shared = part("b.journal", "include c.journal\n", [
      { address: "c.journal", text: grocer },
    ]);
    const top = part("top.journal", "include b.journal\ninclude b.journal\n", [shared], [shared]);
    expect(payeesOf(top)).toEqual(["Example Grocer", "Example Grocer"]);
  });

  it("reads a journal thousands of parts deep without exhausting the stack", () => {
    let deepest: Part = { address: "p0.journal", text: grocer };
    for (let depth = 1; depth <= 5000; depth += 1) {
      deepest = part(`p${depth}.journal`, `include p${depth - 1}.journal\n`, [deepest]);
    }
    const { tables } = parseParts(deepest);
    expect(tables.readings).toHaveLength(5001);
    expect(tables.locate(tables.transactions[0]?.start ?? -1).includedFrom).toHaveLength(5000);
  });
});

async function codesOf(tables: Parameters<typeof runOne>[0]): Promise<string[]> {
  const result = await runOne(tables);
  return result.diagnostics.map(({ code }) => code);
}

function runOne(tables: ReturnType<typeof parseParts>["tables"]) {
  return createHost({ plugins: [] }).run({
    focus: "main",
    journals: new Map([["main", tables]]),
  });
}

describe("the host and an include line", () => {
  it("reports nothing for an include line it read, which no plugin claims", async () => {
    const top = part("top.journal", "include a.journal\n", [{ address: "a.journal", text: "" }]);
    expect(await codesOf(parseParts(top).tables)).toEqual([]);
  });

  it("reports nothing for an include line the orchestrator did not follow", async () => {
    expect(
      await codesOf(parseParts({ address: undefined, text: "include a.journal\n" }).tables),
    ).toEqual([]);
  });

  it("reports each refused shape once, at the line ledger names", async () => {
    const text = "include\n!include a.journal\n@include\ninclude b.journal\n    ; note\n";
    const { tables, diagnostics } = parseParts({ address: "top.journal", text });
    expect(diagnostics).toEqual([]);
    const result = await runOne(tables);
    expect(
      result.diagnostics.map(({ code, severity, message, span }) => ({
        code,
        severity,
        message,
        text: text.slice(span.start, span.end),
      })),
    ).toEqual([
      {
        code: "core/include-without-path",
        severity: "error",
        message:
          'This include line names no part. Write the path of the part to read after "include".',
        text: "include",
      },
      {
        code: "core/include-other-spelling",
        severity: "error",
        message:
          'ledgerlib reads an include line only when it starts with "include". Write "include" in place of this spelling.',
        text: "!include a.journal",
      },
      {
        code: "core/include-other-spelling",
        severity: "error",
        message:
          'ledgerlib reads an include line only when it starts with "include". Write "include" in place of this spelling.',
        text: "@include",
      },
      {
        code: "core/include-indented-line",
        severity: "error",
        message:
          "An include line takes no indented lines. Remove this line's indentation, or move it under an entry.",
        text: "; note",
      },
    ]);
  });

  it("lets the config set the include rules like any core rule", async () => {
    const { tables } = parseParts({ address: undefined, text: "include\n" });
    const result = await createHost({
      plugins: [],
      rules: { "core/include-without-path": "warning" },
    }).run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(result.diagnostics.map(({ code, severity }) => [code, severity])).toEqual([
      ["core/include-without-path", "warning"],
    ]);
    const off = await createHost({
      plugins: [],
      rules: { "core/include-without-path": "off" },
    }).run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(off.diagnostics).toEqual([]);
  });

  it("gives a plugin's claim of include no include line in a journal parsed with parseParts", async () => {
    const seen: string[] = [];
    const host = createHost({
      plugins: [
        {
          name: "claims",
          requires: [],
          rules: {},
          reports: {},
          directives: {
            include: (directive) => {
              seen.push(directive.argument);
            },
          },
        },
      ],
    });
    await host.run({
      focus: "main",
      journals: new Map([
        ["main", parseParts({ address: undefined, text: "include a.journal\n" }).tables],
      ]),
    });
    expect(seen).toEqual([]);
  });
});

const frontmatter = (rule: string): string => `#ledgerlib rule ${rule} error\n`;

describe("frontmatter in a journal of parts", () => {
  it("is read only from the top part, and another part's lines are not read", async () => {
    const top = part(
      "top.journal",
      `${frontmatter("core/include-without-path")}include a.journal\n`,
      [{ address: "a.journal", text: frontmatter("core/unknown-option") }],
    );
    const result = await createHost({
      plugins: [],
      rules: { "core/include-without-path": "warning" },
    }).run({ focus: "main", journals: new Map([["main", parseParts(top).tables]]) });
    expect(result.diagnostics).toEqual([]);
  });

  it("is not read from another part alone", async () => {
    const top = part("top.journal", "include a.journal\ninclude\n", [
      { address: "a.journal", text: frontmatter("core/include-without-path") },
    ]);
    const result = await createHost({
      plugins: [],
      rules: { "core/include-without-path": "warning" },
    }).run({ focus: "main", journals: new Map([["main", parseParts(top).tables]]) });
    expect(result.diagnostics.map(({ code, severity }) => [code, severity])).toEqual([
      ["core/include-without-path", "warning"],
    ]);
  });

  it("counts a line of the top part after an include line as late", async () => {
    const top = part(
      "top.journal",
      `${frontmatter("core/include-without-path")}include a.journal\n${frontmatter("core/unknown-option")}`,
      [{ address: "a.journal", text: "" }],
    );
    const result = await createHost({ plugins: [] }).run({
      focus: "main",
      journals: new Map([["main", parseParts(top).tables]]),
    });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["core/frontmatter-late-line"]);
  });
});

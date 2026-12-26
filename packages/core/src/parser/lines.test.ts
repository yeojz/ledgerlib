import { describe, expect, it } from "vitest";
import { codesAndTexts, entryKindsOf, readChecked } from "../../test-support/read-checked.js";

const spansOf = (source: string): (readonly [number, number])[] =>
  readChecked(source).tables.entries.map((entry) => [entry.start, entry.end]);

describe("lines", () => {
  it("reads every nonblank line in source order and leaves blank lines between entries", () => {
    const source = "𠀀\r\n \t\r\n\n text \t\nlast";
    const { tables, diagnostics } = readChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid", "invalid", "directive"]);
    expect(spansOf(source)).toEqual([
      [0, 4],
      [9, 17],
      [17, 21],
    ]);
    expect(source.slice(4, 9)).toBe(" \t\r\n\n");
    expect(codesAndTexts(source, diagnostics)).toEqual([
      ["syntax/unexpected-text", "𠀀"],
      ["syntax/orphan-line", " text \t"],
    ]);
  });

  it("reads nothing from empty input and adds no line after a final newline", () => {
    expect(spansOf("")).toEqual([]);
    expect(spansOf("x\n")).toEqual([[0, 2]]);
  });

  it("keeps CRLF-only and whitespace-only EOF lines out of every entry", () => {
    for (const source of ["\r\n", " \t"]) {
      const { tables, diagnostics } = readChecked(source);
      expect(tables.entries).toEqual([]);
      expect(diagnostics).toEqual([]);
    }
  });

  it.each([
    ["end comment\n", { start: 0, end: 11 }],
    ["  x\r\n", { start: 0, end: 3 }],
    [" x", { start: 0, end: 2 }],
  ])("spans nonblank line content in %j", (source, expected) => {
    const { diagnostics } = readChecked(source);
    expect(diagnostics.map((diagnostic) => diagnostic.span)).toEqual([expected]);
  });

  it.each(["\n", "\r\n"])(
    "reports nothing for a newline-only line (%j); blank lines never reach diagnostics",
    (source) => {
      const { tables, diagnostics } = readChecked(source);
      expect(tables.entries).toEqual([]);
      expect(diagnostics).toEqual([]);
    },
  );
});

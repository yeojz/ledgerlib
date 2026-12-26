import { describe, expect, it } from "vitest";
import { createHost } from "../plugin/host.js";
import type { DirectiveView } from "../tables/views.js";
import { parse } from "./parser.js";

// This pins where the core starts: `parse()` reads an include line as a directive like any
// other, and the host reports it as one no plugin claims. The pull request that makes a surface
// follow include lines changes these expectations in the same commit that changes the behaviour.
const transaction =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

function shapeOf(source: string): { entries: string[]; codes: string[] } {
  const { tables, diagnostics } = parse(source);
  return {
    entries: tables.entries.map((entry) =>
      entry.kind === "directive"
        ? `directive ${(entry as DirectiveView).keyword} [${(entry as DirectiveView).argument}]`
        : entry.kind,
    ),
    codes: diagnostics.map(({ code }) => code),
  };
}

describe("an include line before the core splices parts", () => {
  it("is a directive whose argument is the path", () => {
    expect(shapeOf(`${transaction}include parts/2024.journal\n`)).toEqual({
      entries: ["transaction", "directive include [parts/2024.journal]"],
      codes: [],
    });
  });

  it("is a directive with an empty argument when it has no path", () => {
    expect(shapeOf("include\n")).toEqual({ entries: ["directive include []"], codes: [] });
  });

  it("takes an indented line as a line of the directive", () => {
    const { tables, diagnostics } = parse("include a.journal\n    ; note\n");
    expect(diagnostics).toEqual([]);
    expect(tables.entries.map(({ kind }) => kind)).toEqual(["directive"]);
    expect(tables.entries[0]?.text).toBe("include a.journal\n    ; note\n");
  });

  it("is a syntax error when spelled !include or @include", () => {
    expect(shapeOf("!include a.journal\n@include a.journal\n")).toEqual({
      entries: ["invalid", "invalid"],
      codes: ["syntax/unexpected-text", "syntax/unexpected-text"],
    });
  });

  it("is text of a comment block inside one", () => {
    expect(shapeOf("comment\ninclude a.journal\nend comment\n")).toEqual({
      entries: ["comment-block"],
      codes: [],
    });
  });

  it("is a directive no plugin claims, at the include line", async () => {
    const source = `${transaction}\ninclude parts/2024.journal\n`;
    const result = await createHost({ plugins: [] }).run({
      focus: "main",
      journals: new Map([["main", parse(source).tables]]),
    });
    expect(result.diagnostics.map(({ code, message, span }) => ({ code, message, span }))).toEqual([
      {
        code: "core/unclaimed-directive",
        message: 'No plugin claims the directive "include"',
        span: { start: source.indexOf("include"), end: source.length },
      },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { syntaxError, syntaxWarning, type SyntaxRule } from "./syntax-error.js";

const errorRules: readonly [SyntaxRule, string][] = [
  ["unexpected-text", "syntax/unexpected-text"],
  ["invalid-date", "syntax/invalid-date"],
  ["invalid-amount", "syntax/invalid-amount"],
  ["invalid-time", "syntax/invalid-time"],
  ["invalid-commodity", "syntax/invalid-commodity"],
  ["incomplete-price", "syntax/incomplete-price"],
  ["indented-price-line", "syntax/indented-price-line"],
  ["unsupported", "syntax/unsupported"],
  ["missing-price", "syntax/missing-price"],
  ["invalid-cost", "syntax/invalid-cost"],
  ["invalid-lot-note", "syntax/invalid-lot-note"],
  ["duplicate-lot-annotation", "syntax/duplicate-lot-annotation"],
  ["unclosed-lot-annotation", "syntax/unclosed-lot-annotation"],
  ["orphan-line", "syntax/orphan-line"],
  ["unmatched-comment-block-end", "syntax/unmatched-comment-block-end"],
];

describe("syntax diagnostic constructors", () => {
  it.each(errorRules)("creates the exact error diagnostic for %s", (rule, code) => {
    expect(syntaxError(rule, "example message", { start: 2, end: 7 })).toEqual({
      severity: "error",
      code,
      message: "example message",
      span: { start: 2, end: 7 },
    });
  });

  it("creates the exact warning diagnostic", () => {
    expect(
      syntaxWarning("unclosed-comment-block", "example warning", { start: 3, end: 9 }),
    ).toEqual({
      severity: "warning",
      code: "syntax/unclosed-comment-block",
      message: "example warning",
      span: { start: 3, end: 9 },
    });
  });

  it.each([
    ["error", syntaxError],
    ["warning", syntaxWarning],
  ] as const)("copies only the span offsets for a token-shaped %s location", (severity, create) => {
    const location = { start: 4, end: 12, kind: "word", raw: "example" };
    const diagnostic =
      severity === "error"
        ? create("unexpected-text", "example message", location)
        : create("unclosed-comment-block", "example warning", location);

    expect(diagnostic.span).not.toBe(location);
    expect(Object.keys(diagnostic.span)).toEqual(["start", "end"]);

    location.start = 8;
    location.end = 15;
    location.raw = "changed";

    expect(diagnostic.span).toEqual({ start: 4, end: 12 });
  });
});

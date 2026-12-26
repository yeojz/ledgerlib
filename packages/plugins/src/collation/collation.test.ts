import { describe, expect, it } from "vitest";
import { compareCodePoints } from "./collation.js";

// Array-based reference for the differential ordering test.
function compareCodePointArrays(left: string, right: string): -1 | 0 | 1 {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const shared = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < shared; index += 1) {
    const leftPoint = leftPoints[index]?.codePointAt(0) ?? 0;
    const rightPoint = rightPoints[index]?.codePointAt(0) ?? 0;
    if (leftPoint !== rightPoint) {
      return leftPoint < rightPoint ? -1 : 1;
    }
  }
  if (leftPoints.length === rightPoints.length) {
    return 0;
  }
  return leftPoints.length < rightPoints.length ? -1 : 1;
}

describe("compareCodePoints", () => {
  it("returns 0 for equal strings", () => {
    expect(compareCodePoints("Bank", "Bank")).toBe(0);
  });

  it("puts uppercase before lowercase and a prefix before its extension", () => {
    expect(compareCodePoints("USD", "usd")).toBe(-1);
    expect(compareCodePoints("Bank", "Bank Fees")).toBe(-1);
    expect(compareCodePoints("Bank Fees", "Bank")).toBe(1);
  });

  it("orders a fullwidth letter before a mathematical letter, as UTF-8 bytes do", () => {
    // U+FF21 is one UTF-16 unit 0xFF21; U+1D400 starts with surrogate 0xD835, which a unit compare puts first.
    expect(compareCodePoints("Ａ", "\u{1D400}")).toBe(-1);
    expect(compareCodePoints("\u{1D400}", "Ａ")).toBe(1);
  });

  it.each([
    ["", "", 0],
    ["", "a", -1],
    ["a", "", 1],
    ["a😀", "a😀b", -1],
    ["a😀b", "a😀", 1],
    ["\u{1D400}", "\u{1D401}", -1],
    ["\uD83D", "\u{1D400}", -1],
    ["\u{1D400}", "\uD83D", 1],
    ["\uDC00", "a", 1],
    ["\uFFFF", "\u{10000}", -1],
    [`${"common-prefix/".repeat(64)}a`, `${"common-prefix/".repeat(64)}b`, -1],
    [`${"common-prefix/".repeat(64)}b`, `${"common-prefix/".repeat(64)}a`, 1],
  ] as const)("compares %j with %j as %i", (left, right, expected) => {
    expect(compareCodePoints(left, right)).toBe(expected);
  });

  it("matches the reference ordering across UTF-16 and code point boundaries", () => {
    const boundaryUnits = [
      "\u0000",
      "\u007F",
      "\u0080",
      "\uD7FF",
      "\uD800",
      "\uDBFF",
      "\uDC00",
      "\uDFFF",
      "\uE000",
      "\uFFFF",
      "\u{10000}",
      "\u{10FFFF}",
    ];
    const strings = ["", ...boundaryUnits];
    for (const first of boundaryUnits) {
      for (const second of boundaryUnits) {
        strings.push(first + second);
      }
    }

    for (const left of strings) {
      for (const right of strings) {
        expect(compareCodePoints(left, right)).toBe(compareCodePointArrays(left, right));
      }
    }
  });
});

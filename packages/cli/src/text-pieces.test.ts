import { describe, expect, it } from "vitest";
import { pieceEndOf } from "./text-pieces.js";

const high = "\ud83d";
const low = "\ude00";
const pair = `${high}${low}`;

/** The text cut into pieces of at most `length` code units, as the writers cut it. */
function piecesOf(text: string, length: number): string[] {
  const pieces: string[] = [];
  for (let start = 0; start < text.length;) {
    const end = pieceEndOf(text, start, length);
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

function cutsAPair(pieces: readonly string[]): boolean {
  return pieces.some((piece, index) => {
    const next = pieces[index + 1];
    return (
      next !== undefined &&
      /[\ud800-\udbff]$/u.test(piece.slice(-1)) &&
      /^[\udc00-\udfff]/u.test(next.slice(0, 1))
    );
  });
}

describe("pieceEndOf", () => {
  it("ends a piece at its length, or at the end of the text", () => {
    expect(piecesOf("abcdefg", 3)).toEqual(["abc", "def", "g"]);
  });

  it("never cuts a pair, at any length and offset", () => {
    for (let lead = 0; lead < 4; lead += 1) {
      const text = `${"a".repeat(lead)}${pair.repeat(9)}b`;
      for (const length of [1, 2, 3, 4, 5]) {
        const pieces = piecesOf(text, length);
        expect(pieces.join("")).toBe(text);
        expect(cutsAPair(pieces)).toBe(false);
      }
    }
  });

  it("keeps a lone high surrogate, and the pair after it, whole at length 1", () => {
    const text = `${high}${pair}${high}x${low}${pair}`;
    const pieces = piecesOf(text, 1);
    expect(pieces).toEqual([high, pair, high, "x", low, pair]);
  });

  it("does not move the end for a lone high surrogate at the end of a piece", () => {
    expect(pieceEndOf(`ab${high}cd`, 0, 3)).toBe(3);
  });

  it("takes a pair whole when it would start a piece of length 1", () => {
    expect(pieceEndOf(`${pair}x`, 0, 1)).toBe(2);
  });
});

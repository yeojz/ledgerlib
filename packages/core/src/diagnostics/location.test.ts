import { describe, expect, it } from "vitest";
import { locate } from "./location.js";

describe("locate", () => {
  it("places offset 0 at line 1, column 1", () => {
    expect(locate("abc", 0)).toEqual({ line: 1, column: 1 });
  });

  it("counts columns within the first line", () => {
    expect(locate("abc", 2)).toEqual({ line: 1, column: 3 });
  });

  it("starts a new line after LF", () => {
    expect(locate("ab\ncd", 3)).toEqual({ line: 2, column: 1 });
    expect(locate("ab\ncd", 4)).toEqual({ line: 2, column: 2 });
  });

  it("treats CRLF as one line break", () => {
    expect(locate("ab\r\ncd", 4)).toEqual({ line: 2, column: 1 });
    expect(locate("ab\r\ncd\r\nef", 8)).toEqual({ line: 3, column: 1 });
  });

  it("keeps the CR of a CRLF on the line it ends", () => {
    expect(locate("ab\r\ncd", 2)).toEqual({ line: 1, column: 3 });
    expect(locate("ab\r\ncd", 3)).toEqual({ line: 1, column: 4 });
  });

  it("accepts an offset at the end of the source", () => {
    expect(locate("ab\ncd", 5)).toEqual({ line: 2, column: 3 });
    expect(locate("ab\n", 3)).toEqual({ line: 2, column: 1 });
  });

  it("handles an empty source", () => {
    expect(locate("", 0)).toEqual({ line: 1, column: 1 });
  });

  it("counts columns in UTF-16 code units", () => {
    expect(locate("\u{1F600}x", 2)).toEqual({ line: 1, column: 3 });
  });

  it("rejects an offset below zero", () => {
    expect(() => locate("abc", -1)).toThrow(
      new RangeError("Offset -1 is outside the source of length 3."),
    );
  });

  it("rejects an offset past the end", () => {
    expect(() => locate("abc", 4)).toThrow(
      new RangeError("Offset 4 is outside the source of length 3."),
    );
  });
});

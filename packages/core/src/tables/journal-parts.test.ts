import { describe, expect, it } from "vitest";
import { locate } from "../diagnostics/location.js";
import { readIncludeLines } from "../parser/include-lines.js";
import { parseParts, type Part } from "../parser/parse-parts.js";
import { parse } from "../parser/parser.js";

function part(address: string, text: string, ...reads: (readonly Part[])[]): Part {
  const lines = readIncludeLines(text).filter(({ inCommentBlock }) => !inCommentBlock);
  return {
    address,
    text,
    includes: new Map(reads.map((parts, index) => [lines[index]?.span.start ?? -1, parts])),
  };
}

describe("a journal parsed from one text", () => {
  it("has one reading with no address and one span", () => {
    const source = "; note\n2024-01-02 Opening\n";
    const { tables } = parse(source);
    expect(tables.readings).toEqual([
      { address: undefined, includedFrom: [], start: 0, end: source.length },
    ]);
    expect(tables.partSpans).toEqual([
      { reading: 0, start: 0, end: source.length, partStart: 0, line: 1 },
    ]);
  });

  it("locates every offset as the free locate does, with its offset in the part", () => {
    const source = "ab\r\ncd\n\n\u{1F600}x\nlast";
    const { tables } = parse(source);
    for (let offset = 0; offset <= source.length; offset += 1) {
      expect(tables.locate(offset)).toEqual({
        address: undefined,
        ...locate(source, offset),
        includedFrom: [],
        reading: 0,
        partOffset: offset,
        span: 0,
      });
    }
  });

  it("locates offset 0 of an empty text, which has no span", () => {
    const { tables } = parse("");
    expect(tables.partSpans).toEqual([]);
    expect(tables.locate(0)).toEqual({
      address: undefined,
      line: 1,
      column: 1,
      includedFrom: [],
      reading: 0,
      partOffset: 0,
      span: undefined,
    });
  });

  it.each([-1, 4, 1.5, Number.NaN])("refuses the offset %d outside the source", (offset) => {
    expect(() => parse("abc").tables.locate(offset)).toThrow(
      new RangeError(`Offset ${offset} is outside the source of length 3.`),
    );
  });
});

describe("tables.locate in a journal of parts", () => {
  const a = "2024-01-02 Opening\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening";
  const top = part("top.journal", "; top\ninclude a.journal\n; after\n", [
    { address: "a.journal", text: a },
  ]);
  const { tables } = parseParts(top);
  const [first, inPart, after] = tables.partSpans;

  it("splits the journal into the spans of its readings", () => {
    expect(tables.partSpans).toEqual([
      { reading: 0, start: 0, end: 24, partStart: 0, line: 1 },
      { reading: 1, start: 24, end: 24 + a.length, partStart: 0, line: 1 },
      { reading: 0, start: 25 + a.length, end: 33 + a.length, partStart: 24, line: 3 },
    ]);
  });

  it("gives an offset at a span's end to the span that starts there", () => {
    expect(tables.locate(first?.end ?? -1)).toMatchObject({
      address: "a.journal",
      line: 1,
      column: 1,
      partOffset: 0,
      reading: 1,
      includedFrom: [{ address: "top.journal", line: 2, column: 1 }],
    });
  });

  it("answers an offset in the added line ending with the end of the part before it", () => {
    const gap = inPart?.end ?? -1;
    expect(tables.source[gap]).toBe("\n");
    expect(tables.locate(gap)).toEqual({
      address: "a.journal",
      ...locate(a, a.length),
      includedFrom: [{ address: "top.journal", line: 2, column: 1 }],
      reading: 1,
      partOffset: a.length,
      span: 1,
    });
  });

  it("locates the part holding the include line after the part it read", () => {
    expect(tables.locate(after?.start ?? -1)).toEqual({
      address: "top.journal",
      line: 3,
      column: 1,
      includedFrom: [],
      reading: 0,
      partOffset: 24,
      span: 2,
    });
  });

  it("gives the end of the source to the last span", () => {
    expect(tables.locate(tables.source.length)).toMatchObject({
      address: "top.journal",
      line: 4,
      column: 1,
      partOffset: 32,
    });
  });

  it("locates a row of the tables in its part", () => {
    const account = tables.source.indexOf("Equity:Opening");
    expect(tables.locate(tables.transactions[0]?.postings[1]?.start ?? -1)).toMatchObject({
      address: "a.journal",
      line: 3,
      column: 1,
    });
    expect(tables.locate(account)).toMatchObject({ address: "a.journal", line: 3, column: 5 });
  });
});

describe("tables.splicedOffsetOf, the inverse of locate", () => {
  const a = "2024-01-02 Opening\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening";
  const top = part(
    "top.journal",
    "; top\ninclude a.journal\ninclude e.journal\n; after\n",
    [{ address: "a.journal", text: a }],
    [{ address: "e.journal", text: "" }],
  );
  const { tables } = parseParts(top);
  const texts = [top.text, a, ""];

  it("finds every offset of every reading where locate finds it again", () => {
    for (const [reading, text] of texts.entries()) {
      for (let partOffset = 0; partOffset < text.length; partOffset += 1) {
        const offset = tables.splicedOffsetOf(reading, partOffset);
        expect(tables.source[offset]).toBe(text[partOffset]);
        expect(tables.locate(offset)).toMatchObject({ reading, partOffset });
      }
    }
  });

  it("gives an include line's end the start of the span after the parts it read", () => {
    const afterLine = top.text.indexOf("; after");
    const afterA = top.text.indexOf("include e.journal");
    expect(tables.partSpans.map(({ reading, partStart }) => [reading, partStart])).toEqual([
      [0, 0],
      [1, 0],
      [0, afterA],
      [0, afterLine],
    ]);
    expect(tables.splicedOffsetOf(0, afterA)).toBe(tables.partSpans[2]?.start);
    expect(tables.splicedOffsetOf(0, afterLine)).toBe(tables.partSpans[3]?.start);
  });

  it("gives a part's end its last span's end, before any added line ending", () => {
    expect(tables.splicedOffsetOf(1, a.length)).toBe(tables.partSpans[1]?.end);
    expect(tables.locate(tables.splicedOffsetOf(1, a.length))).toMatchObject({
      reading: 1,
      partOffset: a.length,
    });
    expect(tables.splicedOffsetOf(0, top.text.length)).toBe(tables.source.length);
  });

  it("gives offset 0 of an empty part where its reading sits", () => {
    expect(tables.splicedOffsetOf(2, 0)).toBe(tables.readings[2]?.start);
  });

  it.each([
    [0, -1],
    [1, a.length + 1],
    [2, 1],
    [3, 0],
    [-1, 0],
    [0, 0.5],
  ])("refuses reading %d, offset %d, outside the journal's parts", (reading, partOffset) => {
    expect(() => tables.splicedOffsetOf(reading, partOffset)).toThrow(RangeError);
  });

  it("answers the span with every location", () => {
    for (const [index, span] of tables.partSpans.entries()) {
      expect(tables.locate(span.start).span).toBe(index);
    }
  });
});

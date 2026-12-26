import { describe, expect, it } from "vitest";
import {
  displayWidth,
  keepLeadingColumns,
  keepTrailingColumns,
  padEndToWidth,
  padStartToWidth,
} from "./text-width.js";

describe("displayWidth", () => {
  it.each([
    ["empty text", "", 0],
    ["ASCII", "Checking", 8],
    ["CJK ideographs", "漢字", 4],
    ["Hangul syllables", "한글", 4],
    ["Katakana", "カナ", 4],
    ["fullwidth letter", "Ａ", 2],
    ["supplementary ideograph", "\u{20000}", 2],
    ["tertiary ideograph plane", "\u{30000}", 2],
    ["combining acute accent after e", "é", 1],
    ["emoji in the pictographs block is one column", "\u{1F600}", 1],
    ["left angle bracket U+2329 is wide", "\u{2329}", 2],
    ["presentation form U+FE10 is wide", "\u{FE10}", 2],
    ["hexagram U+4DC0 is wide", "\u{4DC0}", 2],
    ["ideographic half fill space U+303F is narrow", "\u{303F}", 1],
    ["Hangul jungseong filler U+1160 is zero", "\u{1160}", 0],
    ["zero width space U+200B is zero", "\u{200B}", 0],
    ["kana voiced mark U+3099 is zero though inside a wide range", "\u{3099}", 0],
    ["spacing mark U+0903 is one", "\u{0903}", 1],
    ["soft hyphen U+00AD is one", "\u{00AD}", 1],
    ["mixed ASCII and CJK", "A漢B", 4],
    ["tab is one column", "\t", 1],
    ["NUL is one column", "\u0000", 1],
    ["newline is one column", "a\nb", 3],
    ["DEL is one column", "\u007F", 1],
    ["C1 control U+0085 is one column", "\u0085", 1],
    ["printable ASCII range", " ~!0Az", 6],
    ["combining acute accent alone is zero", "\u0301", 0],
    ["enclosing circle U+20DD is zero", "\u20DD", 0],
    ["Hangul medial jamo U+1161 is zero", "\u1161", 0],
    ["Hangul choseong is two", "\u1100", 2],
    ["fullwidth form U+FF21 mixed with ASCII", "xＡy", 4],
    ["astral wide after astral narrow", "\u{1F600}\u{20000}", 3],
    ["decomposed Hangul syllable", "\u1112\u1161\u11AB", 2],
    ["astral tag character U+E0001 is zero", "\u{E0001}", 0],
    ["astral variation selector U+E0100 is zero", "x\u{E0100}", 1],
    ["lone high surrogate is one", "\uD835", 1],
    ["lone low surrogate before ASCII is two", "\uDC00x", 2],
  ])("measures %s", (_label, text, width) => {
    expect(displayWidth(text)).toBe(width);
  });
});

describe("padEndToWidth", () => {
  it.each([
    ["ASCII", "abc", 6, "abc   "],
    ["CJK counts two columns per character", "漢字", 6, "漢字  "],
    ["combining sequence counts one column", "é", 3, "é  "],
    ["emoji counts one column", "\u{1F600}", 3, "\u{1F600}  "],
    ["tab counts one column", "a\tb", 5, "a\tb  "],
    ["zero-width characters add no padding", "a\u200Bb", 4, "a\u200Bb  "],
    ["mixed wide and narrow", "a漢\u0301b", 6, "a漢\u0301b  "],
    ["exact width is unchanged", "abc", 3, "abc"],
    ["wider text is never cut", "abcdef", 3, "abcdef"],
  ])("pads %s", (_label, text, width, expected) => {
    expect(padEndToWidth(text, width)).toBe(expected);
  });
});

describe("padStartToWidth", () => {
  it.each([
    ["ASCII", "abc", 6, "   abc"],
    ["CJK counts two columns per character", "漢字", 6, "  漢字"],
    ["mixed wide and narrow", "a漢\u0301b", 6, "  a漢\u0301b"],
    ["empty text", "", 2, "  "],
    ["wider text is never cut", "abcdef", 3, "abcdef"],
  ])("pads %s", (_label, text, width, expected) => {
    expect(padStartToWidth(text, width)).toBe(expected);
  });
});

describe("keepLeadingColumns", () => {
  it.each([
    ["ASCII prefix", "abcdef", 3, "abc"],
    ["shorter text is padded with dots", "ab", 5, "ab..."],
    ["a wide character that does not fit becomes a dot", "漢字漢", 5, "漢字."],
    ["a mark after the last fitting character is dropped", "éé", 1, "e"],
    ["marks inside the limit are kept", "éé", 2, "ée"],
  ])("keeps %s", (_label, text, columns, expected) => {
    expect(keepLeadingColumns(text, columns)).toBe(expected);
  });
});

describe("keepTrailingColumns", () => {
  it.each([
    ["ASCII suffix", "abcdef", 3, "def"],
    ["shorter text is padded with dots", "ab", 5, "...ab"],
    ["a wide character that does not fit becomes a dot", "漢字漢", 5, ".字漢"],
    ["a mark at the limit is still kept", "eéa", 2, "éa"],
  ])("keeps %s", (_label, text, columns, expected) => {
    expect(keepTrailingColumns(text, columns)).toBe(expected);
  });
});

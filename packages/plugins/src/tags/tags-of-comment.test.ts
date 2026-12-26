import { parse } from "@ledgerlib/core";
import type { CommentView, TransactionView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { tagsOfComment } from "./tags-of-comment.js";

function transactionOf(source: string): TransactionView {
  const [entry] = parse(source).tables.transactions;
  if (entry === undefined) {
    throw new Error("the source has no transaction");
  }
  return entry;
}

function onlyComment(note: string): CommentView {
  const [comment] = transactionOf(`2024-01-01 Example Grocer\n    ; ${note}\n`).comments;
  if (comment === undefined) {
    throw new Error("the transaction has no comment");
  }
  return comment;
}

const readNote = (note: string) =>
  tagsOfComment(onlyComment(note)).map(({ key, form, value }) => ({ key, form, value }));

describe("a comment that starts with a key", () => {
  it("reads Key: value as a value tag", () => {
    expect(readNote("trip: market")).toEqual([{ key: "trip", form: "value", value: "market" }]);
  });

  it("trims the value and keeps its inner spacing", () => {
    expect(readNote("trip:    big   market   ")).toEqual([
      { key: "trip", form: "value", value: "big   market" },
    ]);
  });

  it("runs the value to the end of the comment, so a colon tag inside it is no tag", () => {
    expect(readNote("trip: market :food:")).toEqual([
      { key: "trip", form: "value", value: "market :food:" },
    ]);
  });

  it("reads Key:: with a quoted value as a typed tag whose value is the quoted text", () => {
    expect(readNote('trip:: "market"')).toEqual([{ key: "trip", form: "typed", value: "market" }]);
  });

  it("reads Key:: with any other value as an expression tag kept as written", () => {
    expect(readNote('trip:: "a" + "b"')).toEqual([
      { key: "trip", form: "expression", value: '"a" + "b"' },
    ]);
  });

  it("reads a bare Key: as a flag", () => {
    expect(readNote("trip:")).toEqual([{ key: "trip", form: "flag", value: "" }]);
  });

  it("reads a bare Key:: as a flag", () => {
    expect(readNote("trip::")).toEqual([{ key: "trip", form: "flag", value: "" }]);
  });

  it("returns the key as written", () => {
    expect(readNote("Trip: market")).toEqual([{ key: "Trip", form: "value", value: "market" }]);
  });

  it("gives no tag for a colon not followed by whitespace", () => {
    expect(readNote("trip:market")).toEqual([]);
  });
});

describe("colon groups", () => {
  it("reads :trip: as a flag", () => {
    expect(readNote(":trip:")).toEqual([{ key: "trip", form: "flag", value: "" }]);
  });

  it("reads :trip:food: as two flags", () => {
    expect(readNote(":trip:food:")).toEqual([
      { key: "trip", form: "flag", value: "" },
      { key: "food", form: "flag", value: "" },
    ]);
  });

  it("finds a group anywhere in the comment", () => {
    expect(readNote("note :trip: more")).toEqual([{ key: "trip", form: "flag", value: "" }]);
  });

  it("reads only the first group, as ledger does", () => {
    expect(readNote(":trip: and :food:")).toEqual([{ key: "trip", form: "flag", value: "" }]);
    expect(readNote(":a: :b:")).toEqual([{ key: "a", form: "flag", value: "" }]);
    expect(readNote("x :a: y :b:")).toEqual([{ key: "a", form: "flag", value: "" }]);
  });

  it("skips a word that does not close with a colon, so :trip:, is not a group", () => {
    expect(readNote(":trip:, :food:").map((tag) => tag.key)).toEqual(["food"]);
    expect(readNote(":a:b :c:").map((tag) => tag.key)).toEqual(["c"]);
  });

  it("lets an empty group such as :: use up the first group", () => {
    expect(readNote(":: :a:")).toEqual([]);
  });

  it("splits one group into several flags", () => {
    expect(readNote(":a:b: :c:").map((tag) => tag.key)).toEqual(["a", "b"]);
  });

  it("separates words on a tab", () => {
    expect(readNote("\t:a:").map((tag) => tag.key)).toEqual(["a"]);
  });

  it("does not separate words on a no-break space or an em-space, so a is no tag", () => {
    expect(readNote("x\u00a0:a:").map((tag) => tag.key)).toEqual(["x\u00a0:a"]);
    expect(readNote("x\u2003:a:").map((tag) => tag.key)).toEqual(["x\u2003:a"]);
  });

  it("gives no tag for Key: that is not at the start", () => {
    expect(readNote("note trip: market")).toEqual([]);
  });

  it.each([
    [":trip::food:", ["trip", "food"]],
    ["::trip:", ["trip"]],
  ])("skips the empty segments of %j, as ledger does", (note, keys) => {
    expect(readNote(note).map((tag) => tag.key)).toEqual(keys);
  });

  it.each(["::", ":::", ":a:b", ":a b:"])("gives no tag for %j", (note) => {
    expect(readNote(note)).toEqual([]);
  });
});

describe("a value tag", () => {
  it.each(["trip: market", "trip:    big   market   ", "Trip: a: b", "trip:value: more"])(
    "is the core's metadata for %j, key, value and span",
    (note) => {
      const comment = onlyComment(note);
      expect(tagsOfComment(comment)).toEqual([{ ...comment.metadata, form: "value" }]);
    },
  );
});

describe("a flag with a colon in its key", () => {
  it("keeps the colon inside the key", () => {
    expect(readNote("a:b:")).toEqual([{ key: "a:b", form: "flag", value: "" }]);
  });
});

describe("a typed tag", () => {
  it("ends the key at the first :: before whitespace", () => {
    expect(readNote('a::b:: "x"')).toEqual([{ key: "a::b", form: "typed", value: "x" }]);
  });

  it.each([
    ['"market"', "market"],
    ["'market'", "market"],
    ['"  big market  "', "  big market  "],
    ["'it\"s'", 'it"s'],
    ['"it\'s"', "it's"],
    ['"a\\"b"', 'a"b'],
    ["'a\\'b'", "a'b"],
    ['"a\\\\b"', "a\\b"],
    ['"a\\bb"', "a\bb"],
    ['"a\\fb"', "a\fb"],
    ['"a\\nb"', "a\nb"],
    ['"a\\rb"', "a\rb"],
    ['"a\\tb"', "a\tb"],
    ['"a\\vb"', "a\vb"],
    ['"a\\qb"', "aqb"],
    ['"a\\0b"', "a0b"],
    ['""', ""],
  ])("reads the quoted value %s as %j, as ledger does", (expression, value) => {
    expect(readNote(`trip:: ${expression}`)).toEqual([{ key: "trip", form: "typed", value }]);
  });

  it.each([
    "market",
    "42",
    "4.50",
    "[2026-01-01]",
    '"a" + "b"',
    '("a")',
    '"abc" x',
    '"a";x',
    '"a" "b"',
    '"abc',
    '"a\\"',
    "'abc\"",
  ])("keeps %s as an expression tag, as written", (expression) => {
    expect(readNote(`trip:: ${expression}`)).toEqual([
      { key: "trip", form: "expression", value: expression },
    ]);
  });

  it("gives no tag for a key that ends with a colon", () => {
    expect(readNote("a::: x")).toEqual([]);
  });
});

const spanText = (source: string, comment: CommentView) =>
  tagsOfComment(comment).map(({ span }) => source.slice(span.start, span.end));

describe("spans", () => {
  it("covers the key to the end of the comment for a value tag", () => {
    const source = "2024-01-01 Example Grocer\n    ;   trip: market  \n";
    const [comment] = transactionOf(source).comments;
    expect(comment && spanText(source, comment)).toEqual(["trip: market"]);
  });

  it("covers the bare key for a flag", () => {
    const source = "2024-01-01 Example Grocer\n    ; trip:\n";
    const [comment] = transactionOf(source).comments;
    expect(comment && spanText(source, comment)).toEqual(["trip:"]);
  });

  it("covers each :name: part of a colon group", () => {
    const source = "2024-01-01 Example Grocer\n    ; note :trip:food: more :late:\n";
    const [comment] = transactionOf(source).comments;
    expect(comment && spanText(source, comment)).toEqual([":trip:", ":food:"]);
  });

  it("counts UTF-16 offsets after a supplementary-plane character", () => {
    const source = "2024-01-01 Example Grocer\n    ; \u{20000} :trip:\n";
    const [comment] = transactionOf(source).comments;
    expect(comment && spanText(source, comment)).toEqual([":trip:"]);
  });

  it("stays exact in a CRLF journal", () => {
    const source = "2024-01-01 Example Grocer\r\n    ; trip: market\r\n    ; :food:\r\n";
    const comments = transactionOf(source).comments;
    expect(comments.flatMap((comment) => spanText(source, comment))).toEqual([
      "trip: market",
      ":food:",
    ]);
    expect(comments.flatMap((comment) => tagsOfComment(comment).map((tag) => tag.value))).toEqual([
      "market",
      "",
    ]);
  });

  it("reads a posting comment", () => {
    const source =
      "2024-01-01 Example Grocer\n    Expenses:Food  10\n    ; trip: market\n    Assets:Bank:Checking\n";
    const [comment] = transactionOf(source).postings[0]?.comments ?? [];
    expect(comment && spanText(source, comment)).toEqual(["trip: market"]);
  });
});

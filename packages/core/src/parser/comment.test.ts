import { describe, expect, it } from "vitest";
import type { CommentView } from "../tables/views.js";
import {
  entryKindsOf,
  firstEntry,
  onlyTransaction,
  readChecked,
} from "../../test-support/read-checked.js";

const HEADER = "2024-01-05 Shop\n";

/**
 * The comment `source` holds, read from a journal: an unindented comment is a comment entry,
 * and an indented one is a comment line of a transaction, so its offsets move by `HEADER`.
 */
function placedCommentOf(source: string): { comment: CommentView; offset: number } {
  if (source.startsWith(" ")) {
    const [comment] = onlyTransaction(readChecked(HEADER + source).tables).comments;
    if (comment === undefined) {
      throw new Error("no comment line");
    }
    return { comment, offset: HEADER.length };
  }
  const entry = firstEntry(readChecked(source).tables);
  if (entry.kind !== "comment") {
    throw new Error(`expected a comment, got ${entry.kind}`);
  }
  return { comment: entry, offset: 0 };
}

const commentOf = (source: string): CommentView => placedCommentOf(source).comment;

describe("comment fields", () => {
  it("takes the marker and the trimmed body", () => {
    const comment = commentOf(";   weekly shop  ");
    expect(comment.marker).toBe(";");
    expect(comment.body).toBe("weekly shop");
    expect(comment.metadata).toBeUndefined();
  });

  it("covers the newline of a comment entry", () => {
    const comment = commentOf("# top\r\n");
    expect(comment.text).toBe("# top\r\n");
    expect(comment.marker).toBe("#");
    expect(comment.body).toBe("top");
  });

  it("reads Key: Value metadata with its span", () => {
    const source = "  ;  receipt: R-100";
    const { comment, offset } = placedCommentOf(source);
    expect(comment.metadata).toEqual({
      key: "receipt",
      value: "R-100",
      span: { start: offset + 5, end: offset + 19 },
    });
    expect(source.slice(5, 19)).toBe("receipt: R-100");
  });

  it("keeps colons inside the value", () => {
    expect(commentOf("; link: https://example.com/a").metadata?.value).toBe(
      "https://example.com/a",
    );
  });

  it.each([
    "; :TAG:",
    "; :TAG1:TAG2:",
    "; key:value",
    "; key::value",
    "; Key:: v",
    "; two words: value",
    "; plain remark",
  ])("treats %s as a plain comment", (source) => {
    expect(commentOf(source).metadata).toBeUndefined();
  });
});

describe("comment fields on ledger's whitespace and key boundary", () => {
  it.each([
    ["a no-break space", "trip:\u00a0market"],
    ["an em space", "trip:\u2003market"],
  ])("does not read %s as a separator", (_name, body) => {
    expect(commentOf(`; ${body}`).metadata).toBeUndefined();
  });

  it("keeps a no-break space inside a key, as ledger does", () => {
    expect(commentOf("; trip\u00a0x: market").metadata).toMatchObject({ key: "trip\u00a0x" });
  });

  it("keeps a trailing no-break space in the value and the body", () => {
    const { comment, offset } = placedCommentOf("; UUID: cccc-1\u00a0");
    expect(comment.metadata?.value).toBe("cccc-1\u00a0");
    expect(comment.body).toBe("UUID: cccc-1\u00a0");
    expect(comment.metadata?.span).toEqual({
      start: offset + 2,
      end: offset + 2 + comment.body.length,
    });
  });

  it("keeps a leading no-break space out of the trim", () => {
    expect(commentOf(";\u00a0note").body).toBe("\u00a0note");
  });

  it("separates on a tab and trims every ASCII whitespace character", () => {
    expect(commentOf("; trip:\tmarket \t").metadata?.value).toBe("market");
  });

  it.each([
    ["trip:value: more", "trip:value", "more"],
    ["a:b: c", "a:b", "c"],
    ["x:a: :b:", "x:a", ":b:"],
  ])("ends the key of %s at the first colon followed by whitespace", (body, key, value) => {
    expect(commentOf(`; ${body}`).metadata).toMatchObject({ key, value });
  });

  it("keeps the span from the key to the end for a colon-in-key", () => {
    const source = "  ;  trip:value: more";
    const { comment, offset } = placedCommentOf(source);
    expect(comment.metadata?.span).toEqual({ start: offset + 5, end: offset + 21 });
    expect(source.slice(5, 21)).toBe("trip:value: more");
  });

  it.each(["x:a:: 3", ": value", "a:b:", ":trip: and :food:", ":a:b: c"])(
    "treats %s as a plain comment",
    (body) => {
      expect(commentOf(`; ${body}`).metadata).toBeUndefined();
    },
  );
});

describe("comment fields on a key with no value", () => {
  it("deliberately keeps `; K:` a plain comment, although ledger sets the tag", () => {
    expect(commentOf("; K:").metadata).toBeUndefined();
  });
});

describe("comment lines in an entry", () => {
  it("reads a comment line as one comment and keeps the line around it", () => {
    const source = `${HEADER}  ; a: b\n`;
    const transaction = onlyTransaction(readChecked(source).tables);
    expect(transaction.comments).toHaveLength(1);
    const [comment] = transaction.comments;
    expect(comment?.text).toBe("; a: b");
    expect(comment?.start).toBe(source.indexOf(";"));
    expect(comment?.metadata).toMatchObject({ key: "a", value: "b" });
    expect(transaction.text).toBe(source);
  });
});

describe("comments after other text on a line", () => {
  it("reads the comment after a directive's keyword and leaves the keyword alone", () => {
    const source = "A ; note\n";
    const entry = firstEntry(readChecked(source).tables);
    if (entry.kind !== "directive") {
      throw new Error(`expected a directive, got ${entry.kind}`);
    }
    expect(entry.keyword).toBe("A");
    expect(entry.argument).toBe("");
    expect(entry.comments.map((comment) => comment.body)).toEqual(["note"]);
    expect(entry.comments[0]?.start).toBe(source.indexOf(";"));
    expect(entry.text).toBe(source);
  });

  it("reads each comment line under a directive as its own comment", () => {
    const source = "account Assets:Cash\n  ; first\n  ; second\n";
    const entry = firstEntry(readChecked(source).tables);
    if (entry.kind !== "directive") {
      throw new Error(`expected a directive, got ${entry.kind}`);
    }
    expect(entry.comments.map((comment) => [comment.body, comment.text])).toEqual([
      ["first", "; first"],
      ["second", "; second"],
    ]);
    expect(entry.comments[1]?.start).toBe(source.lastIndexOf(";"));
    expect(entry.body).toEqual([]);
  });

  it("reads a comment-only journal as comment entries with nothing between them", () => {
    const source = "; remark\n# other\n";
    const { tables, diagnostics } = readChecked(source);
    expect(diagnostics).toEqual([]);
    expect(entryKindsOf(tables)).toEqual(["comment", "comment"]);
    expect(tables.entries.map((entry) => entry.text)).toEqual(["; remark\n", "# other\n"]);
  });
});

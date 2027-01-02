import type { Metadata, Span } from "@ledgerlib/core";

/** `value` is `Key: value`, `typed` is `Key:: "value"` with the quoted text as its value, `expression` is `Key::` with any other value (ledger's value expression, kept as written), `flag` has no value: `:Key:` or a bare `Key:`. */
export type TagForm = "value" | "typed" | "expression" | "flag";

/** What reading tags needs of a comment: the part of a comment view it reads. */
export type TaggedComment = {
  readonly start: number;
  readonly text: string;
  readonly marker: string;
  readonly body: string;
  readonly metadata?: Metadata | undefined;
};

export type Tag = {
  readonly key: string;
  readonly form: TagForm;
  readonly value: string;
  readonly span: Span;
};

const colonCode = 58;
const backslashCode = 92;

const escapedCharacters: Readonly<Record<string, string>> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

// ledger separates on ASCII whitespace only, so a no-break space belongs to a word.
function isWhitespace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13);
}

function indexOfWhitespace(text: string, from: number): number {
  let index = from;
  while (index < text.length && !isWhitespace(text.charCodeAt(index))) {
    index += 1;
  }
  return index;
}

/** The text without the ASCII whitespace at its ends, which is all ledger trims. */
export function trimWhitespace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isWhitespace(text.charCodeAt(start))) {
    start += 1;
  }
  while (end > start && isWhitespace(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  return text.slice(start, end);
}

// ledger turns these escapes into control characters and reads any other escaped character as itself.
// A quoted string followed by anything but whitespace is a longer expression ledger may read differently, so it is not read.
function readQuotedString(expression: string): string | undefined {
  const quote = expression[0];
  if (quote !== '"' && quote !== "'") {
    return undefined;
  }
  let text = "";
  let index = 1;
  while (index < expression.length) {
    const character = expression[index];
    if (character === quote) {
      return index === expression.length - 1 ? text : undefined;
    }
    if (expression.charCodeAt(index) === backslashCode) {
      index += 1;
      const escaped = expression[index];
      if (escaped === undefined) {
        return undefined;
      }
      text += escapedCharacters[escaped] ?? escaped;
    } else {
      text += character;
    }
    index += 1;
  }
  return undefined;
}

function readTypedTag(key: string, expression: string, span: Span): Tag {
  const quoted = readQuotedString(expression);
  return quoted === undefined
    ? { key, form: "expression", value: expression, span }
    : { key, form: "typed", value: quoted, span };
}

function isKey(key: string): boolean {
  return key !== "" && key.charCodeAt(key.length - 1) !== colonCode;
}

// The core reads `Key: value`; this reads the other leading forms. The key is the first word, minus its closing `::` or `:`.
function readLeadingKey(body: string, span: Span): Tag | undefined {
  const wordEnd = indexOfWhitespace(body, 0);
  const word = body.slice(0, wordEnd);
  if (word.charCodeAt(0) === colonCode) {
    return undefined;
  }
  const hasMore = wordEnd < body.length;
  if (word.endsWith("::")) {
    const key = word.slice(0, -2);
    if (!isKey(key)) {
      return undefined;
    }
    return hasMore
      ? readTypedTag(key, trimWhitespace(body.slice(wordEnd)), span)
      : { key, form: "flag", value: "", span };
  }
  const key = word.slice(0, -1);
  return !hasMore && word.endsWith(":") && isKey(key)
    ? { key, form: "flag", value: "", span }
    : undefined;
}

// ledger skips the empty segments of a group, so `:a::b:` gives a and b.
function readColonGroup(body: string, bodyStart: number, start: number, end: number): Tag[] {
  const tags: Tag[] = [];
  let segmentStart = start + 1;
  while (segmentStart < end) {
    const segmentEnd = body.indexOf(":", segmentStart);
    if (segmentEnd === segmentStart) {
      segmentStart += 1;
      continue;
    }
    tags.push({
      key: body.slice(segmentStart, segmentEnd),
      form: "flag",
      value: "",
      span: { start: bodyStart + segmentStart - 1, end: bodyStart + segmentEnd + 1 },
    });
    segmentStart = segmentEnd + 1;
  }
  return tags;
}

// Only the first word that opens and closes with a colon is a group; later ones are plain text.
function readFirstColonGroup(body: string, bodyStart: number): Tag[] {
  let wordStart = 0;
  while (wordStart < body.length) {
    if (isWhitespace(body.charCodeAt(wordStart))) {
      wordStart += 1;
      continue;
    }
    const wordEnd = indexOfWhitespace(body, wordStart);
    if (
      wordEnd - wordStart >= 2 &&
      body.charCodeAt(wordStart) === colonCode &&
      body.charCodeAt(wordEnd - 1) === colonCode
    ) {
      return readColonGroup(body, bodyStart, wordStart, wordEnd - 1);
    }
    wordStart = wordEnd;
  }
  return [];
}

function bodyStartOf(comment: TaggedComment): number {
  let start = comment.start + comment.marker.length;
  while (isWhitespace(comment.text.charCodeAt(start - comment.start))) {
    start += 1;
  }
  return start;
}

export function tagsOfComment(comment: TaggedComment): readonly Tag[] {
  if (comment.metadata !== undefined) {
    const { key, value, span } = comment.metadata;
    return [{ key, form: "value", value, span }];
  }
  const bodyStart = bodyStartOf(comment);
  const span = { start: bodyStart, end: bodyStart + comment.body.length };
  const leading = readLeadingKey(comment.body, span);
  return leading === undefined ? readFirstColonGroup(comment.body, bodyStart) : [leading];
}

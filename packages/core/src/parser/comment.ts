import type { Span } from "../diagnostics/span.js";

/** A `Key: Value` pair read from a comment. */
export type Metadata = {
  readonly key: string;
  readonly value: string;
  readonly span: Span;
};

// Ledger separates on ASCII whitespace only, so a no-break space stays part of a key or value.
function isAsciiWhitespaceCode(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13);
}

/** The first offset from `from` to `to` in `text` that is not ASCII whitespace, or `to`. */
function skipAsciiWhitespace(text: string, from: number, to: number): number {
  let at = from;
  while (at < to && isAsciiWhitespaceCode(text.charCodeAt(at))) {
    at += 1;
  }
  return at;
}

/** The offset just past the last character from `from` to `to` in `text` that is not ASCII whitespace, or `from`. */
function trimAsciiEnd(text: string, from: number, to: number): number {
  let end = to;
  while (end > from && isAsciiWhitespaceCode(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  return end;
}

const colonCode = 58;

/**
 * The first colon followed by whitespace ends the key. A key holds no whitespace and neither
 * starts nor ends with a colon, because `:a:b:` groups and `a:: v` are tags, not metadata.
 * The body is `text` from `from` to `to`; the answer is an offset in `text`, or -1.
 */
function keyEnd(text: string, from: number, to: number): number {
  for (let at = from; at < to; at += 1) {
    const code = text.charCodeAt(at);
    if (isAsciiWhitespaceCode(code)) {
      return -1;
    }
    if (code === colonCode && at + 1 < to && isAsciiWhitespaceCode(text.charCodeAt(at + 1))) {
      return at > from &&
        text.charCodeAt(from) !== colonCode &&
        text.charCodeAt(at - 1) !== colonCode
        ? at
        : -1;
    }
  }
  return -1;
}

/**
 * The metadata of a comment whose trimmed body is `text` from `from` to `to`, with its span
 * moved by `offset` into the source. Read straight from offsets, so the parser and a hot pass
 * over a journal's rows read a comment by one rule.
 */
export function metadataIn(
  text: string,
  from: number,
  to: number,
  offset: number,
): Metadata | undefined {
  const colon = keyEnd(text, from, to);
  if (colon < 0) {
    return undefined;
  }
  return {
    key: text.slice(from, colon),
    value: text.slice(skipAsciiWhitespace(text, colon + 1, to), to),
    span: { start: from + offset, end: to + offset },
  };
}

/** The trimmed body of a comment token whose text runs from `from` to `to` in `text`, marker included. */
export function commentBodyIn(
  text: string,
  from: number,
  to: number,
): { readonly from: number; readonly to: number } {
  const bodyFrom = skipAsciiWhitespace(text, Math.min(from + 1, to), to);
  return { from: bodyFrom, to: trimAsciiEnd(text, bodyFrom, to) };
}

export type CommentFields = {
  readonly marker: string;
  readonly body: string;
  readonly metadata: Metadata | undefined;
};

/** The fields of a comment token with this text, starting at `start` in the source. */
export function commentFields(text: string, start: number): CommentFields {
  // A comment that opens a file may follow a byte order mark, which is not its marker.
  const from = text.startsWith("\uFEFF") ? 1 : 0;
  const body = commentBodyIn(text, from, text.length);
  return {
    marker: text.slice(from, from + 1),
    body: text.slice(body.from, body.to),
    metadata: metadataIn(text, body.from, body.to, start),
  };
}

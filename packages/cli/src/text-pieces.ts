function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Where a piece of `text` that starts at `start` ends: `length` code units on, or the end of the
 * text, moved so that it never falls inside a surrogate pair. A pair cut in two would be encoded as
 * two replacement characters and escaped as two lone surrogates. A pair that would be cut is left
 * for the next piece, or taken whole when it is all the piece would hold; a lone surrogate is not a
 * pair, so the end stays where it is.
 */
export function pieceEndOf(text: string, start: number, length: number): number {
  const end = Math.min(start + length, text.length);
  if (
    end < text.length &&
    isHighSurrogate(text.charCodeAt(end - 1)) &&
    isLowSurrogate(text.charCodeAt(end))
  ) {
    return end - 1 > start ? end - 1 : end + 1;
  }
  return end;
}

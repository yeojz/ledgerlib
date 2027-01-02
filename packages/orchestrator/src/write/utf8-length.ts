function utf8Width(code: number): number {
  if (code < 0x80) {
    return 1;
  }
  if (code < 0x800) {
    return 2;
  }
  return code < 0x10000 ? 3 : 4;
}

/** How many bytes the text takes as UTF-8, which is what ledger counts. */
export function utf8Length(text: string): number {
  let length = 0;
  for (const character of text) {
    length += utf8Width(character.codePointAt(0) ?? 0);
  }
  return length;
}

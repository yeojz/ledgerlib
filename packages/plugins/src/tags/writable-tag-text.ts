const tab = 0x09;
const notAsciiWhitespace = /[^ \t-\r]/;

// ledger ends a key at the first colon before a space, so a key with either in the wrong place is read as a note or as another form of tag.
// Only ASCII whitespace counts: a no-break space is part of a key, in ledger and in the journal's rows alike.
const tagKey = /^[^ \t:](?:[^ \t]*[^ \t:])?$/;

/** Whether a tag's key or value is empty to ledger, which trims only ASCII whitespace: a no-break space is a value. */
export function isBlankTagText(text: string): boolean {
  return !notAsciiWhitespace.test(text);
}

/** Whether a line would hold a C0 control but tab, or DEL. Tab is left to the read-back, which refuses it where ledger reads it as a separator. */
export function hasControlCharacter(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if ((code < 0x20 && code !== tab) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/** Whether ledger reads the text before `: ` as one key. */
export function isTagKey(key: string): boolean {
  return tagKey.test(key);
}

function isWritableText(text: string): boolean {
  return !isBlankTagText(text) && !hasControlCharacter(text) && text.isWellFormed();
}

/** Whether a write takes the tag and ledger then reads it as given. */
export function isWritableTag({
  key,
  value,
}: {
  readonly key: string;
  readonly value: string;
}): boolean {
  return isWritableText(key) && isWritableText(value) && isTagKey(key);
}

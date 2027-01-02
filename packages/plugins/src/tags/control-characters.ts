const tab = 0x09;

/** Whether the text holds a C0 control but tab, or DEL. A write refuses such text, since ledger ends a line at NUL and may read the others as something else. */
export function hasControlCharacter(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if ((code < 0x20 && code !== tab) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

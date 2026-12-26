/** The line ending `text` first uses, or LF when it has none, so text added to a journal ends its lines the way the journal does. */
export function lineEndingOf(text: string): string {
  const newline = text.indexOf("\n");
  return newline > 0 && text[newline - 1] === "\r" ? "\r\n" : "\n";
}

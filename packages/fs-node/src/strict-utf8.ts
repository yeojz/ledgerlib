// Fatal, so a byte that is not UTF-8 is refused instead of becoming U+FFFD; the byte order mark is
// kept, so the text holds every byte the file does, as reading it with "utf8" would.
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A file's bytes as text when they are UTF-8, or undefined when decoding them would change them. */
export function decodeUtf8Strictly(bytes: Uint8Array): string | undefined {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
}

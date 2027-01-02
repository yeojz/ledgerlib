import { failed, succeeded, type Outcome } from "../outcome.js";
import type { Edit } from "./plans.js";

// ledger refuses the whole journal over one line longer than this, counted in UTF-8 bytes with its line ending.
const longestLine = 4096;
const shownCharacters = 40;

function utf8Width(code: number): number {
  if (code < 0x80) {
    return 1;
  }
  if (code < 0x800) {
    return 2;
  }
  return code < 0x10000 ? 3 : 4;
}

function utf8Length(text: string): number {
  let length = 0;
  for (const character of text) {
    length += utf8Width(character.codePointAt(0) ?? 0);
  }
  return length;
}

/** The line's length as ledger counts it: its bytes, a carriage return among them, and the line feed that ends it. */
function lineLength(line: string): number {
  return utf8Length(line) + 1;
}

/** The lines an edit writes, whole, with what the text holds before and after it on its first and last line. */
function editedLines({ text, edit }: { text: string; edit: Edit }): readonly string[] {
  const end = edit.start + edit.inserted.length;
  const before = text.slice(0, edit.start);
  const start = before.lastIndexOf("\n") + 1;
  const after = edit.inserted.endsWith("\n") ? "" : (text.slice(end).split("\n", 1)[0] ?? "");
  const lines = `${before.slice(start)}${edit.inserted}${after}`.split("\n");
  // A line already too long before the edit, which only gains its line ending, is not the write's to refuse.
  return lineLength(before.slice(start)) > longestLine ? lines.slice(1) : lines;
}

/** Refuses an edit that writes a line longer than ledger reads, which would leave ledger unable to read the journal at all. */
export function checkLineLengths(written: {
  readonly text: string;
  readonly edit: Edit;
}): Outcome<undefined, string> {
  const tooLong = editedLines(written).find((line) => lineLength(line) > longestLine);
  if (tooLong === undefined) {
    return succeeded(undefined);
  }
  const opening = [...tooLong.trimStart()].slice(0, shownCharacters).join("");
  return failed(
    `The line that starts ${JSON.stringify(opening)} would be ${lineLength(tooLong)} bytes long with its line ending, and ledger refuses a journal with a line longer than ${longestLine}. Shorten what the line holds.`,
  );
}

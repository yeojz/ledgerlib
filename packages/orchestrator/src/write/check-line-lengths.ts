import { failed, succeeded, type Outcome } from "../outcome.js";
import type { Edit } from "./plans.js";
import { utf8Length } from "./utf8-length.js";

// ledger refuses the whole journal over one line longer than this, counted in UTF-8 bytes with its line ending.
const longestLine = 4096;
const mostBytesPerUnit = 3;
const shownCharacters = 40;

/** The line's length as ledger counts it: its bytes, a carriage return among them, and the line feed that ends it. */
function lineLength(line: string): number {
  return utf8Length(line) + 1;
}

// Most lines are too short to need their bytes counted.
function isTooLong(line: string): boolean {
  return line.length * mostBytesPerUnit >= longestLine && lineLength(line) > longestLine;
}

function tooLongMessage(line: string, change: string): string {
  const opening = [...line.trimStart()].slice(0, shownCharacters).join("");
  return `The line that starts ${JSON.stringify(opening)} would be ${lineLength(line)} bytes long with its line ending, and ledger refuses a journal with a line longer than ${longestLine}. ${change}`;
}

const shortenRequest = "Shorten what the line holds.";

function checkEditedLines({
  before,
  text,
  edit: { start, inserted },
}: {
  before: string;
  text: string;
  edit: Edit;
}): Outcome<undefined, string> {
  const held = before.slice(before.slice(0, start).lastIndexOf("\n") + 1, start);
  const end = start + inserted.length;
  const after = inserted.endsWith("\n") ? "" : (text.slice(end).split("\n", 1)[0] ?? "");
  const [first = "", ...rest] = `${inserted}${after}`.split("\n");
  // A line already too long before the edit, which only gains its line ending, is not the write's to refuse.
  if (!isTooLong(held) && isTooLong(`${held}${first}`)) {
    const change =
      held !== "" && first.trim() === ""
        ? "The journal already holds that line, with no line ending. Shorten it in the journal first."
        : shortenRequest;
    return failed(tooLongMessage(`${held}${first}`, change));
  }
  const tooLong = rest.find(isTooLong);
  return tooLong === undefined
    ? succeeded(undefined)
    : failed(tooLongMessage(tooLong, shortenRequest));
}

/**
 * Refuses a change that writes a line longer than ledger reads, which would leave ledger unable to read the journal at all.
 * A change of one edit has that edit's lines measured; any other has every line the text did not already hold measured.
 */
export function checkLineLengths({
  before,
  text,
  edit,
}: {
  readonly before: string;
  readonly text: string;
  readonly edit: Edit | undefined;
}): Outcome<undefined, string> {
  if (edit !== undefined) {
    return checkEditedLines({ before, text, edit });
  }
  const held = new Set(before.split("\n").filter(isTooLong));
  const tooLong = text.split("\n").find((line) => isTooLong(line) && !held.has(line));
  return tooLong === undefined
    ? succeeded(undefined)
    : failed(tooLongMessage(tooLong, shortenRequest));
}

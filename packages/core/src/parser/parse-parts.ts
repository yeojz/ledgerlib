import { JournalTables } from "../tables/journal-tables.js";
import type { IncludedFrom, JournalParts, PartSpan, Reading } from "../tables/journal-parts.js";
import { decodeTableColumns } from "../tables/table-columns.js";
import { readTreeTable } from "../tables/tree-table.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import type { MarkSwitch } from "../tables/row-lexer.js";
import { readIncludeLines, type IncludeLine } from "./include-lines.js";
import type { ParseOptions, ParseResult } from "./parser.js";
import { syntaxError } from "./syntax-error.js";

/**
 * One part of a journal and the parts its include lines read, as the orchestrator gives them to
 * `parseParts`. `includes` keys each followed include line by its offset in `text`, the
 * `span.start` that `readIncludeLines` gave for it, to the parts read for it in reading order;
 * an include line with no key, or with an empty list, reads nothing.
 */
export type Part = {
  readonly address: string | undefined;
  readonly text: string;
  readonly includes?: ReadonlyMap<number, readonly Part[]>;
};

type Frame = {
  readonly part: Part;
  readonly reading: number;
  readonly lines: readonly (readonly [number, IncludeLine, readonly Part[]])[];
  /** The next of `lines` to splice in. */
  next: number;
  /** Where the part's text not yet copied starts, and its line there. */
  cursor: number;
  line: number;
  /** Whether the reading's extent has started, at its first span. */
  started: boolean;
};

function countNewlines(text: string, from: number, to: number): number {
  let count = 0;
  for (let index = text.indexOf("\n", from); index !== -1 && index < to;) {
    count += 1;
    index = text.indexOf("\n", index + 1);
  }
  return count;
}

/** The include lines of `part` the orchestrator follows, in text order, each checked against the reader. */
function followedLinesOf(part: Part): Frame["lines"] {
  const { includes } = part;
  if (includes === undefined || includes.size === 0) {
    return [];
  }
  const lines = new Map(readIncludeLines(part.text).map((line) => [line.span.start, line]));
  return [...includes]
    .toSorted(([left], [right]) => left - right)
    .map(([offset, parts]): readonly [number, IncludeLine, readonly Part[]] => {
      const line = lines.get(offset);
      if (line === undefined || line.inCommentBlock || line.code !== undefined) {
        throw new Error(
          `parseParts was given parts for offset ${offset} of ${part.address ?? "an inline part"}, which is not an include line it may follow`,
        );
      }
      return [offset, line, parts];
    });
}

/** The end of the include line at `offset`: after its line ending, or the end of the text. */
function afterLine(text: string, offset: number): number {
  const newline = text.indexOf("\n", offset);
  return newline === -1 ? text.length : newline + 1;
}

/**
 * Reads a journal from its top part and the parts its include lines read, spliced into one
 * source and read once, as ledger reads them: each part goes in right after the
 * include line that reads it, a part lacking a final line ending gets one, and every part span
 * starts a new entry, closing any comment block its part left open. The tables carry the
 * readings and part spans, so `tables.locate` finds any offset in its part. Cycles, repeats and
 * limits are the orchestrator's to stop; a part that contains itself as an object throws.
 */
export function parseParts(top: Part, options: ParseOptions = { decimalMark: "." }): ParseResult {
  const pieces: string[] = [];
  let length = 0;
  let endsLine = true;
  const readings: {
    address: string | undefined;
    includedFrom: readonly IncludedFrom[];
    start: number;
    end: number;
  }[] = [];
  const spans: PartSpan[] = [];
  const open = new Set<Part>();

  const append = (frame: Frame, end: number): void => {
    const { text } = frame.part;
    if (end > frame.cursor) {
      if (!endsLine) {
        // The part before lacks a final line ending; the one added belongs to no part.
        pieces.push("\n");
        length += 1;
      }
      const reading = readings[frame.reading];
      if (reading !== undefined && !frame.started) {
        reading.start = length;
        frame.started = true;
      }
      pieces.push(text.slice(frame.cursor, end));
      spans.push(
        Object.freeze({
          reading: frame.reading,
          start: length,
          end: length + end - frame.cursor,
          partStart: frame.cursor,
          line: frame.line,
        }),
      );
      length += end - frame.cursor;
      endsLine = text.charCodeAt(end - 1) === 10;
      frame.line += countNewlines(text, frame.cursor, end);
      frame.cursor = end;
    }
  };

  const begin = (part: Part, includedFrom: readonly IncludedFrom[]): Frame => {
    if (open.has(part)) {
      throw new Error(
        `parseParts was given a part that includes itself: ${part.address ?? "an inline part"}`,
      );
    }
    open.add(part);
    readings.push({ address: part.address, includedFrom, start: length, end: length });
    return {
      part,
      reading: readings.length - 1,
      lines: followedLinesOf(part),
      next: 0,
      cursor: 0,
      line: 1,
      started: false,
    };
  };

  const stack: {
    frame: Frame;
    children: readonly Part[];
    child: number;
    chain: readonly IncludedFrom[];
  }[] = [];
  /** The frame to go on with: the next part the innermost include line reads, or the part holding it once it has read them all. */
  const resume = (): Frame | undefined => {
    const parent = stack.at(-1);
    if (parent === undefined) {
      return undefined;
    }
    const child = parent.children[parent.child];
    if (child === undefined) {
      stack.pop();
      return parent.frame;
    }
    parent.child += 1;
    return begin(child, parent.chain);
  };
  let frame: Frame | undefined = begin(top, Object.freeze([]));
  while (frame !== undefined) {
    const current: Frame = frame;
    const followed = current.lines[current.next];
    if (followed === undefined) {
      append(current, current.part.text.length);
      const reading = readings[current.reading];
      if (reading !== undefined) {
        if (!current.started) {
          reading.start = length;
        }
        reading.end = length;
      }
      open.delete(current.part);
      // Return to the include line that read this part, and on to its next part.
      frame = resume();
      continue;
    }
    const [offset, line, children] = followed;
    current.next += 1;
    append(current, afterLine(current.part.text, offset));
    // Each level copies its include chain, so depth costs its square in links; the orchestrator's limit of
    // 32 include lines deep, which the core relies on, keeps that small.
    const chain = Object.freeze([
      Object.freeze({ address: current.part.address, line: line.line, column: line.column }),
      ...(readings[current.reading]?.includedFrom ?? []),
    ]);
    stack.push({ frame: current, children, child: 0, chain });
    frame = resume();
  }

  const source = pieces.join("");
  const parts: JournalParts = {
    readings: Object.freeze(readings.map((reading): Reading => Object.freeze({ ...reading }))),
    spans: Object.freeze(spans),
    followsIncludeLines: true,
  };
  const spanStarts = spans.map(({ start }) => start);
  const spanReadings = spans.map(({ reading }) => reading);
  const { decimalMark } = options;
  const read = readTreeTable(source, {
    spanStarts,
    spanReadings,
    otherSpellings: true,
    decimalMark,
  });
  const { tree, markSwitches } = read;
  const columns = decodeTableColumns(source, tree, { decimalMark, markSwitches });
  const diagnostics = withPartDeclarationsRefused(read.diagnostics, markSwitches, spans);
  return { tables: new JournalTables(columns, parts), diagnostics };
}

// A part follows an include line, so a declaration in it is always after an include line, and its
// in-part error takes the place of that one; it is never only late, nor only a conflict.
const numberFormatCodes: ReadonlySet<string> = new Set(["syntax/number-format-after-amount"]);

/** The reading of the part span holding `offset`, the top part's 0 outside every span. */
function readingAt(spans: readonly PartSpan[], offset: number): number {
  const span = spans.find(({ start, end }) => start <= offset && offset < end);
  return span?.reading ?? 0;
}

/**
 * The diagnostics with every number format declaration in an included part refused as such, in
 * place of any other refusal of it: a part takes its journal's format, and ledger carries
 * `--decimal-comma` on into the files read after it.
 */
function withPartDeclarationsRefused(
  diagnostics: readonly SpanIssue[],
  markSwitches: readonly MarkSwitch[],
  spans: readonly PartSpan[],
): readonly SpanIssue[] {
  const inParts = markSwitches.filter(({ start }) => readingAt(spans, start) !== 0);
  if (inParts.length === 0) {
    return diagnostics;
  }
  const starts = new Set(inParts.map(({ start }) => start));
  const kept = diagnostics.filter(
    ({ code, span }) => !(numberFormatCodes.has(code) && starts.has(span.start)),
  );
  const refused = inParts.map(({ start, end }) =>
    syntaxError(
      "number-format-in-part",
      "An included part takes the number format of the journal that includes it, and ledger carries --decimal-comma on into every file read after it. Declare the format in the journal's root file",
      { start, end },
    ),
  );
  return [...kept, ...refused].toSorted((left, right) => left.span.start - right.span.start);
}

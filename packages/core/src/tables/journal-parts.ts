/**
 * The parts tables of a journal: one row per reading of a part and one row per part
 * span, so that any offset into the spliced source is located in its part.
 */

/** One link of an include chain: the include line that reached a part, in the part that holds it. */
export type IncludedFrom = {
  readonly address: string | undefined;
  readonly line: number;
  readonly column: number;
};

/**
 * One time a part is read into the journal. Row 0 is the top part's reading, and the rows are
 * numbered depth first in reading order: a part, then each part its include lines read, each
 * followed by the parts it reads in turn, so a caller that walked its parts the same way knows
 * each one's row.
 */
export type Reading = {
  /** The part's address, or undefined for text that has none, such as an inline journal. */
  readonly address: string | undefined;
  /** The include lines that reached this reading, nearest first; empty for the top part. */
  readonly includedFrom: readonly IncludedFrom[];
  /**
   * The reading's extent in the spliced source, the parts it reads in turn included. As with a
   * part span, a row of the tree may end one past it, on an added line ending.
   */
  readonly start: number;
  readonly end: number;
};

/**
 * One stretch of the spliced source that comes from one reading of a part; never empty. A row of
 * the tree may end one past a span's end, on the line ending the splice added after a part that
 * lacks one; clamp such a row to its span. No row reaches the next span's first character.
 */
export type PartSpan = {
  /** The row of its reading in `tables.readings`. */
  readonly reading: number;
  /** Its half-open extent in the spliced source. */
  readonly start: number;
  readonly end: number;
  /** Where it starts in its part's text, always a line start there. */
  readonly partStart: number;
  /** The line of its part at `partStart`, counting from 1. */
  readonly line: number;
};

/** Where an offset of the spliced source sits in its part. */
export type PartLocation = {
  readonly address: string | undefined;
  readonly line: number;
  readonly column: number;
  readonly includedFrom: readonly IncludedFrom[];
  /** The row of its reading in `tables.readings`. */
  readonly reading: number;
  /** Its offset in its part's text. */
  readonly partOffset: number;
  /** The row of its part span in `tables.partSpans`, or undefined in an empty source, which has none. */
  readonly span: number | undefined;
};

/** The parts tables a journal's tables carry, and whether its include lines were followed. */
export type JournalParts = {
  readonly readings: readonly Reading[];
  readonly spans: readonly PartSpan[];
  /** True for tables made by `parseParts`, whose include lines are the core's own. */
  readonly followsIncludeLines: boolean;
};

const noChain: readonly IncludedFrom[] = Object.freeze([]);

/** The parts of a journal read from one text: one reading with no address, and one span unless the text is empty. */
export function onePartOf(source: string): JournalParts {
  return {
    readings: Object.freeze([
      Object.freeze({ address: undefined, includedFrom: noChain, start: 0, end: source.length }),
    ]),
    spans: Object.freeze(
      source.length === 0
        ? []
        : [Object.freeze({ reading: 0, start: 0, end: source.length, partStart: 0, line: 1 })],
    ),
    followsIncludeLines: false,
  };
}

/** The rows of each reading's spans, in source order. */
function spansByReadingOf({ readings, spans }: JournalParts): readonly (readonly number[])[] {
  const byReading = readings.map((): number[] => []);
  for (const [index, span] of spans.entries()) {
    byReading[span.reading]?.push(index);
  }
  return byReading;
}

/** The start of every line of `source`, in order. */
function lineStartsOf(source: string): Uint32Array {
  let count = 1;
  for (let index = source.indexOf("\n"); index !== -1; index = source.indexOf("\n", index + 1)) {
    count += 1;
  }
  const starts = new Uint32Array(count);
  let line = 1;
  for (let index = source.indexOf("\n"); index !== -1; index = source.indexOf("\n", index + 1)) {
    starts[line] = index + 1;
    line += 1;
  }
  return starts;
}

/** The index of the last element of `sorted` at most `value`, or -1 when every element is larger. */
function lastAtMost(count: number, valueAt: (index: number) => number, value: number): number {
  let low = 0;
  let high = count - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (valueAt(middle) <= value) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * Locates offsets of a spliced source in their parts. An offset equal to a span's end belongs to
 * the span that starts there, except at the end of the source; an offset in a line ending the
 * splice added answers the end of the part before it.
 */
export class PartLocator {
  readonly #source: string;
  readonly #parts: JournalParts;
  #lineStarts: Uint32Array | undefined;
  #spansByReading: readonly (readonly number[])[] | undefined;

  constructor(source: string, parts: JournalParts) {
    this.#source = source;
    this.#parts = parts;
  }

  #lineOf(offset: number): number {
    this.#lineStarts ??= lineStartsOf(this.#source);
    const starts = this.#lineStarts;
    return lastAtMost(starts.length, (index) => starts[index] ?? 0, offset);
  }

  locate(offset: number): PartLocation {
    const source = this.#source;
    if (!Number.isInteger(offset) || offset < 0 || offset > source.length) {
      throw new RangeError(`Offset ${offset} is outside the source of length ${source.length}.`);
    }
    const { readings, spans } = this.#parts;
    const index = lastAtMost(spans.length, (row) => spans[row]?.start ?? 0, offset);
    const span = spans[index];
    if (span === undefined) {
      const top = readings[0];
      return {
        address: top?.address,
        line: 1,
        column: 1,
        includedFrom: top?.includedFrom ?? noChain,
        reading: 0,
        partOffset: 0,
        span: undefined,
      };
    }
    // An offset past the span's end is the line ending the splice added, one character, so it is the span's end.
    const line = this.#lineOf(offset);
    // A span starts at a line start, so the offset's line starts inside it.
    const lineStart = this.#lineStarts?.[line] ?? 0;
    const reading = readings[span.reading];
    return {
      address: reading?.address,
      line: span.line + line - this.#lineOf(span.start),
      column: offset - lineStart + 1,
      includedFrom: reading?.includedFrom ?? noChain,
      reading: span.reading,
      partOffset: span.partStart + (offset - span.start),
      span: index,
    };
  }

  /**
   * The offset of the spliced source where `partOffset` of a reading's part sits, the inverse of
   * `locate`. The end of an include line, which is where the parts it read go in, answers the
   * start of the part's span after them, and the end of a part answers its last span's end.
   * Throws a `RangeError` for a reading or an offset outside the journal's parts.
   *
   * It and `locate` do not round-trip at a part's end when another span follows directly, since
   * that offset belongs to the next span, nor for an empty part, which has no span. A diagnostic
   * at an include line takes the start of `IncludeLine.span`, which ends before the line ending;
   * a replace takes `locate(row.start)` and clamps the row's end to its span's end; an append
   * works in offsets of its part.
   */
  splicedOffsetOf(reading: number, partOffset: number): number {
    const { readings, spans } = this.#parts;
    const read = readings[reading];
    if (!Number.isInteger(reading) || read === undefined) {
      throw new RangeError(`Reading ${reading} is not one of the journal's ${readings.length}.`);
    }
    this.#spansByReading ??= spansByReadingOf(this.#parts);
    const own = this.#spansByReading[reading] ?? [];
    const last = spans[own.at(-1) ?? -1];
    const length = last === undefined ? 0 : last.partStart + last.end - last.start;
    if (!Number.isInteger(partOffset) || partOffset < 0 || partOffset > length) {
      throw new RangeError(
        `Offset ${partOffset} is outside the part of length ${length} that reading ${reading} read.`,
      );
    }
    if (last === undefined) {
      return read.start;
    }
    const at = lastAtMost(
      own.length,
      (index) => spans[own[index] ?? 0]?.partStart ?? 0,
      partOffset,
    );
    const span = spans[own[at] ?? 0] ?? last;
    return span.start + partOffset - span.partStart;
  }
}

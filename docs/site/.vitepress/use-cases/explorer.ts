/*
 * What the explorer works out in the browser, from the data the loader built: which journal lines
 * a question lights, and which question a key moves to. Both are pure, so the page and its tests agree.
 */
import type { Move } from "../trace/trace-links.ts";
import type { LineRange, OutputSpan } from "./snapshot.ts";

/** The lines, counted from 1, of a question's journal that its lines read cover. */
export function litLinesOf(question: {
  readonly file: string;
  readonly lines: readonly LineRange[];
}): ReadonlySet<number> {
  const lit = new Set<number>();
  for (const range of question.lines) {
    if (range.file === question.file) {
      for (let line = range.from; line <= range.to; line += 1) {
        lit.add(line);
      }
    }
  }
  return lit;
}

// The keys that move between questions and between an output's rows, as the trace's keys do.
const moves: Readonly<Record<string, "previous" | "next" | "first" | "last">> = {
  ArrowUp: "previous",
  ArrowLeft: "previous",
  ArrowDown: "next",
  ArrowRight: "next",
  Home: "first",
  End: "last",
};

/** The question a key moves to from the question at `index` of `count`, or undefined for a key that moves nowhere. */
export function movedQuestion(index: number, key: string, count: number): number | undefined {
  const move = moves[key];
  if (move === "next") {
    return (index + 1) % count;
  }
  if (move === "previous") {
    return (index + count - 1) % count;
  }
  if (move === "first") {
    return 0;
  }
  return move === "last" ? count - 1 : undefined;
}

/** The most spans an announcement names one by one. */
const announcedSpans = 3;

function span(range: LineRange): string {
  return range.from === range.to
    ? `line ${String(range.from)}`
    : `lines ${String(range.from)} to ${String(range.to)}`;
}

/** What a screen reader hears when a question is chosen: its heading and the lines the panel lights. */
export function announcement(question: {
  readonly heading: string;
  readonly file: string;
  readonly lines: readonly LineRange[];
}): string {
  const ranges = question.lines.filter((range) => range.file === question.file);
  const spans = ranges.map(span);
  if (spans.length === 0) {
    return `${question.heading}. Lights no line of ${question.file}.`;
  }
  // Many spans are told as their count and where they start and end, not one by one.
  if (spans.length > announcedSpans) {
    const from = Math.min(...ranges.map((range) => range.from));
    const to = Math.max(...ranges.map((range) => range.to));
    return `${question.heading}. Lights ${String(spans.length)} entries from line ${String(from)} to line ${String(to)} of ${question.file}.`;
  }
  const last = spans.pop() ?? "";
  const listed = spans.length === 0 ? last : `${spans.join(", ")} and ${last}`;
  return `${question.heading}. Lights ${listed} of ${question.file}.`;
}

/** A run of output lines the explorer shows as one element: a report row's lines, or decoration. */
export type OutputSegment = { readonly text: string; readonly row: number | null };

/** The output in segments: each row's lines together, and the lines between rows by themselves. */
export function outputSegments(
  output: readonly string[],
  rows: readonly { readonly output: OutputSpan }[],
): readonly OutputSegment[] {
  const rowOfLine = output.map((_, index) =>
    rows.findIndex((row) => row.output.from <= index + 1 && index + 1 <= row.output.to),
  );
  const segments: { text: string; row: number | null }[] = [];
  for (const [index, line] of output.entries()) {
    const found = rowOfLine[index] ?? -1;
    const row = found === -1 ? null : found;
    const last = segments.at(-1);
    // A blank line stands alone, so printed transactions stay apart.
    if (last !== undefined && last.row === row && line !== "" && output[index - 1] !== "") {
      last.text += `\n${line}`;
    } else {
      segments.push({ text: line, row });
    }
  }
  return segments;
}

/** Which output row the reader points at, has focused and has pinned; null for none. */
export type RowState = {
  readonly hovered: number | null;
  readonly focused: number | null;
  readonly pinned: number | null;
};

/** The row the explorer shows: the one pointed at, else the one focused, else the pinned one. */
export function activeRow(state: RowState): number | null {
  return state.hovered ?? state.focused ?? state.pinned;
}

/** A row's tabindex: the output's one tab stop is the pinned row, or the first. */
export function rowStop(row: number, pinned: number | null): 0 | -1 {
  return row === (pinned ?? 0) ? 0 : -1;
}

/** The move a key makes among the output's rows, the same as among the questions. */
export function rowMove(key: string): Move | undefined {
  return moves[key];
}

/**
 * The state after a row is chosen: it is pinned, or unpinned when it was the pinned one. A pointer
 * that unpins it also lets go of it, so a tap does not leave it shown through hover or focus.
 */
export function toggledPin(state: RowState, row: number, by: "pointer" | "key"): RowState {
  if (state.pinned !== row) {
    return { ...state, pinned: row };
  }
  return by === "pointer"
    ? { hovered: null, focused: null, pinned: null }
    : { ...state, pinned: null };
}

/** The journal lines lit: the active row's lines read, or the whole run's when no row is active. */
export function litOf(
  question: {
    readonly file: string;
    readonly lines: readonly LineRange[];
    readonly rows: readonly { readonly lines: readonly LineRange[] }[];
  },
  row: number | null,
): ReadonlySet<number> {
  const chosen = row === null ? undefined : question.rows[row];
  return litLinesOf(chosen === undefined ? question : { file: question.file, lines: chosen.lines });
}

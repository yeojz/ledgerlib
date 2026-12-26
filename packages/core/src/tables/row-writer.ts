import type { Span } from "../diagnostics/span.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import type { DecimalMark } from "../amount/commodity-style.js";
import { decimalMarkAt, type MarkSwitch, type TokenColumns } from "./row-lexer.js";

/**
 * The tree table being written: every branch row and token row in preorder. A branch row is opened
 * before its children and closed after them, when its offsets and subtree end are known.
 */
export type RowWriter = {
  readonly source: string;
  readonly tokens: TokenColumns;
  /** The decimal mark the source starts with, before any line that declares one. */
  readonly decimalMark: DecimalMark;
  readonly markSwitches: readonly MarkSwitch[];
  readonly kind: Uint8Array;
  readonly start: Uint32Array;
  readonly end: Uint32Array;
  readonly next: Uint32Array;
  count: number;
};

export const tokenKind = (writer: RowWriter, token: number): number =>
  writer.tokens.kind[token] ?? -1;

export const tokenStart = (writer: RowWriter, token: number): number =>
  writer.tokens.start[token] ?? -1;

export const tokenEnd = (writer: RowWriter, token: number): number =>
  writer.tokens.end[token] ?? -1;

/** The decimal mark the number token `token` was lexed with. */
export const tokenDecimalMark = (writer: RowWriter, token: number): DecimalMark =>
  decimalMarkAt(writer.decimalMark, writer.markSwitches, tokenStart(writer, token));

export const tokenText = (writer: RowWriter, token: number): string =>
  writer.source.slice(tokenStart(writer, token), tokenEnd(writer, token));

export const tokenSpan = (writer: RowWriter, token: number): Span => ({
  start: tokenStart(writer, token),
  end: tokenEnd(writer, token),
});

export function pushToken(writer: RowWriter, token: number): void {
  const row = writer.count;
  writer.kind[row] = tokenKind(writer, token);
  writer.start[row] = tokenStart(writer, token);
  writer.end[row] = tokenEnd(writer, token);
  writer.next[row] = row + 1;
  writer.count = row + 1;
}

export function pushTokens(writer: RowWriter, from: number, to: number): void {
  for (let token = from; token < to; token += 1) {
    pushToken(writer, token);
  }
}

export function openBranch(writer: RowWriter, kind: number): number {
  const row = writer.count;
  writer.kind[row] = kind;
  writer.count = row + 1;
  return row;
}

/**
 * A branch row spans its first child's start to its last row's end. Every caller writes a token
 * child right after `openNode`; the `?? 0` defaults only satisfy the types and are not a guard,
 * since a childless branch row would read a stale row left by an earlier rollback.
 */
export function closeBranch(writer: RowWriter, row: number): void {
  writer.start[row] = writer.start[row + 1] ?? 0;
  writer.end[row] = writer.end[writer.count - 1] ?? 0;
  writer.next[row] = writer.count;
}

/** Pushes tokens `[from, to)`, each comment token inside a comment branch row of its own. */
export function pushLifted(writer: RowWriter, from: number, to: number): void {
  for (let token = from; token < to; token += 1) {
    if (tokenKind(writer, token) === TOKEN_KIND.comment) {
      const comment = openBranch(writer, BRANCH_KIND.comment);
      pushToken(writer, token);
      closeBranch(writer, comment);
    } else {
      pushToken(writer, token);
    }
  }
}

/** Lines as token ranges: line `i` is tokens `[first[i], end[i])`, keeping its newline. */
export type LineColumns = {
  readonly first: Uint32Array;
  readonly end: Uint32Array;
  readonly blank: Uint8Array;
  readonly indented: Uint8Array;
  readonly count: number;
};

/** Splits tokens into lines as `splitLines` does. */
export function splitLineColumns(tokens: TokenColumns): LineColumns {
  let capacity = 1;
  for (let token = 0; token < tokens.count; token += 1) {
    capacity += tokens.kind[token] === TOKEN_KIND.newline ? 1 : 0;
  }
  const first = new Uint32Array(capacity);
  const end = new Uint32Array(capacity);
  const blankColumn = new Uint8Array(capacity);
  const indented = new Uint8Array(capacity);
  let count = 0;
  let lineStart = 0;
  let blank = true;
  const flush = (lineEnd: number): void => {
    if (lineEnd > lineStart) {
      first[count] = lineStart;
      end[count] = lineEnd;
      blankColumn[count] = blank ? 1 : 0;
      indented[count] = !blank && tokens.kind[lineStart] === TOKEN_KIND.whitespace ? 1 : 0;
      count += 1;
    }
    lineStart = lineEnd;
    blank = true;
  };
  for (let token = 0; token < tokens.count; token += 1) {
    const kind = tokens.kind[token];
    blank = blank && (kind === TOKEN_KIND.whitespace || kind === TOKEN_KIND.newline);
    if (kind === TOKEN_KIND.newline) {
      flush(token + 1);
    }
  }
  flush(tokens.count);
  return { first, end, blank: blankColumn, indented, count };
}

/** The rows being written and the lines of the source. */
export type RowContext = {
  readonly writer: RowWriter;
  readonly lines: LineColumns;
};

export const lineFirst = (context: RowContext, line: number): number =>
  context.lines.first[line] ?? 0;

export const lineEnd = (context: RowContext, line: number): number => context.lines.end[line] ?? 0;

/** The first token of `kind` in `line`, or -1. */
export function findInLine(context: RowContext, line: number, kind: number): number {
  const end = lineEnd(context, line);
  for (let token = lineFirst(context, line); token < end; token += 1) {
    if (tokenKind(context.writer, token) === kind) {
      return token;
    }
  }
  return -1;
}

export const lineHas = (context: RowContext, line: number, kind: number): boolean =>
  findInLine(context, line, kind) !== -1;

/** The line from its first token to before its newline, as `lineContentSpan`. */
export function lineContentSpanOf(context: RowContext, line: number): Span {
  const { writer } = context;
  const last = lineEnd(context, line) - 1;
  return {
    start: tokenStart(writer, lineFirst(context, line)),
    end:
      tokenKind(writer, last) === TOKEN_KIND.newline
        ? tokenStart(writer, last)
        : tokenEnd(writer, last),
  };
}

export function pushLiftedLines(context: RowContext, from: number, to: number): void {
  for (let line = from; line < to; line += 1) {
    pushLifted(context.writer, lineFirst(context, line), lineEnd(context, line));
  }
}

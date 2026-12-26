import { appendAll } from "../collections/append-all.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { syntaxError, syntaxWarning } from "../parser/syntax-error.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import { tokeniseToColumns, type LexOptions, type MarkSwitch } from "./row-lexer.js";
import { explainIndentedPriceLine, pushPriceHeader } from "./row-price.js";
import { pushPeriodicTransaction, pushTransaction } from "./row-transaction.js";
import {
  closeBranch,
  lineContentSpanOf,
  lineEnd,
  lineFirst,
  lineHas,
  openBranch,
  pushLiftedLines,
  pushTokens,
  splitLineColumns,
  tokenKind,
  tokenSpan,
  tokenText,
} from "./row-writer.js";
import type { RowContext } from "./row-writer.js";

/**
 * The tree of a journal as rows: a token row for every token and a branch row for
 * every piece of syntax that encloses tokens, in source order. Row `i` has a kind from `row-kinds.ts`, half-open UTF-16 offsets
 * `start[i]` and `end[i]`, and `next[i]`, the row just past its subtree, so its children are
 * row `i + 1` and then each child's `next` until `next[i]`. No row stores text: it is the
 * source sliced between the row's offsets, which the journal's tables hold once.
 */
export type TreeTable = {
  readonly kind: Uint8Array;
  readonly start: Uint32Array;
  readonly end: Uint32Array;
  readonly next: Uint32Array;
  /** The number of rows, equal to each column's length; kept for when columns carry slack. */
  readonly count: number;
};

export type TreeTableResult = {
  readonly tree: TreeTable;
  readonly diagnostics: readonly SpanIssue[];
  /** The lines that declare the journal's number format, in source order. */
  readonly markSwitches: readonly MarkSwitch[];
};

/**
 * Why a declaration of the number format at `markSwitch` is refused, after the source's first
 * declaration `first`: one after an amount or an include line, one after any other entry, which
 * ends the frontmatter, or one of the other kind than the first, which keeps its mark. Each is the
 * parser's, so no config can loosen it, as ledger would read the journal's numbers differently.
 * The same declaration twice is a repeated frontmatter line, warned of there.
 */
function misplacedDeclaration(markSwitch: MarkSwitch, first: MarkSwitch): SpanIssue | undefined {
  const span = { start: markSwitch.start, end: markSwitch.end };
  const isLine = markSwitch.declaredBy === "line";
  if (markSwitch.placement === "after-amount") {
    return syntaxError(
      "number-format-after-amount",
      isLine
        ? "Ledger reads the amounts above --decimal-comma with a full stop. Move the line above the journal's first amount and its first include line"
        : "Move this line above the journal's first amount and its first include line, where a journal declares its number format",
      span,
    );
  }
  if (markSwitch.placement === "after-entry") {
    return syntaxError(
      "number-format-late",
      isLine
        ? "A journal declares its number format among its first lines, before any transaction or directive, as ledger reads --decimal-comma only from where it stands. Move the line above the journal's first entry"
        : "A journal declares its number format among its first lines, before any transaction or directive. Move this line above the journal's first entry",
      span,
    );
  }
  if (markSwitch.declaredBy !== first.declaredBy) {
    return syntaxError(
      "number-format-conflict",
      "A journal declares one number format: a --decimal-comma line or a #ledgerlib config decimal-mark full-stop line, not both. The first one stays; remove the other",
      span,
    );
  }
  return undefined;
}

const bySpanStart = (left: SpanIssue, right: SpanIssue): number =>
  left.span.start - right.span.start;

/** Writes lines `[first, end)` as one invalid entry and keeps its diagnostics in source order. */
function pushInvalid(
  context: RowContext,
  first: number,
  end: number,
  entryDiagnostics: readonly SpanIssue[],
  diagnostics: SpanIssue[],
): void {
  const { writer } = context;
  const row = openBranch(writer, BRANCH_KIND.invalid);
  pushTokens(writer, lineFirst(context, first), lineEnd(context, end - 1));
  closeBranch(writer, row);
  appendAll(diagnostics, entryDiagnostics.toSorted(bySpanStart));
}

function unexpectedTextOf(context: RowContext, first: number, end: number): SpanIssue[] {
  const { writer } = context;
  const found: SpanIssue[] = [];
  for (let token = lineFirst(context, first); token < lineEnd(context, end - 1); token += 1) {
    if (tokenKind(writer, token) === TOKEN_KIND.invalid) {
      found.push(
        syntaxError(
          "unexpected-text",
          "This text is not part of the journal syntax",
          tokenSpan(writer, token),
        ),
      );
    }
  }
  return found;
}

function pushDirective(context: RowContext, header: number, end: number): void {
  const { writer } = context;
  const directive = openBranch(writer, BRANCH_KIND.directive);
  pushLiftedLines(context, header, header + 1);
  for (let line = header + 1; line < end; line += 1) {
    if (lineHas(context, line, TOKEN_KIND.keyword)) {
      const directiveLine = openBranch(writer, BRANCH_KIND["directive-line"]);
      pushLiftedLines(context, line, line + 1);
      closeBranch(writer, directiveLine);
    } else {
      pushLiftedLines(context, line, line + 1);
    }
  }
  closeBranch(writer, directive);
}

/** Reads the entry of header line `header` and its indented lines to `end`, as `groupedEntry` does. */
function pushGroup(
  context: RowContext,
  header: number,
  end: number,
  diagnostics: SpanIssue[],
): void {
  const { writer } = context;
  const first = lineFirst(context, header);
  const firstKind = tokenKind(writer, first);
  if (
    firstKind !== TOKEN_KIND.date &&
    firstKind !== TOKEN_KIND.keyword &&
    firstKind !== TOKEN_KIND["periodic-marker"]
  ) {
    pushInvalid(context, header, end, unexpectedTextOf(context, header, header + 1), diagnostics);
    return;
  }
  const mark = writer.count;
  const invalid = unexpectedTextOf(context, header, end);
  let entryDiagnostics: SpanIssue[];
  if (firstKind === TOKEN_KIND.keyword && tokenText(writer, first) === "P") {
    entryDiagnostics = [...pushPriceHeader(context, header)];
    for (let line = header + 1; line < end; line += 1) {
      entryDiagnostics.push(explainIndentedPriceLine(context, line));
    }
    appendAll(entryDiagnostics, invalid);
  } else if (firstKind === TOKEN_KIND.keyword) {
    entryDiagnostics = invalid;
    if (invalid.length === 0) {
      pushDirective(context, header, end);
    }
  } else if (firstKind === TOKEN_KIND["periodic-marker"]) {
    entryDiagnostics = [...pushPeriodicTransaction(context, header, end), ...invalid];
  } else {
    entryDiagnostics = [...pushTransaction(context, header, end), ...invalid];
  }
  if (entryDiagnostics.length > 0) {
    writer.count = mark;
    pushInvalid(context, header, end, entryDiagnostics, diagnostics);
  }
}

/**
 * Reads a journal into its tree table, with the diagnostics and recovery of `parse()`:
 * a mistake in one entry turns only that entry invalid. Never throws.
 */
export function readTreeTable(
  source: string,
  options: LexOptions = { spanStarts: [], otherSpellings: false, decimalMark: "." },
): TreeTableResult {
  const lexed = tokeniseToColumns(source, options);
  // Views without the lexer's slack, so reading past the last token gives the readers' -1.
  const tokens = {
    kind: lexed.kind.subarray(0, lexed.count),
    start: lexed.start.subarray(0, lexed.count),
    end: lexed.end.subarray(0, lexed.count),
    count: lexed.count,
  };
  const lines = splitLineColumns(tokens);
  // Every branch row but the journal's has a token child of its own, so rows are at most twice the tokens.
  const capacity = tokens.count * 2 + 1;
  const writer = {
    source,
    tokens,
    decimalMark: options.decimalMark,
    markSwitches: lexed.markSwitches,
    kind: new Uint8Array(capacity),
    start: new Uint32Array(capacity),
    end: new Uint32Array(capacity),
    next: new Uint32Array(capacity),
    count: 0,
  };
  const context: RowContext = { writer, lines };
  const diagnostics: SpanIssue[] = [];
  const journal = openBranch(writer, BRANCH_KIND.journal);
  let open = -1;
  let block = -1;
  const closeOpen = (end: number): void => {
    if (open !== -1) {
      pushGroup(context, open, end, diagnostics);
      open = -1;
    }
  };
  const closeBlock = (end: number, closed: "closed" | "journal-end" | "part-end"): void => {
    const row = openBranch(writer, BRANCH_KIND["comment-block"]);
    pushTokens(writer, lineFirst(context, block), lineEnd(context, end - 1));
    closeBranch(writer, row);
    if (closed !== "closed") {
      diagnostics.push(
        syntaxWarning(
          "unclosed-comment-block",
          closed === "part-end"
            ? "This comment block is never closed, so it runs to the end of this part"
            : "This comment block is never closed, so it runs to the end of the journal",
          lineContentSpanOf(context, block),
        ),
      );
    }
    block = -1;
  };
  const { spanStarts } = options;
  let nextSpan = 0;
  for (let line = 0; line < lines.count; line += 1) {
    const first = lineFirst(context, line);
    const firstKind = tokenKind(writer, first);
    if (nextSpan < spanStarts.length) {
      const lineStart = tokens.start[first] ?? 0;
      while (nextSpan < spanStarts.length && (spanStarts[nextSpan] ?? 0) < lineStart) {
        nextSpan += 1;
      }
      // A part span starts here, so the part before it has ended: so has its entry or comment block.
      if (spanStarts[nextSpan] === lineStart) {
        nextSpan += 1;
        closeOpen(line);
        if (block !== -1) {
          closeBlock(line, "part-end");
        }
      }
    }
    if (block !== -1) {
      if (firstKind === TOKEN_KIND["block-close"]) {
        closeBlock(line + 1, "closed");
      }
    } else if (lines.blank[line] === 1) {
      closeOpen(line);
      pushTokens(writer, first, lineEnd(context, line));
    } else if (lines.indented[line] === 1) {
      if (open === -1) {
        const orphan = syntaxError(
          "orphan-line",
          "An indented line must follow a transaction or directive",
          lineContentSpanOf(context, line),
        );
        pushInvalid(context, line, line + 1, [orphan], diagnostics);
      }
    } else {
      closeOpen(line);
      if (firstKind === TOKEN_KIND["block-open"]) {
        block = line;
      } else if (firstKind === TOKEN_KIND["block-close"]) {
        const unmatched = syntaxError(
          "unmatched-comment-block-end",
          "This line closes a comment block, but none is open",
          lineContentSpanOf(context, line),
        );
        pushInvalid(context, line, line + 1, [unmatched], diagnostics);
      } else if (firstKind === TOKEN_KIND.comment) {
        const comment = openBranch(writer, BRANCH_KIND.comment);
        pushTokens(writer, first, Math.min(first + 2, lineEnd(context, line)));
        closeBranch(writer, comment);
      } else {
        open = line;
      }
    }
  }
  closeOpen(lines.count);
  if (block !== -1) {
    closeBlock(lines.count, "journal-end");
  }
  const [firstSwitch] = lexed.markSwitches;
  const misplaced = lexed.markSwitches.flatMap((markSwitch) => {
    const issue =
      firstSwitch === undefined ? undefined : misplacedDeclaration(markSwitch, firstSwitch);
    return issue === undefined ? [] : [issue];
  });
  const allDiagnostics =
    misplaced.length === 0 ? diagnostics : [...diagnostics, ...misplaced].toSorted(bySpanStart);
  writer.start[journal] = 0;
  writer.end[journal] = source.length;
  writer.next[journal] = writer.count;
  const { count } = writer;
  // Each column moves into one of exactly the rows written, and the writer's column is freed as it
  // moves, so the writer's columns and the tree's are never all held at once.
  return {
    tree: {
      kind: new Uint8Array(writer.kind.buffer.transfer(count)),
      start: new Uint32Array(writer.start.buffer.transfer(count * Uint32Array.BYTES_PER_ELEMENT)),
      end: new Uint32Array(writer.end.buffer.transfer(count * Uint32Array.BYTES_PER_ELEMENT)),
      next: new Uint32Array(writer.next.buffer.transfer(count * Uint32Array.BYTES_PER_ELEMENT)),
      count,
    },
    diagnostics: allDiagnostics,
    markSwitches: lexed.markSwitches,
  };
}

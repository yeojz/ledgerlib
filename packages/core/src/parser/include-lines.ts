import type { Span } from "../diagnostics/span.js";
import {
  blockAfter,
  includeKeywordEndAt,
  includePathRangeOf,
  LINE_KIND,
  lineKindOf,
  type LineBlock,
} from "../tables/row-lexer.js";

/**
 * The mistakes in an include line's shape that the core finds. A line with one is
 * not followed: the orchestrator reads no part for it, and the host reports it in a journal parsed with
 * `parseParts`.
 */
export type IncludeLineCode =
  | "core/include-other-spelling"
  | "core/include-without-path"
  | "core/include-indented-line";

/** One include line of a text, as `readIncludeLines` finds it. */
export type IncludeLine = {
  /** The rest of the line after its keyword, blanks at both ends removed: quotes, a `;` and inner blanks belong to it. */
  readonly path: string;
  readonly line: number;
  readonly column: number;
  /** The line from its keyword to its end, line ending excluded; `span.start` is the offset `parseParts` keys the line's parts by. */
  readonly span: Span;
  /** Whether the line sits inside a `comment` or `test` block, where ledger reads it as text, not an include line. */
  readonly inCommentBlock: boolean;
  /** Why the line is not followed, or undefined when it may be. Always undefined inside a comment block. */
  readonly code: IncludeLineCode | undefined;
};

/**
 * The one rule for an include line's shape, which the reader and the host both apply: a
 * spelling other than `include` first, then a missing path, then an indented line below it.
 */
export function includeLineCodeOf({
  keyword,
  path,
  hasIndentedLine,
}: {
  readonly keyword: string;
  readonly path: string;
  readonly hasIndentedLine: boolean;
}): IncludeLineCode | undefined {
  if (keyword !== "include") {
    return "core/include-other-spelling";
  }
  if (path === "") {
    return "core/include-without-path";
  }
  return hasIndentedLine ? "core/include-indented-line" : undefined;
}

type Found = {
  keyword: string;
  path: string;
  line: number;
  span: Span;
  inCommentBlock: boolean;
  hasIndentedLine: boolean;
};

/**
 * Reads the include lines of one part's text without parsing it, by the lexer's own reading of
 * each line, `!include` and `@include` included as `parseParts` reads them. Never throws.
 * It gives every line of the text that starts with an include keyword, in text order.
 */
export function readIncludeLines(text: string): readonly IncludeLine[] {
  const found: Found[] = [];
  let block: LineBlock = "none";
  let open: Found | undefined;
  let line = 0;
  let lineStart = 0;
  while (lineStart < text.length) {
    line += 1;
    const newlineIndex = text.indexOf("\n", lineStart);
    const afterLine = newlineIndex === -1 ? text.length : newlineIndex + 1;
    let lineEnd = newlineIndex === -1 ? text.length : newlineIndex;
    if (newlineIndex !== -1 && text[newlineIndex - 1] === "\r" && newlineIndex > lineStart) {
      lineEnd = newlineIndex - 1;
    }
    const kind = lineKindOf(text, block, lineStart, lineEnd, true);
    if (kind === LINE_KIND.indented) {
      if (open !== undefined) {
        open.hasIndentedLine = true;
      }
    } else {
      open = undefined;
      const inCommentBlock = kind === LINE_KIND.blockText;
      if (kind === LINE_KIND.include || inCommentBlock) {
        const keywordEnd = includeKeywordEndAt(text, lineStart, lineEnd, true);
        if (keywordEnd !== -1) {
          const [pathStart, pathEnd] = includePathRangeOf(text, keywordEnd, lineEnd);
          const include: Found = {
            keyword: text.slice(lineStart, keywordEnd),
            path: text.slice(pathStart, pathEnd),
            line,
            span: { start: lineStart, end: lineEnd },
            inCommentBlock,
            hasIndentedLine: false,
          };
          found.push(include);
          open = inCommentBlock ? undefined : include;
        }
      }
    }
    block = blockAfter(kind, block);
    lineStart = afterLine;
  }
  return Object.freeze(
    found.map(({ keyword, path, line: number, span, inCommentBlock, hasIndentedLine }) =>
      Object.freeze({
        path,
        line: number,
        column: 1,
        span: Object.freeze(span),
        inCommentBlock,
        code: inCommentBlock ? undefined : includeLineCodeOf({ keyword, path, hasIndentedLine }),
      }),
    ),
  );
}

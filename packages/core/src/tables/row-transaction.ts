import { appendAll } from "../collections/append-all.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { parseCalendarDate } from "../parser/date.js";
import { invalidDateError, syntaxError } from "../parser/syntax-error.js";
import { isAmountKind, pushAmount, sliceAmountTokens } from "./row-amount.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import { pushLotAndCost } from "./row-lot-and-cost.js";
import {
  closeBranch,
  findInLine,
  lineContentSpanOf,
  lineEnd,
  lineFirst,
  lineHas,
  openBranch,
  pushLifted,
  pushLiftedLines,
  tokenKind,
  tokenSpan,
  tokenText,
} from "./row-writer.js";
import type { RowContext } from "./row-writer.js";

// The rows twin of `../parser/transaction.ts` and `../parser/posting.ts`.

const UNSUPPORTED_ACCOUNT_PREFIXES = ["(", "[", "*", "!"];

const isCommentLine = (context: RowContext, line: number): boolean =>
  lineHas(context, line, TOKEN_KIND.comment) && !lineHas(context, line, TOKEN_KIND.account);

/** The line just after the consecutive comment lines from `from`, before `end`. */
function commentRunEnd(context: RowContext, from: number, end: number): number {
  let line = from;
  while (line < end && isCommentLine(context, line)) {
    line += 1;
  }
  return line;
}

/** Writes the posting on `line` and its comment lines before `commentEnd`, or explains why it does not read. */
function pushPosting(context: RowContext, line: number, commentEnd: number): readonly SpanIssue[] {
  const { writer } = context;
  const from = lineFirst(context, line);
  const to = lineEnd(context, line);
  const account = findInLine(context, line, TOKEN_KIND.account);
  if (account === -1) {
    return [
      syntaxError(
        "unexpected-text",
        "This line is not a posting",
        lineContentSpanOf(context, line),
      ),
    ];
  }
  let first = -1;
  for (let token = from; token < to && first === -1; token += 1) {
    first = isAmountKind(tokenKind(writer, token)) ? token : -1;
  }
  const amount = first === -1 ? undefined : sliceAmountTokens(writer, first, to);
  const accountText = tokenText(writer, account);
  if (UNSUPPORTED_ACCOUNT_PREFIXES.some((prefix) => accountText.startsWith(prefix))) {
    return [
      syntaxError(
        "unsupported",
        "Virtual postings and posting state are not supported",
        tokenSpan(writer, account),
      ),
    ];
  }
  const posting = openBranch(writer, BRANCH_KIND.posting);
  if (amount === undefined) {
    pushLifted(writer, from, to);
  } else {
    pushLifted(writer, from, amount.start);
    const posted = pushAmount(writer, amount);
    if (!posted.ok) {
      return posted.diagnostics;
    }
    const tail = pushLotAndCost(writer, posted.amount, amount.end, to);
    if (!tail.ok) {
      return tail.diagnostics;
    }
    pushLifted(writer, tail.end, to);
  }
  pushLiftedLines(context, line + 1, commentEnd);
  closeBranch(writer, posting);
  return [];
}

/** Writes an entry of `kind` whose header is `header`, then its postings and comment lines to `end`. */
function pushPostingEntry(
  context: RowContext,
  kind: number,
  header: number,
  end: number,
  diagnostics: SpanIssue[],
): void {
  const { writer } = context;
  const entry = openBranch(writer, kind);
  pushLifted(writer, lineFirst(context, header), lineEnd(context, header));
  const leadingEnd = commentRunEnd(context, header + 1, end);
  pushLiftedLines(context, header + 1, leadingEnd);
  let line = leadingEnd;
  while (line < end) {
    const commentEnd = commentRunEnd(context, line + 1, end);
    appendAll(diagnostics, pushPosting(context, line, commentEnd));
    line = commentEnd;
  }
  closeBranch(writer, entry);
}

/**
 * Writes the transaction whose header is `header` and whose indented lines run to `end`,
 * or returns every reason it does not read. Rows written before a failure are the caller's
 * to discard.
 */
export function pushTransaction(
  context: RowContext,
  header: number,
  end: number,
): readonly SpanIssue[] {
  const { writer } = context;
  const headerFirst = lineFirst(context, header);
  const diagnostics: SpanIssue[] = [];
  if (parseCalendarDate(tokenText(writer, headerFirst)) === undefined) {
    diagnostics.push(invalidDateError(tokenSpan(writer, headerFirst)));
  }
  pushPostingEntry(context, BRANCH_KIND.transaction, header, end, diagnostics);
  return diagnostics;
}

/**
 * Writes the periodic transaction whose `~` header is `header` and whose indented lines run to
 * `end`, read by a transaction's grammar, or returns every reason it does not read. Its period is
 * one token the core does not read; rows written before a failure are the caller's to discard.
 */
export function pushPeriodicTransaction(
  context: RowContext,
  header: number,
  end: number,
): readonly SpanIssue[] {
  const diagnostics: SpanIssue[] = [];
  pushPostingEntry(context, BRANCH_KIND["periodic-transaction"], header, end, diagnostics);
  return diagnostics;
}

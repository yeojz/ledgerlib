import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { decimalMarkAt, isCommodityWord, measureAmount } from "./row-lexer.js";
import type { Span } from "../diagnostics/span.js";
import { parseClockTime } from "../parser/clock-time.js";
import { parseCalendarDate } from "../parser/date.js";
import { invalidDateError, syntaxError } from "../parser/syntax-error.js";
import { inDecimalMark } from "../amount/number-format.js";
import { isAmountKind, pushAmount } from "./row-amount.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import {
  closeBranch,
  findInLine,
  lineContentSpanOf,
  lineEnd,
  lineFirst,
  openBranch,
  pushLifted,
  tokenEnd,
  tokenKind,
  tokenSpan,
  tokenStart,
  tokenText,
} from "./row-writer.js";
import type { RowContext } from "./row-writer.js";

// The rows twin of `../parser/price.ts`.

const TIME_MESSAGE =
  "Write the time as HH:MM:SS, with an hour up to 23 and minutes and seconds up to 59";

const incompleteMessage = (missing: string): string =>
  `A P directive needs a date, a commodity and a price; ${missing} is missing`;

const NOTE_START = /(?<![^ \t]);/;

type Word = { readonly text: string; readonly span: Span };

function wordsOf(text: string, start: number): Word[] {
  return [...text.matchAll(/[^ \t]+/g)].map((match) => ({
    text: match[0],
    span: { start: start + match.index, end: start + match.index + match[0].length },
  }));
}

function argumentOfUnreadableLine(
  context: RowContext,
  header: number,
): { readonly text: string; readonly start: number } {
  const { writer } = context;
  const argument = findInLine(context, header, TOKEN_KIND.argument);
  if (argument === -1) {
    return { text: "", start: tokenEnd(writer, lineFirst(context, header)) };
  }
  const argumentText = tokenText(writer, argument);
  const note = NOTE_START.exec(argumentText);
  const text = note === null ? argumentText : argumentText.slice(0, note.index);
  return { text: text.trimEnd(), start: tokenStart(writer, argument) };
}

function explainUnreadableLine(context: RowContext, header: number): SpanIssue[] {
  const { text, start } = argumentOfUnreadableLine(context, header);
  const words = wordsOf(text, start);
  const keywordSpan = tokenSpan(context.writer, lineFirst(context, header));
  const [date, ...afterDate] = words;
  if (date === undefined) {
    return [syntaxError("incomplete-price", incompleteMessage("the date"), keywordSpan)];
  }
  if (parseCalendarDate(date.text) === undefined) {
    return [invalidDateError(date.span)];
  }
  const timeWord = afterDate[0];
  const hasTime = timeWord !== undefined && /^\d/.test(timeWord.text);
  if (hasTime && parseClockTime(timeWord.text) === undefined) {
    return [syntaxError("invalid-time", TIME_MESSAGE, timeWord.span)];
  }
  const [commodity, ...afterCommodity] = hasTime ? afterDate.slice(1) : afterDate;
  if (commodity === undefined) {
    return [syntaxError("incomplete-price", incompleteMessage("the commodity"), date.span)];
  }
  if (!isCommodityWord(commodity.text)) {
    return [
      syntaxError(
        "invalid-commodity",
        "Write the commodity without quotes, digits or operator characters",
        commodity.span,
      ),
    ];
  }
  const amountWord = afterCommodity[0];
  if (amountWord === undefined) {
    return [syntaxError("incomplete-price", incompleteMessage("the price"), commodity.span)];
  }
  const amountText = text.slice(amountWord.span.start - start);
  const decimalMark = decimalMarkAt(
    context.writer.decimalMark,
    context.writer.markSwitches,
    amountWord.span.start,
  );
  const amountLength = measureAmount(amountText, decimalMark);
  if (amountLength === 0) {
    return [
      syntaxError(
        "invalid-amount",
        `The price must be one amount, such as $${inDecimalMark("20.00", decimalMark)}`,
        amountWord.span,
      ),
    ];
  }
  const trailing = amountText.slice(amountLength);
  const trailingStart =
    amountWord.span.start + amountLength + (trailing.length - trailing.trimStart().length);
  return [
    syntaxError("unexpected-text", "Nothing may follow the price except a ; note", {
      start: trailingStart,
      end: start + text.length,
    }),
  ];
}

/**
 * Writes the directive of a `P` header line, or returns why it does not read as a price.
 * Rows written before a failure are the caller's to discard.
 */
export function pushPriceHeader(context: RowContext, header: number): readonly SpanIssue[] {
  const { writer } = context;
  const from = lineFirst(context, header);
  const to = lineEnd(context, header);
  const date = findInLine(context, header, TOKEN_KIND.date);
  const commodity = findInLine(context, header, TOKEN_KIND.commodity);
  const number = findInLine(context, header, TOKEN_KIND.number);
  if (date === -1 || commodity === -1 || number === -1) {
    return explainUnreadableLine(context, header);
  }
  let amountStart = commodity + 1;
  while (amountStart < to && tokenKind(writer, amountStart) === TOKEN_KIND.whitespace) {
    amountStart += 1;
  }
  let amountEnd = to;
  while (amountEnd > from && !isAmountKind(tokenKind(writer, amountEnd - 1))) {
    amountEnd -= 1;
  }
  if (parseCalendarDate(tokenText(writer, date)) === undefined) {
    return [invalidDateError(tokenSpan(writer, date))];
  }
  const time = findInLine(context, header, TOKEN_KIND.time);
  if (time !== -1 && parseClockTime(tokenText(writer, time)) === undefined) {
    return [syntaxError("invalid-time", TIME_MESSAGE, tokenSpan(writer, time))];
  }
  const directive = openBranch(writer, BRANCH_KIND.directive);
  pushLifted(writer, from, amountStart);
  const amount = pushAmount(writer, { start: amountStart, number, end: amountEnd });
  if (!amount.ok) {
    return amount.diagnostics;
  }
  pushLifted(writer, amountEnd, to);
  closeBranch(writer, directive);
  return [];
}

/** Ledger rejects any indented line under a `P` line, a comment included. */
export function explainIndentedPriceLine(context: RowContext, line: number): SpanIssue {
  const { writer } = context;
  let content = lineFirst(context, line);
  const end = lineEnd(context, line);
  while (
    content < end &&
    (tokenKind(writer, content) === TOKEN_KIND.whitespace ||
      tokenKind(writer, content) === TOKEN_KIND.newline)
  ) {
    content += 1;
  }
  return syntaxError("indented-price-line", "A P directive takes no indented lines under it", {
    start: tokenStart(writer, content),
    end: lineContentSpanOf(context, line).end,
  });
}

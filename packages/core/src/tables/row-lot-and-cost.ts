import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { decimalMarkAt, isVirtualCostNote } from "./row-lexer.js";
import type { Span } from "../diagnostics/span.js";
import { parseCalendarDate } from "../parser/date.js";
import { invalidDateError, syntaxError } from "../parser/syntax-error.js";
import type { SyntaxRule } from "../parser/syntax-error.js";
import { inDecimalMark } from "../amount/number-format.js";
import { pushAmount, sliceAmountTokens } from "./row-amount.js";
import type { AmountRead } from "./row-amount.js";
import { TOKEN_KIND } from "./row-kinds.js";
import { pushToken, tokenEnd, tokenKind, tokenSpan, tokenStart, tokenText } from "./row-writer.js";
import type { RowWriter } from "./row-writer.js";

// The rows twin of `../parser/lot-and-cost.ts`: the same checks in the same order, over
// token numbers, writing each token and price amount as it is read.

type Fields = {
  price?: { readonly fixated: boolean };
  date?: true;
  note?: true;
  cost?: true;
};

type Reader = {
  readonly writer: RowWriter;
  /** Just past the posting line's last token. */
  readonly limit: number;
  readonly posted: AmountRead;
  readonly fields: Fields;
  index: number;
};

type Step =
  | { readonly status: "next" }
  | { readonly status: "halt" }
  | { readonly status: "error"; readonly diagnostics: readonly SpanIssue[] };

type PriceRead =
  | { readonly status: "price"; readonly fixated: boolean; readonly amount: AmountRead }
  | { readonly status: "none" }
  | Exclude<Step, { status: "next" }>;

const NEXT = { status: "next" } as const;
const HALT = { status: "halt" } as const;

const issue = (diagnostic: SpanIssue): Step => ({ status: "error", diagnostics: [diagnostic] });

const unsupported = (message: string, span: Span): Step =>
  issue(syntaxError("unsupported", message, span));

/** The kind of the token at `token`, or -1 past the line. */
const kindAt = (reader: Reader, token: number): number =>
  token < reader.limit ? tokenKind(reader.writer, token) : -1;

const peek = (reader: Reader): number => kindAt(reader, reader.index);

function take(reader: Reader): void {
  pushToken(reader.writer, reader.index);
  reader.index += 1;
}

function skipBlanks(reader: Reader): void {
  while (peek(reader) === TOKEN_KIND.whitespace) {
    take(reader);
  }
}

const startsField = (kind: number): boolean =>
  kind !== -1 &&
  kind !== TOKEN_KIND.comment &&
  kind !== TOKEN_KIND.newline &&
  kind !== TOKEN_KIND.invalid;

/** Just past the tokens after `first` that belong to the same fields. */
function fieldsEnd(reader: Reader, first: number): number {
  let token = first + 1;
  while (startsField(kindAt(reader, token))) {
    token += 1;
  }
  return token;
}

/** The last token in `[from, to)` that is not a blank, or `fallback`. */
function lastContent(reader: Reader, from: number, to: number, fallback: number): number {
  for (let token = to - 1; token >= from; token -= 1) {
    if (kindAt(reader, token) !== TOKEN_KIND.whitespace) {
      return token;
    }
  }
  return fallback;
}

const spanBetween = (reader: Reader, first: number, last: number): Span => ({
  start: tokenStart(reader.writer, first),
  end: tokenEnd(reader.writer, last),
});

function textFrom(reader: Reader, first: number): Span {
  return spanBetween(
    reader,
    first,
    lastContent(reader, first + 1, fieldsEnd(reader, first), first),
  );
}

function bracesFrom(reader: Reader, open: number): Span {
  const end = fieldsEnd(reader, open);
  let closing = -1;
  for (let token = open + 1; token < end && closing === -1; token += 1) {
    closing = kindAt(reader, token) === TOKEN_KIND["lot-close"] ? token : -1;
  }
  if (closing === -1) {
    return textFrom(reader, open);
  }
  let last = closing;
  while (last + 1 < end && kindAt(reader, last + 1) === TOKEN_KIND["lot-close"]) {
    last += 1;
  }
  return spanBetween(reader, open, last);
}

const isPriceKind = (kind: number): boolean =>
  kind === TOKEN_KIND.whitespace ||
  kind === TOKEN_KIND.fixation ||
  kind === TOKEN_KIND.sign ||
  kind === TOKEN_KIND.commodity ||
  kind === TOKEN_KIND.number;

function markerThroughPrice(reader: Reader, marker: number): Span {
  const end = fieldsEnd(reader, marker);
  let priceEnd = marker + 1;
  while (priceEnd < end && isPriceKind(kindAt(reader, priceEnd))) {
    priceEnd += 1;
  }
  return spanBetween(reader, marker, lastContent(reader, marker + 1, priceEnd, marker));
}

function readPrice(reader: Reader): PriceRead {
  skipBlanks(reader);
  const fixated = peek(reader) === TOKEN_KIND.fixation;
  if (fixated) {
    take(reader);
    skipBlanks(reader);
  }
  const slice = sliceAmountTokens(reader.writer, reader.index, reader.limit);
  if (slice === undefined) {
    return peek(reader) === TOKEN_KIND.invalid ? HALT : { status: "none" };
  }
  const amount = pushAmount(reader.writer, slice);
  if (!amount.ok) {
    return { status: "error", diagnostics: amount.diagnostics };
  }
  reader.index = slice.end;
  return { status: "price", fixated, amount: amount.amount };
}

type PriceFault = "no-commodity" | "negative" | "same-commodity";

type Rejection = {
  readonly rule: SyntaxRule;
  // A message with an example price takes it, written in the mark in force where the price is.
  readonly message: string | ((example: string) => string);
};

function priceFault(posted: AmountRead, price: AmountRead): PriceFault | undefined {
  if (price.commodity === "") {
    return "no-commodity";
  }
  if (price.negative) {
    return "negative";
  }
  return price.commodity === posted.commodity ? "same-commodity" : undefined;
}

/** The price a message's example writes, in the decimal mark in force where the price is. */
function examplePrice(writer: RowWriter, at: number): string {
  return `USD ${inDecimalMark("20.00", decimalMarkAt(writer.decimalMark, writer.markSwitches, at))}`;
}

const LOT_PRICE_REJECTIONS: Readonly<Record<PriceFault, Rejection>> = {
  "no-commodity": {
    rule: "unsupported",
    message: (example) => `A lot price needs a commodity, such as {${example}}`,
  },
  negative: {
    rule: "unsupported",
    message: "A negative lot price is not supported; write the price as a positive amount",
  },
  "same-commodity": {
    rule: "unsupported",
    message:
      "A lot price in the commodity of the posting amount is not supported; write it in the commodity paid",
  },
};

const COST_REJECTIONS: Readonly<Record<PriceFault, Rejection>> = {
  "no-commodity": {
    rule: "unsupported",
    message: (example) => `A cost needs a commodity, such as @ ${example}`,
  },
  negative: {
    rule: "invalid-cost",
    message: "A cost cannot be negative; write it as a positive amount",
  },
  "same-commodity": {
    rule: "invalid-cost",
    message: "A cost must be in a different commodity from the posting amount",
  },
};

function rejectPrice(
  reader: Reader,
  amount: AmountRead,
  rejections: Readonly<Record<PriceFault, Rejection>>,
): Step | undefined {
  const fault = priceFault(reader.posted, amount);
  if (fault === undefined) {
    return undefined;
  }
  const { rule, message } = rejections[fault];
  const text =
    typeof message === "string" ? message : message(examplePrice(reader.writer, amount.start));
  return issue(syntaxError(rule, text, amount));
}

function readLotPrice(reader: Reader, open: number): Step {
  skipBlanks(reader);
  if (peek(reader) === TOKEN_KIND["lot-open"]) {
    return unsupported(
      "A total lot price written {{price}} is not supported; write the price of one unit in single braces",
      bracesFrom(reader, open),
    );
  }
  if (reader.fields.price !== undefined) {
    return issue(
      syntaxError(
        "duplicate-lot-annotation",
        "A lot has one price; remove the extra {price}",
        bracesFrom(reader, open),
      ),
    );
  }
  const read = readPrice(reader);
  if (read.status === "none") {
    return issue(
      syntaxError(
        "missing-price",
        `Write a price inside the braces, such as {${examplePrice(reader.writer, open)}}`,
        bracesFrom(reader, open),
      ),
    );
  }
  if (read.status !== "price") {
    return read;
  }
  skipBlanks(reader);
  const closing = peek(reader);
  if (closing === TOKEN_KIND.invalid) {
    return HALT;
  }
  if (!startsField(closing)) {
    return issue(
      syntaxError("unclosed-lot-annotation", "Close the lot price with }", {
        start: tokenStart(reader.writer, open),
        end: read.amount.end,
      }),
    );
  }
  if (closing !== TOKEN_KIND["lot-close"]) {
    return issue(
      syntaxError(
        "unexpected-text",
        "Only one price goes inside the braces",
        textFrom(reader, reader.index),
      ),
    );
  }
  take(reader);
  const rejection = rejectPrice(reader, read.amount, LOT_PRICE_REJECTIONS);
  if (rejection !== undefined) {
    return rejection;
  }
  reader.fields.price = { fixated: read.fixated };
  return NEXT;
}

function readLotDate(reader: Reader, token: number): Step {
  const text = tokenText(reader.writer, token);
  const span = tokenSpan(reader.writer, token);
  if (!text.endsWith("]")) {
    return issue(syntaxError("unclosed-lot-annotation", "Close the lot date with ]", span));
  }
  if (reader.fields.date !== undefined) {
    return issue(
      syntaxError("duplicate-lot-annotation", "A lot has one date; remove the extra [date]", span),
    );
  }
  if (parseCalendarDate(text.slice(1, -1)) === undefined) {
    return issue(invalidDateError(span));
  }
  reader.fields.date = true;
  return NEXT;
}

function readLotNote(reader: Reader, token: number): Step {
  const text = tokenText(reader.writer, token);
  const span = tokenSpan(reader.writer, token);
  if (text.startsWith("((")) {
    return unsupported("A lot value expression written ((...)) is not supported; remove it", span);
  }
  if (!text.endsWith(")")) {
    return issue(syntaxError("unclosed-lot-annotation", "Close the lot note with )", span));
  }
  if (isVirtualCostNote(text)) {
    return unsupported(
      "A virtual cost written (@) or (@@) is not supported; write the cost with @ or @@",
      span,
    );
  }
  if (text.startsWith("(@")) {
    return issue(
      syntaxError(
        "invalid-lot-note",
        "A lot note cannot start with @; start the note with another character",
        span,
      ),
    );
  }
  if (reader.fields.note !== undefined) {
    return issue(
      syntaxError("duplicate-lot-annotation", "A lot has one note; remove the extra (note)", span),
    );
  }
  reader.fields.note = true;
  return NEXT;
}

function readCost(reader: Reader, marker: number): Step {
  if (reader.fields.cost !== undefined) {
    return issue(
      syntaxError("unexpected-text", "A posting has one cost", textFrom(reader, marker)),
    );
  }
  const read = readPrice(reader);
  if (read.status === "none") {
    return issue(
      syntaxError(
        "missing-price",
        `Write a price after the cost marker, such as @ ${examplePrice(reader.writer, marker)}`,
        markerThroughPrice(reader, marker),
      ),
    );
  }
  if (read.status !== "price") {
    return read;
  }
  const rejection = rejectPrice(reader, read.amount, COST_REJECTIONS);
  if (rejection !== undefined) {
    return rejection;
  }
  if (read.fixated && reader.fields.price?.fixated === false) {
    return unsupported(
      "A fixated cost with a lot price that is not fixated is not supported; write {=price} for the lot price",
      { start: tokenStart(reader.writer, marker), end: read.amount.end },
    );
  }
  reader.fields.cost = true;
  return NEXT;
}

function fieldSpan(reader: Reader, first: number): Span {
  const kind = kindAt(reader, first);
  if (kind === TOKEN_KIND["lot-open"]) {
    return bracesFrom(reader, first);
  }
  return kind === TOKEN_KIND["cost-marker"]
    ? markerThroughPrice(reader, first)
    : tokenSpan(reader.writer, first);
}

function readField(reader: Reader, first: number): Step {
  const kind = kindAt(reader, first);
  const isLotField =
    kind === TOKEN_KIND["lot-open"] ||
    kind === TOKEN_KIND["lot-date"] ||
    kind === TOKEN_KIND["lot-note"];
  if (kind !== TOKEN_KIND["cost-marker"] && !isLotField) {
    return issue(
      syntaxError(
        "unexpected-text",
        "This text is not part of the journal syntax",
        textFrom(reader, first),
      ),
    );
  }
  if (reader.posted.commodity === "") {
    return unsupported(
      "A cost or lot annotation needs an amount with a commodity, such as 10 ACME",
      fieldSpan(reader, first),
    );
  }
  if (kind !== TOKEN_KIND["cost-marker"] && reader.fields.cost !== undefined) {
    return unsupported(
      "A lot annotation after the cost is not supported; write it before the cost",
      fieldSpan(reader, first),
    );
  }
  take(reader);
  if (kind === TOKEN_KIND["cost-marker"]) {
    return readCost(reader, first);
  }
  if (kind === TOKEN_KIND["lot-open"]) {
    return readLotPrice(reader, first);
  }
  return kind === TOKEN_KIND["lot-date"] ? readLotDate(reader, first) : readLotNote(reader, first);
}

export type LotAndCostResult =
  | { readonly ok: true; readonly end: number }
  | { readonly ok: false; readonly diagnostics: readonly SpanIssue[] };

/**
 * Reads the lot annotation and cost after the posted amount, from token `start` up to the
 * line's `limit`, writing each token and price amount; returns the token just past them.
 */
export function pushLotAndCost(
  writer: RowWriter,
  posted: AmountRead,
  start: number,
  limit: number,
): LotAndCostResult {
  const reader: Reader = { writer, limit, posted, fields: {}, index: start };
  for (;;) {
    skipBlanks(reader);
    if (!startsField(peek(reader))) {
      break;
    }
    const step = readField(reader, reader.index);
    if (step.status === "error") {
      return { ok: false, diagnostics: step.diagnostics };
    }
    if (step.status === "halt") {
      break;
    }
  }
  return { ok: true, end: reader.index };
}

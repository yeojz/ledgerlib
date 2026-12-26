import type { SpanIssue } from "../diagnostics/diagnostic.js";
import type { Span } from "../diagnostics/span.js";

export type SyntaxRule =
  | "unexpected-text"
  | "invalid-date"
  | "invalid-amount"
  | "invalid-time"
  | "invalid-commodity"
  | "incomplete-price"
  | "indented-price-line"
  | "unsupported"
  | "missing-price"
  | "invalid-cost"
  | "invalid-lot-note"
  | "duplicate-lot-annotation"
  | "unclosed-lot-annotation"
  | "orphan-line"
  | "unmatched-comment-block-end"
  | "number-format-in-part"
  | "number-format-after-amount"
  | "number-format-late"
  | "number-format-conflict";

export type SyntaxWarningRule = "unclosed-comment-block";

const syntaxCodes: {
  readonly [Rule in SyntaxRule | SyntaxWarningRule]: `syntax/${Rule}`;
} = {
  "unexpected-text": "syntax/unexpected-text",
  "invalid-date": "syntax/invalid-date",
  "invalid-amount": "syntax/invalid-amount",
  "invalid-time": "syntax/invalid-time",
  "invalid-commodity": "syntax/invalid-commodity",
  "incomplete-price": "syntax/incomplete-price",
  "indented-price-line": "syntax/indented-price-line",
  unsupported: "syntax/unsupported",
  "missing-price": "syntax/missing-price",
  "invalid-cost": "syntax/invalid-cost",
  "invalid-lot-note": "syntax/invalid-lot-note",
  "duplicate-lot-annotation": "syntax/duplicate-lot-annotation",
  "unclosed-lot-annotation": "syntax/unclosed-lot-annotation",
  "orphan-line": "syntax/orphan-line",
  "unmatched-comment-block-end": "syntax/unmatched-comment-block-end",
  "number-format-in-part": "syntax/number-format-in-part",
  "number-format-after-amount": "syntax/number-format-after-amount",
  "number-format-late": "syntax/number-format-late",
  "number-format-conflict": "syntax/number-format-conflict",
  "unclosed-comment-block": "syntax/unclosed-comment-block",
};

export function syntaxError(rule: SyntaxRule, message: string, location: Span): SpanIssue {
  return {
    severity: "error",
    code: syntaxCodes[rule],
    message,
    span: { start: location.start, end: location.end },
  };
}

export function invalidDateError(location: Span): SpanIssue {
  return syntaxError(
    "invalid-date",
    "Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999",
    location,
  );
}

export function syntaxWarning(rule: SyntaxWarningRule, message: string, location: Span): SpanIssue {
  return {
    severity: "warning",
    code: syntaxCodes[rule],
    message,
    span: { start: location.start, end: location.end },
  };
}

import { parseQuantity } from "../amount/amount.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { syntaxError } from "../parser/syntax-error.js";
import { BRANCH_KIND, TOKEN_KIND } from "./row-kinds.js";
import {
  closeBranch,
  openBranch,
  pushTokens,
  tokenKind,
  tokenDecimalMark,
  tokenSpan,
  tokenText,
} from "./row-writer.js";
import type { RowWriter } from "./row-writer.js";

/** Whether a token kind can be part of an amount: a sign, a commodity or a number. */
export const isAmountKind = (kind: number): boolean =>
  kind === TOKEN_KIND.sign || kind === TOKEN_KIND.commodity || kind === TOKEN_KIND.number;

/** The tokens `[start, end)` of one amount and the token holding its digits. */
export type AmountTokens = {
  readonly start: number;
  readonly number: number;
  readonly end: number;
};

/** What the checks on lot prices and costs read from an amount that builds. */
export type AmountRead = {
  readonly start: number;
  readonly end: number;
  readonly commodity: string;
  readonly negative: boolean;
};

export type AmountResult =
  | { readonly ok: true; readonly amount: AmountRead }
  | { readonly ok: false; readonly diagnostics: readonly SpanIssue[] };

/**
 * Cuts the amount that starts at token `start` out of the tokens before `limit`, as
 * `sliceAmount` does: `[sign] commodity [blanks] [sign] number` or `[sign] number [blanks commodity]`.
 */
export function sliceAmountTokens(
  writer: RowWriter,
  start: number,
  limit: number,
): AmountTokens | undefined {
  const kindAt = (token: number): number => (token < limit ? tokenKind(writer, token) : -1);
  let index = kindAt(start) === TOKEN_KIND.sign ? start + 1 : start;
  const prefixed = kindAt(index) === TOKEN_KIND.commodity;
  if (prefixed) {
    index += 1;
    index += kindAt(index) === TOKEN_KIND.whitespace ? 1 : 0;
    index += kindAt(index) === TOKEN_KIND.sign ? 1 : 0;
  }
  if (kindAt(index) !== TOKEN_KIND.number) {
    return undefined;
  }
  if (prefixed) {
    return { start, number: index, end: index + 1 };
  }
  const commodity = kindAt(index + 1) === TOKEN_KIND.whitespace ? index + 2 : index + 1;
  const end = kindAt(commodity) === TOKEN_KIND.commodity ? commodity + 1 : index + 1;
  return { start, number: index, end };
}

/** Checks an amount's tokens and, when they make an amount, writes its amount branch row. */
export function pushAmount(writer: RowWriter, tokens: AmountTokens): AmountResult {
  let hasSign = false;
  let commodity = "";
  let hasCommodity = false;
  for (let token = tokens.start; token < tokens.end; token += 1) {
    const kind = tokenKind(writer, token);
    if (kind === TOKEN_KIND.sign) {
      if (hasSign) {
        return {
          ok: false,
          diagnostics: [
            syntaxError("invalid-amount", "An amount has only one sign", tokenSpan(writer, token)),
          ],
        };
      }
      hasSign = true;
    } else if (kind === TOKEN_KIND.commodity && !hasCommodity) {
      hasCommodity = true;
      commodity = tokenText(writer, token);
    }
  }
  const parsed = parseQuantity(
    tokenText(writer, tokens.number),
    tokenDecimalMark(writer, tokens.number),
  );
  if (parsed === undefined) {
    return {
      ok: false,
      diagnostics: [
        syntaxError(
          "invalid-amount",
          "The number is not a valid quantity",
          tokenSpan(writer, tokens.number),
        ),
      ],
    };
  }
  const row = openBranch(writer, BRANCH_KIND.amount);
  pushTokens(writer, tokens.start, tokens.end);
  closeBranch(writer, row);
  return {
    ok: true,
    amount: {
      start: writer.start[row] ?? 0,
      end: writer.end[row] ?? 0,
      commodity,
      negative: hasSign && parsed.quantity > 0n,
    },
  };
}

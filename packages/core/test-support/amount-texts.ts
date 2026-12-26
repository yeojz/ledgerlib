import * as fc from "fast-check";
import type { Amount } from "../src/amount/amount.js";
import type { CommodityStyle } from "../src/amount/commodity-style.js";
import { parse } from "../src/parser/parser.js";

const signs = fc.constantFrom("", "", "-");
const commodities = fc.constantFrom("$", "SGD", "ACME", "\u00e9", "\u65e5", "A_B", "\u00a3");
const blanks = fc.constantFrom("", " ", "  ", "\t", " \t");
const numbers = fc.oneof(
  fc.stringMatching(/^[0-9]{1,4}$/u),
  fc.stringMatching(/^[0-9]{1,3}(,[0-9]{3}){0,6}(\.[0-9]{1,20})?$/u),
  fc.stringMatching(/^[0-9]{16,30}(\.[0-9]{1,4})?$/u),
  fc.stringMatching(/^[0-9][0-9,.]{0,8}$/u),
);

/** Amounts as postings write them: a commodity before or after the number, a sign, blanks. */
const writtenAmounts: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(signs, commodities, blanks, numbers)
    .map(([sign, commodity, blank, number]) => sign + commodity + blank + number),
  fc
    .tuple(commodities, blanks, signs, numbers)
    .map(([commodity, blank, sign, number]) => commodity + blank + sign + number),
  fc
    .tuple(signs, numbers, fc.option(fc.tuple(blanks, commodities), { nil: undefined }))
    .map(([sign, number, suffix]) => sign + number + (suffix === undefined ? "" : suffix.join(""))),
);

const leads = fc.constantFrom(" ", "\t", "\u0000", "-", "+", "--", '"', "x");
const tails = fc.constantFrom(
  " ",
  " @ $5",
  " @@ $5",
  " {$5}",
  " {=$5}",
  " [2024-01-01]",
  " (note)",
  " ; note",
  "\n  b  5",
  "\r",
  "\r\n",
  "\n",
  "\u0000",
  " 5",
  "-",
  " USD",
  '"',
);

/**
 * Texts shaped like amounts and like the near misses around them: written amounts; the same
 * with something before or after them (blanks, a sign, a cost, a lot, a note, a second line, a
 * carriage return, a control character); and free mixes of the parts, which give two signs,
 * signs on both sides of a prefix commodity, quoted and odd commodities and bad numbers.
 */
export const amountShapedTexts: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: writtenAmounts },
  {
    weight: 3,
    arbitrary: fc.oneof(
      fc.tuple(leads, writtenAmounts).map(([lead, amount]) => lead + amount),
      fc.tuple(writtenAmounts, tails).map(([amount, tail]) => amount + tail),
    ),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        fc.constantFrom("", "", " ", "\t", "\u0000"),
        fc.constantFrom("", "-", "--", "+"),
        fc.constantFrom("", "$", "SGD", '"A B"', "A1", "\u0007", "\u65e5"),
        fc.constantFrom("", " ", "\t"),
        fc.constantFrom("", "-"),
        fc.oneof(numbers, fc.constant("")),
        fc.constantFrom("", " ", "\t"),
        fc.constantFrom("", "USD", "-USD", "$"),
        fc.oneof(fc.constant(""), tails),
      )
      .map((parts) => parts.join("")),
  },
);

/** What reading an amount as a posting gives: its value and its style. */
export type AmountRead = { readonly value: Amount; readonly style: CommodityStyle };

const postingPrefix = "2000-01-01 x\n  a  ";

/**
 * Reads `text` as the amount of a one-posting transaction, through the whole parse: the
 * amount must start where the text starts and end where it ends, with no diagnostic, lot,
 * cost or note. The reference for `parseAmount` over arbitrary text.
 */
export function amountByPosting(text: string): AmountRead | undefined {
  const source = postingPrefix + text;
  const { tables, diagnostics } = parse(source);
  const [transaction, ...others] = tables.transactions;
  if (diagnostics.length > 0 || transaction === undefined || others.length > 0) {
    return undefined;
  }
  const [posting, ...rest] = transaction.postings;
  const amount = posting?.amount;
  if (posting === undefined || rest.length > 0 || amount === undefined) {
    return undefined;
  }
  if (amount.start !== postingPrefix.length || amount.end !== source.length) {
    return undefined;
  }
  if (posting.lot !== undefined || posting.cost !== undefined || posting.comments.length > 0) {
    return undefined;
  }
  return { value: amount.value, style: amount.style };
}

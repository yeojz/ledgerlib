import { parseQuantity } from "./amount.js";
import type { Amount } from "./amount.js";
import { numberMarksOf, type CommodityStyle, type DecimalMark } from "./commodity-style.js";
import { TOKEN_KIND } from "../tables/row-kinds.js";
import { amountTokensOf, groupMarkOf } from "../tables/row-lexer.js";

type AmountRead = { readonly value: Amount; readonly style: CommodityStyle };

/** Reads `text` as exactly one amount, as a posting reads its amount; undefined otherwise. */
function readAmount(text: string, decimalMark: DecimalMark): AmountRead | undefined {
  const { kind, start, end, count } = amountTokensOf(text, decimalMark);
  if (count === 0 || end[count - 1] !== text.length) {
    return undefined;
  }
  let signs = 0;
  let commodity: string | undefined;
  let commodityIndex = -1;
  let numberIndex = -1;
  let spaced = false;
  for (let index = 0; index < count; index += 1) {
    const tokenKind = kind[index];
    if (tokenKind === TOKEN_KIND.sign) {
      signs += 1;
    } else if (tokenKind === TOKEN_KIND.number) {
      numberIndex = index;
    } else if (tokenKind === TOKEN_KIND.commodity && commodity === undefined) {
      commodity = text.slice(start[index], end[index]);
      commodityIndex = index;
    } else if (tokenKind === TOKEN_KIND.whitespace) {
      spaced = true;
    }
  }
  if (signs > 1 || numberIndex === -1) {
    return undefined;
  }
  const number = text.slice(start[numberIndex], end[numberIndex]);
  const parsed = parseQuantity(number, decimalMark);
  if (parsed === undefined) {
    return undefined;
  }
  const name = commodity ?? "";
  return {
    value: {
      quantity: signs === 1 ? -parsed.quantity : parsed.quantity,
      scale: parsed.scale,
      commodity: name,
    },
    style: {
      commodity: name,
      placement: commodityIndex !== -1 && commodityIndex < numberIndex ? "prefix" : "suffix",
      spaced,
      ...numberMarksOf(decimalMark, number.includes(groupMarkOf(decimalMark))),
      precision: parsed.scale,
    },
  };
}

/**
 * The amount that `text` is exactly, written as a posting writes it in a journal whose decimal
 * mark is `decimalMark`: a commodity before or after the number, the other mark between groups of
 * three digits, a sign. Undefined for anything else, including blanks around it, a second amount,
 * trailing words and a note. A number with no commodity reads with the empty commodity, as it
 * does in a posting. A plugin reading an amount from a journal's text passes the journal's
 * `numberFormat.decimalMark`.
 */
export function parseAmount(text: string, decimalMark: DecimalMark = "."): Amount | undefined {
  return readAmount(text, decimalMark)?.value;
}

/** How `text` writes its amount, for exactly the texts `parseAmount` reads. */
export function parseAmountStyle(
  text: string,
  decimalMark: DecimalMark = ".",
): CommodityStyle | undefined {
  return readAmount(text, decimalMark)?.style;
}

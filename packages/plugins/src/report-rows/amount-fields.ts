import type { Amount, CommodityStyle, DecimalMark } from "@ledgerlib/core";
import { formatAmount } from "../amount/format-amount.js";
import { lowestTerms, rationalOfAmount, roundedAmountOf } from "../rational/rational.js";
import type { ExactAmount, Rational } from "../rational/rational.js";

/** An exact value as plain data: a numerator and a denominator in lowest terms, each as text, the sign on the numerator. */
export type FractionFields = {
  readonly numerator: string;
  readonly denominator: string;
};

/**
 * An amount as plain data: its commodity and a plain decimal quantity such as "-50.00", without
 * group marks, and, only when that decimal was rounded because the value's decimals never end,
 * the exact value as its `fraction`.
 */
export type AmountFields = {
  readonly commodity: string;
  readonly quantity: string;
  readonly fraction?: FractionFields;
};

/**
 * An amount as a report shows it, rounded to its commodity's display precision, with the exact
 * value it was rounded from when that differs, so its row can carry more places than its text.
 */
export type ShownAmount = Amount & { readonly exact?: Rational };

type Styles = ReadonlyMap<string, CommodityStyle>;

/** The quantity as a plain decimal at its own scale, with no grouping; a zero has no sign. */
export function plainQuantityOf({ quantity, scale }: Pick<Amount, "quantity" | "scale">): string {
  const sign = quantity < 0n ? "-" : "";
  const digits = (quantity < 0n ? -quantity : quantity).toString().padStart(scale + 1, "0");
  return scale === 0
    ? `${sign}${digits}`
    : `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** The fewest decimal places that hold `value` exactly, or undefined when its decimals never end. */
function placesOf({ denominator }: Rational): number | undefined {
  let rest = denominator < 0n ? -denominator : denominator;
  let twos = 0;
  let fives = 0;
  while (rest % 2n === 0n) {
    rest /= 2n;
    twos += 1;
  }
  while (rest % 5n === 0n) {
    rest /= 5n;
    fives += 1;
  }
  return rest === 1n ? Math.max(twos, fives) : undefined;
}

/** The amount without the zeros it ends in beyond `places`. */
function trimmed(amount: Amount, places: number): Amount {
  let { quantity, scale } = amount;
  while (scale > places && quantity % 10n === 0n) {
    quantity /= 10n;
    scale -= 1;
  }
  return { ...amount, quantity, scale };
}

/** The fraction of a value already in lowest terms. */
function fractionOf({ numerator, denominator }: Rational): FractionFields {
  return { numerator: numerator.toString(), denominator: denominator.toString() };
}

/**
 * The fields of a row's amount: a value whose decimals end is given in full, with at
 * least the places its text shows and no zeros beyond them, whatever the cap. A value whose decimals
 * never end is rounded half away from zero at the larger of `decimalsMax` and the places its text
 * shows, with its exact value beside it as `fraction`.
 */
export function exactRowFieldsOf(
  { commodity, quantity: given }: ExactAmount,
  styles: Styles,
  decimalsMax: number,
): AmountFields {
  const quantity = lowestTerms(given);
  const places = placesOf(quantity);
  const shown = commodity === "" ? 0 : (styles.get(commodity)?.precision ?? 0);
  if (places !== undefined) {
    const scale = Math.max(places, shown);
    return {
      commodity,
      quantity: plainQuantityOf(trimmed(roundedAmountOf(quantity, commodity, scale), shown)),
    };
  }
  const scale = Math.max(decimalsMax, shown);
  return {
    commodity,
    quantity: plainQuantityOf(trimmed(roundedAmountOf(quantity, commodity, scale), shown)),
    fraction: fractionOf(quantity),
  };
}

/** The fields of a report row's amount, from the exact value it holds. */
export function rowFieldsOf(
  amount: ShownAmount,
  styles: Styles,
  decimalsMax: number,
): AmountFields {
  if (amount.exact === undefined) {
    // An amount's own decimals end, so it is given in full without division: most rows take this path.
    const shown = amount.commodity === "" ? 0 : (styles.get(amount.commodity)?.precision ?? 0);
    const padded =
      amount.scale >= shown
        ? amount
        : {
            ...amount,
            quantity: amount.quantity * 10n ** BigInt(shown - amount.scale),
            scale: shown,
          };
    return { commodity: amount.commodity, quantity: plainQuantityOf(trimmed(padded, shown)) };
  }
  return exactRowFieldsOf(
    { commodity: amount.commodity, quantity: amount.exact ?? rationalOfAmount(amount) },
    styles,
    decimalsMax,
  );
}

/** The amount's printed text and its row fields: the text rounded to the display precision, the row under the decimals cap. */
export function formattedAmountOf(
  amount: ShownAmount,
  styles: Styles,
  decimalMark: DecimalMark,
  decimalsMax: number,
): { readonly text: string; readonly fields: AmountFields } {
  return {
    text: formatAmount(amount, styles, decimalMark),
    fields: rowFieldsOf(amount, styles, decimalsMax),
  };
}

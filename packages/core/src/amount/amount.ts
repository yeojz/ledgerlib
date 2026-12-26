import type { DecimalMark } from "./commodity-style.js";

/**
 * An exact decimal: the value is `quantity / 10 ** scale`. Plain data so that
 * amounts survive `structuredClone` and can be attached to annotations.
 */
export type Amount = {
  readonly quantity: bigint;
  readonly scale: number;
  readonly commodity: string;
};

// Groups of exactly three digits after a lead of one to three, then the decimal mark and digits.
const QUANTITY_PATTERNS: Readonly<Record<DecimalMark, RegExp>> = {
  ".": /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/,
  ",": /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d+))?$/,
};

/** The number `text` writes with `decimalMark` and the other mark between groups; undefined for anything else. */
export function parseQuantity(
  text: string,
  decimalMark: DecimalMark,
): { quantity: bigint; scale: number } | undefined {
  const match = QUANTITY_PATTERNS[decimalMark].exec(text);
  if (match === null) {
    return undefined;
  }
  const whole = (match[1] ?? "").replaceAll(decimalMark === "." ? "," : ".", "");
  const fraction = match[2] ?? "";
  return { quantity: BigInt(whole + fraction), scale: fraction.length };
}

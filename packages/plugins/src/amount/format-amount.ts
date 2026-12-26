import type { Amount, CommodityStyle, DecimalMark, GroupMark } from "@ledgerlib/core";

function roundHalfAwayFromZero(magnitude: bigint, dropDigits: number): bigint {
  const divisor = 10n ** BigInt(dropDigits);
  const quotient = magnitude / divisor;
  return (magnitude % divisor) * 2n >= divisor ? quotient + 1n : quotient;
}

function magnitudeAtPrecision(amount: Amount, precision: number): bigint {
  const magnitude = amount.quantity < 0n ? -amount.quantity : amount.quantity;
  if (amount.scale <= precision) {
    return magnitude * 10n ** BigInt(precision - amount.scale);
  }
  return roundHalfAwayFromZero(magnitude, amount.scale - precision);
}

function groupThousands(digits: string, groupMark: GroupMark): string {
  return digits.replace(/\B(?=(\d{3})+$)/g, groupMark);
}

function renderNumber(
  magnitude: bigint,
  precision: number,
  decimalMark: DecimalMark,
  groupMark: GroupMark | null,
): string {
  const digits = magnitude.toString().padStart(precision + 1, "0");
  const wholeDigits = digits.slice(0, digits.length - precision);
  const whole = groupMark === null ? wholeDigits : groupThousands(wholeDigits, groupMark);
  return precision === 0
    ? whole
    : `${whole}${decimalMark}${digits.slice(digits.length - precision)}`;
}

// Observed on the ledger 3.4.1 binary: an amount without a commodity prints its
// exact value with trailing fraction zeros dropped and no group mark, whatever
// the other bare amounts in the journal look like, and under --decimal-comma with
// a comma before its decimals.
function formatBareAmount(amount: Amount, decimalMark: DecimalMark): string {
  let quantity = amount.quantity;
  let scale = amount.scale;
  while (scale > 0 && quantity % 10n === 0n) {
    quantity /= 10n;
    scale -= 1;
  }
  const magnitude = quantity < 0n ? -quantity : quantity;
  const sign = quantity < 0n ? "-" : "";
  return `${sign}${renderNumber(magnitude, scale, decimalMark, null)}`;
}

function styleOf(amount: Amount, styles: ReadonlyMap<string, CommodityStyle>): CommodityStyle {
  const style = styles.get(amount.commodity);
  if (style === undefined) {
    throw new RangeError(`No style for commodity ${amount.commodity}`);
  }
  return style;
}

function withCommodity(amount: Amount, style: CommodityStyle, number: string): string {
  const gap = style.spaced ? " " : "";
  if (style.placement === "prefix") {
    return `${amount.commodity}${gap}${number}`;
  }
  return `${number}${gap}${amount.commodity}`;
}

/** The sign and the digits an amount shows at its commodity's precision, in its style's marks. */
function roundedNumber(amount: Amount, style: CommodityStyle): string {
  const magnitude = magnitudeAtPrecision(amount, style.precision);
  const sign = amount.quantity < 0n && magnitude !== 0n ? "-" : "";
  return `${sign}${renderNumber(magnitude, style.precision, style.decimalMark, style.groupMark)}`;
}

/**
 * An amount as a report prints it: in its commodity's style, or, without a commodity, exactly and
 * in `decimalMark`, the journal's decimal mark, a full stop when it is left out.
 */
export function formatAmount(
  amount: Amount,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark = ".",
): string {
  if (amount.commodity === "") {
    return formatBareAmount(amount, decimalMark);
  }
  const style = styleOf(amount, styles);
  return withCommodity(amount, style, roundedNumber(amount, style));
}

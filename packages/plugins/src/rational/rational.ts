import type { Amount } from "@ledgerlib/core";

/** An exact fraction in lowest terms with a positive denominator. */
export type Rational = { readonly numerator: bigint; readonly denominator: bigint };

/** An exact quantity of one commodity, such as a cost basis that need not terminate as a decimal. */
export type ExactAmount = { readonly commodity: string; readonly quantity: Rational };

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = absolute(left);
  let b = absolute(right);
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a;
}

function reduced(numerator: bigint, denominator: bigint): Rational {
  const divisor = greatestCommonDivisor(numerator, denominator);
  const sign = denominator < 0n ? -1n : 1n;
  return { numerator: (sign * numerator) / divisor, denominator: (sign * denominator) / divisor };
}

/** The value in lowest terms with a positive denominator, whatever form it was built in. */
export function lowestTerms(value: Rational): Rational {
  return reduced(value.numerator, value.denominator);
}

export const zeroRational: Rational = { numerator: 0n, denominator: 1n };

export const oneRational: Rational = { numerator: 1n, denominator: 1n };

export function negateRational(value: Rational): Rational {
  return { numerator: -value.numerator, denominator: value.denominator };
}

export function rationalOfAmount(amount: Amount): Rational {
  return reduced(amount.quantity, 10n ** BigInt(amount.scale));
}

export function addRationals(left: Rational, right: Rational): Rational {
  return reduced(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );
}

export function multiplyRationals(left: Rational, right: Rational): Rational {
  return reduced(left.numerator * right.numerator, left.denominator * right.denominator);
}

export function divideRationals(dividend: Rational, divisor: Rational): Rational {
  if (divisor.numerator === 0n) {
    throw new RangeError("Cannot divide by zero");
  }
  return reduced(
    dividend.numerator * divisor.denominator,
    dividend.denominator * divisor.numerator,
  );
}

/** Ties go away from zero, the rule `formatAmount` uses. */
export function roundedAmountOf(value: Rational, commodity: string, scale: number): Amount {
  const scaled = absolute(value.numerator) * 10n ** BigInt(scale);
  const magnitude = (2n * scaled + value.denominator) / (2n * value.denominator);
  return { quantity: value.numerator < 0n ? -magnitude : magnitude, scale, commodity };
}

function countFactor(value: bigint, factor: bigint): { count: number; rest: bigint } {
  let count = 0;
  let rest = value;
  while (rest % factor === 0n) {
    rest /= factor;
    count += 1;
  }
  return { count, rest };
}

export function exactAmountOf(value: Rational, commodity: string): Amount {
  const twos = countFactor(value.denominator, 2n);
  const fives = countFactor(twos.rest, 5n);
  if (fives.rest !== 1n) {
    throw new RangeError(`${value.numerator}/${value.denominator} is not a terminating decimal`);
  }
  const scale = Math.max(twos.count, fives.count);
  return {
    quantity: (value.numerator * 10n ** BigInt(scale)) / value.denominator,
    scale,
    commodity,
  };
}

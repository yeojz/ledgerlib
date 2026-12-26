/**
 * Arithmetic on quantities a pass reads from the amount column as doubles. A
 * double holds a quantity exactly only while it is a safe integer, so each function gives
 * `undefined` when an operand or its result is not one, and the caller redoes that
 * transaction with the bigint quantities of its views. Arithmetic on doubles without these
 * checks is not allowed anywhere.
 */
const isSafe = (value: number): boolean => Number.isSafeInteger(value);

const POWERS_OF_TEN: readonly number[] = Array.from({ length: 16 }, (_, digits) => 10 ** digits);

export function checkedProduct(left: number, right: number): number | undefined {
  if (!isSafe(left) || !isSafe(right)) {
    return undefined;
  }
  const product = left * right;
  return isSafe(product) ? product : undefined;
}

export function checkedSum(left: number, right: number): number | undefined {
  if (!isSafe(left) || !isSafe(right)) {
    return undefined;
  }
  const sum = left + right;
  return isSafe(sum) ? sum : undefined;
}

/** `quantity * 10 ** digits`, for bringing a quantity to a larger scale. */
export function checkedScale(quantity: number, digits: number): number | undefined {
  const factor = Number.isInteger(digits) ? POWERS_OF_TEN[digits] : undefined;
  return factor === undefined ? undefined : checkedProduct(quantity, factor);
}

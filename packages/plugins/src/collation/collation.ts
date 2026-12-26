// Ledger compares names as UTF-8 bytes, and that order equals code point order. Comparing UTF-16
// units would put an astral character such as U+1D400 before U+FF21, because it starts with a surrogate.
export function compareCodePoints(left: string, right: string): -1 | 0 | 1 {
  let leftIndex = 0;
  let rightIndex = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    // The bounds guard makes undefined unreachable; ?? 0 narrows the return type.
    const leftPoint = left.codePointAt(leftIndex) ?? 0;
    const rightPoint = right.codePointAt(rightIndex) ?? 0;
    if (leftPoint !== rightPoint) {
      return leftPoint < rightPoint ? -1 : 1;
    }

    // codePointAt combines a valid surrogate pair; lone surrogates remain one code unit.
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }

  if (leftIndex === left.length && rightIndex === right.length) {
    return 0;
  }
  return leftIndex === left.length ? -1 : 1;
}

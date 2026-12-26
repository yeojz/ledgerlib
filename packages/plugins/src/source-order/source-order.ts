import type { Span } from "@ledgerlib/core";

/** Yields the items of two lists, each already in file order, as one sequence in file order, without building a merged list. */
export function* inSourceOrder<A extends Span, B extends Span>(
  first: readonly A[],
  second: readonly B[],
): Generator<A | B> {
  let firstAt = 0;
  let secondAt = 0;
  for (;;) {
    const fromFirst = first[firstAt];
    const fromSecond = second[secondAt];
    if (
      fromFirst !== undefined &&
      (fromSecond === undefined || fromFirst.start < fromSecond.start)
    ) {
      yield fromFirst;
      firstAt += 1;
    } else if (fromSecond !== undefined) {
      yield fromSecond;
      secondAt += 1;
    } else {
      return;
    }
  }
}

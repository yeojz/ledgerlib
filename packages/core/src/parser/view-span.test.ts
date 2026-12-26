import { describe, expect, it } from "vitest";
import { onlyTransaction, readChecked } from "../../test-support/read-checked.js";

describe("view spans", () => {
  it("slices a posting's text from the source by its offsets", () => {
    const source = "2024-01-05 \u{20000}\n  A  7 SGD\n";
    const start = source.indexOf("  A");
    const [posting] = onlyTransaction(readChecked(source).tables).postings;

    expect(posting?.start).toBe(start);
    expect(posting?.end).toBe(source.length);
    expect(posting?.text).toBe(source.slice(start));
    expect(posting?.amount?.text).toBe("7 SGD");
  });

  it("gives every view in a transaction a nonempty span inside its entry", () => {
    const source =
      "2024-01-05 Shop  ; note: one\n  Assets:Cash  10 ACME {USD 2} @ USD 3  ; why\n  Equity\n";
    const transaction = onlyTransaction(readChecked(source).tables);
    const spans = [
      ...transaction.comments,
      ...transaction.postings,
      ...transaction.postings.flatMap((posting) => posting.comments),
      ...transaction.postings.flatMap((posting) =>
        [posting.amount, posting.lot?.price?.amount, posting.cost?.amount].filter(
          (amount) => amount !== undefined,
        ),
      ),
    ];
    expect(spans).toHaveLength(7);
    for (const span of spans) {
      expect(span.end).toBeGreaterThan(span.start);
      expect(span.start).toBeGreaterThanOrEqual(transaction.start);
      expect(span.end).toBeLessThanOrEqual(transaction.end);
    }
  });
});

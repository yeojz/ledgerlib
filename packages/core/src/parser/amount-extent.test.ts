import { describe, expect, it } from "vitest";
import type { PostingView } from "../tables/views.js";
import { codesAndTexts, onlyTransaction, readChecked } from "../../test-support/read-checked.js";

const journalOf = (written: string): string => `2024-01-05 Shop\n  A:B  ${written}\n`;

function postingOf(written: string): PostingView {
  const { tables, diagnostics } = readChecked(journalOf(written));
  expect(diagnostics).toEqual([]);
  const [posting] = onlyTransaction(tables).postings;
  if (posting === undefined) {
    throw new Error("expected a posting");
  }
  return posting;
}

describe("the extent of a posting amount", () => {
  it.each([
    ["$5", "$5"],
    ["-$5", "-$5"],
    ["$ -5", "$ -5"],
    ["USD 5.50", "USD 5.50"],
    ["-USD 5", "-USD 5"],
    ["5", "5"],
    ["-5 USD", "-5 USD"],
    ["5USD", "5USD"],
    ["1,000.50 EUR", "1,000.50 EUR"],
  ])("cuts %j out as %j", (written, text) => {
    expect(postingOf(written).amount?.text).toBe(text);
  });

  it("stops before text that follows the amount", () => {
    expect(postingOf("10 ACME {USD 20}").amount?.text).toBe("10 ACME");
  });

  it("starts the cost's amount after its marker", () => {
    expect(postingOf("5 X @ USD 20").cost?.amount.text).toBe("USD 20");
  });

  it("reads no amount where no number follows", () => {
    for (const [written, expected] of [
      ["5 X @ USD", [["syntax/missing-price", "@ USD"]]],
      ["{}", [["syntax/unexpected-text", "{}"]]],
    ] as const) {
      const source = journalOf(written);
      const { tables, diagnostics } = readChecked(source);
      expect(tables.entries.map((entry) => entry.kind)).toEqual(["invalid"]);
      expect(codesAndTexts(source, diagnostics)).toEqual(expected);
    }
  });
});

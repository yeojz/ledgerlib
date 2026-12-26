import { describe, expect, it } from "vitest";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import type { AmountView } from "../tables/views.js";
import { onlyTransaction, readChecked } from "../../test-support/read-checked.js";

const HEADER = "2024-01-05 Shop\n";
const LINE = "  A:B  ";

type AmountRead =
  | { readonly ok: true; readonly amount: AmountView }
  | { readonly ok: false; readonly diagnostics: readonly SpanIssue[] };

/** The amount written as `text` on a posting, or the diagnostics of the journal that holds it. */
const amountOf = (text: string): AmountRead => {
  const { tables, diagnostics } = readChecked(`${HEADER}${LINE}${text}\n`);
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }
  const amount = onlyTransaction(tables).postings[0]?.amount;
  if (amount === undefined) {
    throw new Error("no amount");
  }
  return { ok: true, amount };
};

/** A span within the posting line `LINE + text`, as offsets in the journal. */
const inLine = (start: number, end: number) => ({
  start: HEADER.length + start,
  end: HEADER.length + end,
});

describe("posting amounts", () => {
  it("reads a prefix symbol", () => {
    const result = amountOf("$1,234.50");
    expect(result.ok && result.amount.value).toEqual({
      quantity: 123450n,
      scale: 2,
      commodity: "$",
    });
    expect(result.ok && result.amount.style).toEqual({
      commodity: "$",
      placement: "prefix",
      spaced: false,
      decimalMark: ".",
      groupMark: ",",
      precision: 2,
    });
  });

  it("reads a spaced suffix code", () => {
    const result = amountOf("100.00 EUR");
    expect(result.ok && result.amount.style).toEqual({
      commodity: "EUR",
      placement: "suffix",
      spaced: true,
      decimalMark: ".",
      groupMark: null,
      precision: 2,
    });
  });

  it("negates for a sign before or after the symbol", () => {
    for (const text of ["-$5", "$-5", "-5 EUR"]) {
      const result = amountOf(text);
      expect(result.ok && result.amount.value.quantity).toBe(-5n);
    }
  });

  it("gives a bare number the empty commodity as a suffix", () => {
    const result = amountOf("42");
    expect(result.ok && result.amount.value.commodity).toBe("");
    expect(result.ok && result.amount.style.placement).toBe("suffix");
  });

  it("rejects two signs", () => {
    const result = amountOf("-$-5");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        code: "syntax/invalid-amount",
        span: inLine(9, 10),
      });
    }
  });

  it("rejects three signs as text that is not an amount", () => {
    const result = amountOf("---5");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        code: "syntax/unexpected-text",
        span: inLine(7, 11),
      });
    }
  });

  it("rejects a malformed number", () => {
    const result = amountOf("1,5, EUR");
    expect(!result.ok && result.diagnostics[0]?.span).toEqual(inLine(7, 11));
  });
});

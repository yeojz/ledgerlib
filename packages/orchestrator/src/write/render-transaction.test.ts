import { describe, expect, it } from "vitest";
import { defaultFormatStyle } from "@ledgerlib/plugins/internal";
import { renderCheckedTransaction, type TransactionRendering } from "./render-transaction.js";

const rendering: TransactionRendering = {
  fields: {
    date: "2024-01-04",
    payee: "Example Cafe",
    postings: [
      { account: "Expenses:Food", amount: { quantity: "1.500", commodity: "USD" } },
      { account: "Assets:Bank:Checking" },
    ],
  },
  identity: {
    uuid: "00000000-0000-4000-8000-000000000001",
    body: "UUID: 00000000-0000-4000-8000-000000000001",
  },
  styles: new Map(),
  layout: defaultFormatStyle,
  lineEnding: "\n",
  decimalMark: ".",
};

// The style of a dollar written with a full stop, which a decimal comma journal reads as groups.
const fullStopDollars: TransactionRendering["styles"] = new Map([
  [
    "USD",
    {
      commodity: "USD",
      placement: "suffix",
      spaced: true,
      decimalMark: ".",
      groupMark: null,
      precision: 2,
    },
  ],
]);

describe("renderCheckedTransaction", () => {
  it("reads the written text back with a full stop in a full-stop journal", () => {
    const rendered = renderCheckedTransaction(rendering);
    expect(rendered.ok && rendered.value).toContain("1.500 USD");
  });

  it("writes a quantity with no style in a decimal comma journal's mark, which reads it back", () => {
    const rendered = renderCheckedTransaction({ ...rendering, decimalMark: "," });
    expect(rendered.ok && rendered.value).toContain("1,500 USD");
  });

  // A style in the full stop, in a journal read with a decimal comma, writes 1.50 USD, read back as 150.
  it("refuses text that the journal would read as another amount", () => {
    const rendered = renderCheckedTransaction({
      ...rendering,
      styles: fullStopDollars,
      decimalMark: ",",
    });
    expect(rendered.ok).toBe(false);
    expect(rendered.ok ? undefined : rendered.failure).toEqual({
      message: expect.stringContaining('amount of "Expenses:Food"'),
      amounts: true,
    });
  });

  it("counts a cost among the amounts, so one the journal's style spoils is not the request's fault", () => {
    const rendered = renderCheckedTransaction({
      ...rendering,
      fields: {
        ...rendering.fields,
        postings: [
          {
            account: "Expenses:Food",
            amount: { quantity: "3", commodity: "ACME" },
            cost: { total: { quantity: "1.500", commodity: "USD" } },
          },
          { account: "Assets:Bank:Checking" },
        ],
      },
      styles: fullStopDollars,
      decimalMark: ",",
    });
    expect(rendered.ok ? undefined : rendered.failure).toEqual({
      message: expect.stringContaining('cost of "Expenses:Food"'),
      amounts: true,
    });
  });

  // A note holding a tag is the request's fault, whatever the journal's styles and mark.
  it("says when the amounts alone read back, so the failure is another field's", () => {
    const rendered = renderCheckedTransaction({
      ...rendering,
      fields: { ...rendering.fields, note: "kind: opening" },
    });
    expect(rendered.ok ? undefined : rendered.failure).toEqual({
      message: expect.stringMatching(/^The note would not read back/),
      amounts: false,
    });
  });
});

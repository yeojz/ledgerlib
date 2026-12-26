import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { amountByPosting, amountShapedTexts } from "../../test-support/amount-texts.js";
import { generatedJournals } from "../../test-support/journal-generator.js";
import { propertyParameters } from "../../test-support/property-parameters.js";
import { parseAmount, parseAmountStyle } from "./parse-amount.js";

describe("parseAmount", () => {
  it("reads a prefix commodity with a group mark", () => {
    expect(parseAmount("SGD 1,000.00")).toEqual({ quantity: 100000n, scale: 2, commodity: "SGD" });
  });

  it("reads a suffix commodity", () => {
    expect(parseAmount("10 ACME")).toEqual({ quantity: 10n, scale: 0, commodity: "ACME" });
    expect(parseAmount("10ACME")).toEqual({ quantity: 10n, scale: 0, commodity: "ACME" });
  });

  it("reads a sign before the commodity or between the commodity and the number", () => {
    expect(parseAmount("-SGD 5")).toEqual({ quantity: -5n, scale: 0, commodity: "SGD" });
    expect(parseAmount("SGD -5")).toEqual({ quantity: -5n, scale: 0, commodity: "SGD" });
    expect(parseAmount("-5 SGD")).toEqual({ quantity: -5n, scale: 0, commodity: "SGD" });
  });

  it("reads a bare number with the empty commodity, as a posting does", () => {
    expect(parseAmount("42")).toEqual({ quantity: 42n, scale: 0, commodity: "" });
  });

  it.each([
    "",
    "SGD",
    "words",
    "SGD 1 SGD 2",
    "SGD 100 extra",
    "SGD 100 ; note",
    " SGD 100",
    "SGD 100 ",
    "SGD 100\nSGD 200",
    "SGD 1,00.5",
    "+5",
    "+5 SGD",
    "SGD +5",
    "10.",
    "10. SGD",
  ])("returns undefined for %j", (text) => {
    expect(parseAmount(text)).toBeUndefined();
  });
});

describe("parseAmountStyle", () => {
  it("reads how an amount is written", () => {
    expect(parseAmountStyle("EUR 1,000.00")).toEqual({
      commodity: "EUR",
      placement: "prefix",
      spaced: true,
      decimalMark: ".",
      groupMark: ",",
      precision: 2,
    });
    expect(parseAmountStyle("-1000ACME")).toEqual({
      commodity: "ACME",
      placement: "suffix",
      spaced: false,
      decimalMark: ".",
      groupMark: null,
      precision: 0,
    });
  });

  it("reads nothing from text that is not exactly one amount", () => {
    expect(parseAmountStyle("abc")).toBeUndefined();
    expect(parseAmountStyle("1,000.00 EUR 3")).toBeUndefined();
  });
});

function expectAsPosting(text: string): void {
  const read = amountByPosting(text);
  expect(parseAmount(text), JSON.stringify(text)).toEqual(read?.value);
  expect(parseAmountStyle(text), JSON.stringify(text)).toEqual(read?.style);
}

describe("parseAmount and parseAmountStyle against a posting's amount", () => {
  const parameters = propertyParameters(process.env);

  it(`read amount-shaped texts as a one-posting journal reads them (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    let read = 0;
    let runs = 0;
    await fc.assert(
      fc.property(amountShapedTexts, (text) => {
        expectAsPosting(text);
        runs += 1;
        read += parseAmount(text) === undefined ? 0 : 1;
      }),
      parameters,
    );
    // The texts reach both sides: amounts that read and near misses that do not.
    expect(read / runs).toBeGreaterThan(0.1);
    expect(read / runs).toBeLessThan(0.9);
  });

  it(`read arbitrary text as a one-posting journal reads it (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 40 }), expectAsPosting),
      parameters,
    );
  });

  it(`read every amount of a generated journal as its view does (seed ${parameters.seed}, ${parameters.numRuns} runs)`, async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ mixedSource }) => {
        for (const transaction of parse(mixedSource).tables.transactions) {
          for (const posting of transaction.postings) {
            const amounts = [posting.amount, posting.lot?.price?.amount, posting.cost?.amount];
            for (const amount of amounts) {
              if (amount !== undefined) {
                expect(parseAmount(amount.text), amount.text).toEqual(amount.value);
                expect(parseAmountStyle(amount.text), amount.text).toEqual(amount.style);
              }
            }
          }
        }
      }),
      parameters,
    );
  });
});

describe("parseAmount and parseAmountStyle with a decimal comma", () => {
  it("read a comma before the decimals and full stops between groups", () => {
    expect(parseAmount("1.000,50 EUR", ",")).toEqual({
      quantity: 100050n,
      scale: 2,
      commodity: "EUR",
    });
    expect(parseAmount("EUR -1.000", ",")).toEqual({
      quantity: -1000n,
      scale: 0,
      commodity: "EUR",
    });
    expect(parseAmountStyle("EUR 1.000,000", ",")).toEqual({
      commodity: "EUR",
      placement: "prefix",
      spaced: true,
      decimalMark: ",",
      groupMark: ".",
      precision: 3,
    });
    expect(parseAmountStyle("12,5 EUR", ",")).toMatchObject({ decimalMark: ",", groupMark: null });
  });

  it("read nothing written in the full stop's marks", () => {
    expect(parseAmount("1.5 EUR", ",")).toBeUndefined();
    expect(parseAmount("1,000.00 EUR", ",")).toBeUndefined();
    expect(parseAmount("1234.567 EUR", ",")).toBeUndefined();
  });

  it("read the full stop's marks by default", () => {
    expect(parseAmount("1.000,50 EUR")).toBeUndefined();
    expect(parseAmount("1,000.50 EUR", ".")).toEqual({
      quantity: 100050n,
      scale: 2,
      commodity: "EUR",
    });
  });
});

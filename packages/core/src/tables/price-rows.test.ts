import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  NONE,
  amountOfRow,
  columnsOf,
  priceFieldsOfRow,
  pricedCommodityOfRow,
} from "../columns.js";
import { parseAmount } from "../amount/parse-amount.js";
import { parseClockTime } from "../parser/clock-time.js";
import { parseCalendarDate } from "../parser/date.js";
import { parse } from "../parser/parser.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";

const parameters = propertyParameters(process.env);

/*
 * The row readers of a price directive give what its text says, read word by word apart from
 * them: for every directive row, in file order, a `P` line's date, time when written, commodity
 * and exact price, and nothing for any other keyword.
 */
function expectRowsReadAsText(source: string): void {
  const { tables } = parse(source);
  const columns = columnsOf(tables);
  const views = tables.entries.filter((entry) => entry.kind === "directive");
  expect(columns.directives.count).toBe(views.length);
  for (const view of views) {
    const fields = priceFieldsOfRow(columns, view.row);
    const commodity = pricedCommodityOfRow(columns, view.row);
    if (view.keyword !== "P") {
      expect(fields).toBeUndefined();
      expect(commodity).toBeUndefined();
      continue;
    }
    const words = view.argument.split(/[ \t]+/u);
    const time = parseClockTime(words[1] ?? "");
    const at = time === undefined ? 1 : 2;
    const priceText = view.argument
      .slice(view.argument.indexOf(words[at] ?? "") + (words[at] ?? "").length)
      .replace(/^[ \t]+/u, "");
    const { priceAmountRow, ...rest } = fields ?? { priceAmountRow: -1 };
    expect(rest).toEqual({
      date: parseCalendarDate(words[0] ?? ""),
      ...(time === undefined ? {} : { time }),
      commodity: words[at],
    });
    expect(commodity).toBe(words[at]);
    expect(amountOfRow(columns, priceAmountRow)).toEqual(
      parseAmount(priceText, tables.numberFormat.decimalMark),
    );
  }
}

describe("price rows", () => {
  it.each(fixtures)("read %s as its text says", (path) => {
    expectRowsReadAsText(readFixture(path));
  });

  it.each(edgeCases)("read %s as its text says", (_, source) => {
    expectRowsReadAsText(source);
  });

  const day = { year: 2024, month: 1, day: 1 };
  const sgd5 = {
    date: day,
    commodity: "ACME",
    price: { quantity: 5n, scale: 0, commodity: "SGD" },
  };

  it.each([
    [
      "a price with no commodity",
      "P 2024-01-01 ACME 20\n",
      [{ date: day, commodity: "ACME", price: { quantity: 20n, scale: 0, commodity: "" } }],
    ],
    [
      "a price with a time",
      "P 2024-01-01 12:30:15 ACME $20.00\n",
      [
        {
          date: day,
          time: { hour: 12, minute: 30, second: 15 },
          commodity: "ACME",
          price: { quantity: 2000n, scale: 2, commodity: "$" },
        },
      ],
    ],
    [
      "a price with no blank after P",
      "P2024-01-01 ACME $20.00\n",
      [{ date: day, commodity: "ACME", price: { quantity: 2000n, scale: 2, commodity: "$" } }],
    ],
    [
      "a price past fifteen digits",
      "P 2024-01-01 ACME 123456789012345678.25 SGD\n",
      [
        {
          date: day,
          commodity: "ACME",
          price: { quantity: 12345678901234567825n, scale: 2, commodity: "SGD" },
        },
      ],
    ],
    [
      "a self-price",
      "P 2024-01-01 ACME 5 ACME\n",
      [{ date: day, commodity: "ACME", price: { quantity: 5n, scale: 0, commodity: "ACME" } }],
    ],
    [
      "a price beside other directives",
      "account Assets:Cash\nP 2024-01-01 ACME 5 SGD\nyear 2024\n",
      [undefined, sgd5, undefined],
    ],
    ["an unreadable price line", "P 2024-13-01 ACME 5 SGD\nP 2024-01-01\n", []],
    ["a CRLF price line", "P 2024-01-01 ACME 5 SGD\r\n", [sgd5]],
    [
      "a negative price",
      "P 2024-01-01 ACME -5 EUR\n",
      [{ date: day, commodity: "ACME", price: { quantity: -5n, scale: 0, commodity: "EUR" } }],
    ],
    [
      "a sign after a prefix commodity",
      "P 2024-01-01 ACME $-5\n",
      [{ date: day, commodity: "ACME", price: { quantity: -5n, scale: 0, commodity: "$" } }],
    ],
    [
      "a prefix commodity and a blank",
      "P 2024-01-01 ACME $ 20\n",
      [{ date: day, commodity: "ACME", price: { quantity: 20n, scale: 0, commodity: "$" } }],
    ],
    [
      "a group mark and decimals",
      "P 2024-01-01 ACME 1,000.50 EUR\n",
      [{ date: day, commodity: "ACME", price: { quantity: 100050n, scale: 2, commodity: "EUR" } }],
    ],
    [
      "a trailing note",
      "P 2024-01-01 ACME 5 EUR ; note\n",
      [{ date: day, commodity: "ACME", price: { quantity: 5n, scale: 0, commodity: "EUR" } }],
    ],
  ])("read %s", (_, source, expected) => {
    const columns = columnsOf(parse(source).tables);
    const read = Array.from({ length: columns.directives.count }, (_unused, directive) => {
      const fields = priceFieldsOfRow(columns, directive);
      if (fields === undefined) {
        expect(pricedCommodityOfRow(columns, directive)).toBeUndefined();
        return undefined;
      }
      const { priceAmountRow, ...rest } = fields;
      expect(pricedCommodityOfRow(columns, directive)).toBe(rest.commodity);
      return { ...rest, price: amountOfRow(columns, priceAmountRow) };
    });
    expect(read).toEqual(expected);
    expectRowsReadAsText(source);
  });

  it("decodes a price with no commodity", () => {
    const columns = columnsOf(parse("P 2024-01-01 ACME 20\n").tables);
    const fields = priceFieldsOfRow(columns, 0);
    expect(fields).toEqual({
      date: { year: 2024, month: 1, day: 1 },
      commodity: "ACME",
      priceAmountRow: 0,
    });
    expect(amountOfRow(columns, 0)).toEqual({ quantity: 20n, scale: 0, commodity: "" });
  });

  it("keeps a quantity past fifteen digits exact", () => {
    const columns = columnsOf(parse("P 2024-01-01 ACME 123456789012345678.25 SGD\n").tables);
    expect(amountOfRow(columns, 0)).toEqual({
      quantity: 12345678901234567825n,
      scale: 2,
      commodity: "SGD",
    });
  });

  it("refuses a row outside the amounts table", () => {
    const columns = columnsOf(parse("P 2024-01-01 ACME 5 SGD\n").tables);
    expect(columns.amounts.count).toBe(1);
    for (const row of [NONE, 1, 2, 0.5]) {
      expect(() => amountOfRow(columns, row)).toThrow(
        new RangeError(`Amount row ${String(row)} is not in the amounts table`),
      );
    }
  });

  it("read generated and corrupted journals as their text says", async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expectRowsReadAsText(readableSource);
        expectRowsReadAsText(mixedSource);
      }),
      parameters,
    );
    await fc.assert(fc.property(corruptedJournals, expectRowsReadAsText), parameters);
  });
});

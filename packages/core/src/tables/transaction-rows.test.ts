import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { columnsOf, viewsOf } from "../columns.js";
import { parse } from "../parser/parser.js";
import type { TransactionView } from "./views.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";

const parameters = propertyParameters(process.env);

/** What a transaction view reads, its postings by row and span. */
function fieldsOf(view: TransactionView): unknown {
  return {
    kind: view.kind,
    table: view.table,
    row: view.row,
    start: view.start,
    end: view.end,
    date: view.date,
    status: view.status,
    code: view.code,
    payee: view.payee,
    postings: view.postings.map((posting) => [posting.row, posting.start, posting.end]),
    comments: view.comments.map((comment) => comment.row),
    metadata: view.metadata,
  };
}

function expectRowsReadAsViews(source: string): void {
  const { tables } = parse(source);
  const listed = tables.transactions;
  const views = viewsOf(tables);
  expect(listed).toHaveLength(columnsOf(tables).transactions.count);
  for (const view of listed) {
    const made = views.transaction(view.row);
    expect(made).not.toBe(view);
    expect(made.tables).toBe(tables);
    expect(fieldsOf(made)).toEqual(fieldsOf(view));
  }
}

describe("transaction rows", () => {
  it.each(fixtures)("read as the transaction views of %s", (path) => {
    expectRowsReadAsViews(readFixture(path));
  });

  it.each(edgeCases)("read as the transaction views of %s", (_, source) => {
    expectRowsReadAsViews(source);
  });

  it("read as the transaction views of generated and corrupted journals", async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expectRowsReadAsViews(readableSource);
        expectRowsReadAsViews(mixedSource);
      }),
      parameters,
    );
    await fc.assert(fc.property(corruptedJournals, expectRowsReadAsViews), parameters);
  });

  it("make a new view on every call", () => {
    const { tables } = parse(
      ["2026-01-01 First", "    Assets:A  1 X", "    Assets:B", ""].join("\n"),
    );
    const views = viewsOf(tables);
    const first = views.transaction(0);
    expect(views.transaction(0)).not.toBe(first);
    expect(first.payee).toBe("First");
  });

  it("refuse a row the transactions table does not have", () => {
    const { tables } = parse(
      ["2026-01-01 Only", "    Assets:A  1 X", "    Assets:B", ""].join("\n"),
    );
    const views = viewsOf(tables);
    for (const row of [-1, 1, 0.5, Number.NaN]) {
      expect(() => views.transaction(row)).toThrow(
        new RangeError(
          `Row ${String(row)} is not a row of the transactions table, which has 1 row`,
        ),
      );
    }
  });
});

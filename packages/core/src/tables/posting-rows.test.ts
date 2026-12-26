import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { columnsOf, viewsOf } from "../columns.js";
import { parse } from "../parser/parser.js";
import type { PostingView } from "./views.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";

const parameters = propertyParameters(process.env);

/** What a posting view reads. */
function fieldsOf(view: PostingView): unknown {
  return {
    kind: view.kind,
    table: view.table,
    row: view.row,
    start: view.start,
    end: view.end,
    account: view.account,
    amount: view.amount?.text,
    lot: view.lot,
    cost: view.cost === undefined ? undefined : [view.cost.kind, view.cost.amount.text],
    comments: view.comments.map((comment) => comment.row),
    metadata: view.metadata,
  };
}

function expectRowsReadAsViews(source: string): void {
  const { tables } = parse(source);
  const listed = tables.transactions.flatMap((transaction) => transaction.postings);
  const views = viewsOf(tables);
  expect(listed).toHaveLength(columnsOf(tables).postings.count);
  for (const view of listed) {
    const made = views.posting(view.row);
    expect(made).not.toBe(view);
    expect(made.tables).toBe(tables);
    expect(fieldsOf(made)).toEqual(fieldsOf(view));
  }
}

describe("posting rows", () => {
  it.each(fixtures)("read as the posting views of %s", (path) => {
    expectRowsReadAsViews(readFixture(path));
  });

  it.each(edgeCases)("read as the posting views of %s", (_, source) => {
    expectRowsReadAsViews(source);
  });

  it("read as the posting views of generated and corrupted journals", async () => {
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
    const first = views.posting(1);
    expect(views.posting(1)).not.toBe(first);
    expect(first.account).toBe("Assets:B");
  });

  it("refuse a row the postings table does not have", () => {
    const { tables } = parse(["2026-01-01 Only", "    Assets:A  1 X", ""].join("\n"));
    const views = viewsOf(tables);
    for (const row of [-1, 1, 0.5, Number.NaN]) {
      expect(() => views.posting(row)).toThrow(
        new RangeError(`Row ${String(row)} is not a row of the postings table, which has 1 row`),
      );
    }
  });
});

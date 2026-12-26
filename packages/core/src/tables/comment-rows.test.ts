import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BRANCH_KIND, columnsOf, commentFieldsOfRow, metadataOfRow, viewsOf } from "../columns.js";
import { parse } from "../parser/parser.js";
import type { JournalTables } from "./journal-tables.js";
import type { CommentView } from "./views.js";
import { corruptedJournals, generatedJournals } from "../../test-support/journal-generator.js";
import { edgeCases, fixtures, readFixture } from "../../test-support/parity-journals.js";
import { propertyParameters } from "../../test-support/property-parameters.js";

const parameters = propertyParameters(process.env);

/** Every comment view: each top-level comment entry, and each a directive, transaction or posting reaches. */
function commentViewsOf(tables: JournalTables): readonly CommentView[] {
  return [
    ...tables.entries.filter((entry): entry is CommentView => entry.kind === "comment"),
    ...tables.entries.flatMap((entry) => (entry.kind === "directive" ? entry.comments : [])),
    ...tables.transactions.flatMap((transaction) => [
      ...transaction.comments,
      ...transaction.postings.flatMap((posting) => posting.comments),
    ]),
  ];
}

function fieldsOf(comment: CommentView): unknown {
  return {
    start: comment.start,
    end: comment.end,
    text: comment.text,
    marker: comment.marker,
    body: comment.body,
    metadata: comment.metadata,
  };
}

/** A comment row's fields, and the view made from its row, equal the view a transaction gives. */
function expectRowsReadAsViews(source: string): void {
  const { tables } = parse(source);
  const columns = columnsOf(tables);
  const views = viewsOf(tables);
  for (const view of commentViewsOf(tables)) {
    expect(columns.tree.kind[view.row]).toBe(BRANCH_KIND.comment);
    expect(commentFieldsOfRow(columns, view.row)).toEqual(fieldsOf(view));
    const made = views.comment(view.row);
    expect(made.row).toBe(view.row);
    expect(made.tables).toBe(tables);
    expect(fieldsOf(made)).toEqual(fieldsOf(view));
  }
}

describe("comment rows", () => {
  it.each(fixtures)("read as the comment views of %s", (path) => {
    expectRowsReadAsViews(readFixture(path));
  });

  it.each(edgeCases)("read as the comment views of %s", (_, source) => {
    expectRowsReadAsViews(source);
  });

  it("read as the comment views of generated and corrupted journals", async () => {
    await fc.assert(
      fc.property(generatedJournals, ({ readableSource, mixedSource }) => {
        expectRowsReadAsViews(readableSource);
        expectRowsReadAsViews(mixedSource);
      }),
      parameters,
    );
    await fc.assert(fc.property(corruptedJournals, expectRowsReadAsViews), parameters);
  });

  it("read a top-level comment entry, whose row ends with its newline", () => {
    const source =
      "; uuid: entry-level\n# another\n\n2026-01-10 Item\n    ; UUID: one\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n";
    const { tables } = parse(source);
    const columns = columnsOf(tables);
    const first = columns.tree.kind.indexOf(BRANCH_KIND.comment);
    expect(commentFieldsOfRow(columns, first).text).toBe("; uuid: entry-level\n");
    expect(commentFieldsOfRow(columns, first).body).toBe("uuid: entry-level");
    expectRowsReadAsViews(source);
  });

  it.each([
    ["; uuid: one", ["uuid", "one"]],
    [";\tUUID:\t one two \t", ["UUID", "one two"]],
    ["; key:", undefined],
    ["; key: ", undefined],
    ["; key:  \t", undefined],
    ["; :key: value", undefined],
    ["; key:: value", undefined],
    ["; a key: value", undefined],
    ["; key:value", undefined],
    ["; a:b: value", ["a:b", "value"]],
    ["; key:\u00a0value", undefined],
    ["; k\u00a0ey: value", ["k\u00a0ey", "value"]],
    [";  uuid:   spaced  ", ["uuid", "spaced"]],
  ] as const)("read the metadata of %j", (comment, expected) => {
    const source = `2026-01-10 Item\n    ${comment}\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n`;
    const { tables } = parse(source);
    const columns = columnsOf(tables);
    const view = tables.transactions[0]?.comments[0];
    const metadata = metadataOfRow(columns, view?.row ?? 0);
    expect(metadata === undefined ? undefined : [metadata.key, metadata.value]).toEqual(expected);
    expect(view?.metadata).toEqual(metadata);
    if (metadata !== undefined) {
      // The metadata spans the comment's body: its text without the marker and outer blanks.
      expect(source.slice(metadata.span.start, metadata.span.end)).toBe(view?.body);
    }
  });

  it("refuse a row that is not a comment's branch row", () => {
    const { tables } = parse(
      "2026-01-10 Item  ; note: one\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n",
    );
    const columns = columnsOf(tables);
    const comment = tables.transactions[0]?.comments[0];
    expect(comment).toBeDefined();
    const token = (comment?.row ?? 0) + 1;
    expect(() => commentFieldsOfRow(columns, token)).toThrow(/is not a comment's branch row$/u);
    expect(() => metadataOfRow(columns, token)).toThrow(/is not a comment's branch row$/u);
    const views = viewsOf(tables);
    expect(() => views.comment(token)).toThrow(/is not a comment's branch row$/u);
    expect(() => views.comment(columns.tree.count)).toThrow(/is not a comment's branch row$/u);
  });
});

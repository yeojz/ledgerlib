import type { Metadata } from "../parser/comment.js";
import { commentBodyIn, commentFields, metadataIn } from "../parser/comment.js";
import { BRANCH_KIND } from "./row-kinds.js";
import { textOfRow } from "./table-columns.js";
import type { TableColumns } from "./table-columns.js";

/** What a comment view reads, decoded once: its offsets and text, and its marker, body and metadata. */
export type CommentRowFields = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly marker: string;
  readonly body: string;
  readonly metadata: Metadata | undefined;
};

/** Throws a `RangeError` unless tree row `row` is a comment's branch row. */
export function assertCommentRow(columns: TableColumns, row: number): void {
  if (columns.tree.kind[row] !== BRANCH_KIND.comment) {
    throw new RangeError(`Tree row ${String(row)} is not a comment's branch row`);
  }
}

/**
 * The fields of the comment branch row `row` of the tree, decoded once by the parser's own rule, for
 * a hot pass that would otherwise read a comment view's getters, each of which decodes them.
 */
export function commentFieldsOfRow(columns: TableColumns, row: number): CommentRowFields {
  assertCommentRow(columns, row);
  // A comment branch row's first child is its comment token.
  const token = row + 1;
  const { marker, body, metadata } = commentFields(
    textOfRow(columns, token),
    columns.tree.start[token] ?? 0,
  );
  return {
    start: columns.tree.start[row] ?? 0,
    end: columns.tree.end[row] ?? 0,
    text: textOfRow(columns, row),
    marker,
    body,
    metadata,
  };
}

/**
 * The metadata of the comment branch row `row` of the tree, read straight from the source by the
 * parser's rule, with no other field decoded: what a pass that looks only for `key: value`
 * comments needs.
 */
export function metadataOfRow(columns: TableColumns, row: number): Metadata | undefined {
  assertCommentRow(columns, row);
  const token = row + 1;
  const { source, tree } = columns;
  const body = commentBodyIn(source, tree.start[token] ?? 0, tree.end[token] ?? 0);
  return metadataIn(source, body.from, body.to, 0);
}

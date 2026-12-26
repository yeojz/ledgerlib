import { BRANCH_KIND, commentFieldsOfRow, metadataOfRow } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { tagsOfComment } from "./tags-of-comment.js";
import type { Tag } from "./tags-of-comment.js";

const noTags: readonly Tag[] = [];

/*
 * The tags of the comment branch row `row` of the tree. A value tag is read straight from the
 * source by the parser's rule; any other comment is decoded once for the tag reader, which
 * reads its metadata as undefined and so gives what it gives for the comment's view.
 */
function tagsOfCommentRow(columns: TableColumns, row: number): readonly Tag[] {
  const metadata = metadataOfRow(columns, row);
  if (metadata !== undefined) {
    const { key, value, span } = metadata;
    return [{ key, form: "value", value, span }];
  }
  return tagsOfComment(commentFieldsOfRow(columns, row));
}

/**
 * The tags of the transaction or posting at tree row `owner`, from its own comments in file
 * order, read from their rows with no comment view made. An owner's own comments are its
 * children, so a posting's comments are not its transaction's. An owner with no comment
 * allocates nothing.
 */
export function tagsOfOwnerRow(columns: TableColumns, owner: number): readonly Tag[] {
  const { tree } = columns;
  const end = tree.next[owner] ?? owner;
  let tags: Tag[] | undefined;
  for (let child = owner + 1; child < end; child = tree.next[child] ?? end) {
    if (tree.kind[child] !== BRANCH_KIND.comment) {
      continue;
    }
    const found = tagsOfCommentRow(columns, child);
    if (found.length > 0) {
      tags ??= [];
      tags.push(...found);
    }
  }
  return tags ?? noTags;
}

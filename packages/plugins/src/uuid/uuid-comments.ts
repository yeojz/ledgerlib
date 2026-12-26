import { BRANCH_KIND, NONE } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";

/** Reads the key in any casing, as ledger does. */
export function isUuidTag(tag: { readonly key: string }): boolean {
  return tag.key.length === 4 && tag.key.toLowerCase() === "uuid";
}

// ASCII letters only, as ledger folds a tag key: a letter with bit 0x20 set is lower case.
const lowerU = 0x75;
const lowerI = 0x69;
const lowerD = 0x64;
const caseBit = 0x20;

/** Whether the source between `start` and `end` holds the word "uuid" in any casing, without slicing it. */
export function holdsWord(source: string, start: number, end: number): boolean {
  for (let at = start; at + 4 <= end; at += 1) {
    if (
      (source.charCodeAt(at) | caseBit) === lowerU &&
      (source.charCodeAt(at + 1) | caseBit) === lowerU &&
      (source.charCodeAt(at + 2) | caseBit) === lowerI &&
      (source.charCodeAt(at + 3) | caseBit) === lowerD
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The next comment among the children of tree row `owner`, after child `previous`, or after
 * none when `previous` is `owner`, whose text holds the word; `NONE` when there is no more.
 * Every uuid tag in any form has the word in its comment, so the comments without it are
 * never decoded. A transaction's or posting's own comments are its children.
 */
export function uuidCommentAfter(columns: TableColumns, owner: number, previous: number): number {
  const { tree, source } = columns;
  const end = tree.next[owner] ?? owner;
  let child = previous === owner ? owner + 1 : (tree.next[previous] ?? end);
  while (child < end) {
    if (
      tree.kind[child] === BRANCH_KIND.comment &&
      holdsWord(source, tree.start[child] ?? 0, tree.end[child] ?? 0)
    ) {
      return child;
    }
    child = tree.next[child] ?? end;
  }
  return NONE;
}

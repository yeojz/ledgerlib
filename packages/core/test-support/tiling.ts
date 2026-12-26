import { expect } from "vitest";
import { columnsOf } from "../src/tables/journal-tables.js";
import type { JournalTables } from "../src/tables/journal-tables.js";
import { BRANCH_KIND, isBranchKind, rowKindName } from "../src/tables/row-kinds.js";

function check(condition: boolean, message: () => string): void {
  if (!condition) {
    throw new Error(`Rows do not tile the source: ${message()}`);
  }
}

/**
 * Checks that a parse lost nothing (CONTEXT.md's round-trip). The tables hold `source` itself.
 * Their token rows are non-empty, run on from offset 0 with no gap or overlap to the end of
 * the source, each with no row inside it, and their texts joined equal the source. Their
 * branch rows enclose: row 0 is the journal and spans the source, every other branch row
 * starts where its first row starts and ends where its last row ends, and each row's subtree
 * ends inside its parent's.
 */
export function expectRowsTile(tables: JournalTables, source: string): void {
  expect(tables.source === source, "the tables hold the source they were read from").toBe(true);
  const { tree } = columnsOf(tables);
  const { count, kind, start, end, next } = tree;
  const at = (row: number): string =>
    `${rowKindName(kind[row] ?? 0)} row ${String(row)} [${String(start[row])}, ${String(end[row])})`;

  check(count >= 1 && kind[0] === BRANCH_KIND.journal, () => "row 0 is not the journal");
  check(start[0] === 0 && end[0] === source.length, () => `${at(0)} does not span the source`);
  check(next[0] === count, () => `${at(0)} does not end its subtree at the last row`);

  const texts: string[] = [];
  let offset = 0;
  for (let row = 0; row < count; row += 1) {
    const rowStart = start[row] ?? -1;
    const rowEnd = end[row] ?? -1;
    const rowNext = next[row] ?? -1;
    if (!isBranchKind(kind[row] ?? 0)) {
      check(rowEnd > rowStart, () => `${at(row)} is empty`);
      check(rowStart === offset, () => `${at(row)} does not start at ${String(offset)}`);
      check(rowNext === row + 1, () => `${at(row)} has rows inside it`);
      texts.push(source.slice(rowStart, rowEnd));
      offset = rowEnd;
      continue;
    }
    check(rowNext > row && rowNext <= count, () => `${at(row)} ends its subtree at ${rowNext}`);
    if (rowNext === row + 1) {
      check(row === 0 && source === "", () => `${at(row)} encloses no rows`);
      continue;
    }
    check(
      start[row + 1] === rowStart,
      () => `${at(row)} does not start where its first row starts`,
    );
    let child = row + 1;
    let last = child;
    while (child < rowNext) {
      const childNext = next[child] ?? -1;
      check(
        childNext > child && childNext <= rowNext,
        () => `${at(child)} ends its subtree outside ${at(row)}`,
      );
      last = child;
      child = childNext;
    }
    check(end[last] === rowEnd, () => `${at(row)} does not end where its last row ends`);
  }
  check(offset === source.length, () => `the token rows stop at ${String(offset)}`);
  expect(texts.join("") === source, "the token rows' texts join to the source").toBe(true);
}

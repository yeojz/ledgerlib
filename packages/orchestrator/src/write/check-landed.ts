import type { JournalTables } from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";
import { isUuidTag, tagsOfComment } from "@ledgerlib/plugins/internal";

/** What a write expects to find among the changed journal's top-level entries. */
export type Landing =
  | { readonly kind: "transactions"; readonly uuids: readonly string[] }
  | {
      readonly kind: "declaration";
      readonly keyword: "account" | "commodity";
      readonly name: string;
    };

/** Where each uuid sits: the start of every top-level transaction holding it in a uuid tag, read by row, so the tables keep no view of every transaction. */
function transactionStartsByUuid(tables: JournalTables): ReadonlyMap<string, readonly number[]> {
  const starts = new Map<string, number[]>();
  const views = viewsOf(tables);
  const { count } = columnsOf(tables).transactions;
  for (let row = 0; row < count; row += 1) {
    const transaction = views.transaction(row);
    const held = new Set<string>();
    for (const tag of transaction.comments.flatMap(tagsOfComment)) {
      if (isUuidTag(tag)) {
        held.add(tag.value);
      }
    }
    for (const uuid of held) {
      starts.set(uuid, [...(starts.get(uuid) ?? []), transaction.start]);
    }
  }
  return starts;
}

/**
 * Whether each written entry is an entry of its own in the changed journal, exactly once, in a reading the write changed:
 * not text inside an unclosed comment block or another entry, which the tables never list, nor read twice, nor read
 * from another part. `isWritten` tells whether a reading of the journal is one of the part the write changed.
 */
export function hasLanded({
  tables,
  landing,
  isWritten,
}: {
  tables: JournalTables;
  landing: Landing;
  isWritten: (reading: number) => boolean;
}): boolean {
  const inWritten = (start: number): boolean => isWritten(tables.locate(start).reading);
  if (landing.kind === "declaration") {
    const found = tables
      .directives(landing.keyword)
      .filter(({ argument }) => argument === landing.name);
    return found.length === 1 && found.every(({ start }) => inWritten(start));
  }
  const starts = transactionStartsByUuid(tables);
  return landing.uuids.every((uuid) => {
    const found = starts.get(uuid) ?? [];
    return found.length === 1 && found.every(inWritten);
  });
}

/** Where the first written entry starts in the changed journal's spliced source, once it has landed. */
export function landedStart({
  tables,
  landing,
}: {
  tables: JournalTables;
  landing: Landing;
}): number | undefined {
  const starts =
    landing.kind === "declaration"
      ? tables
          .directives(landing.keyword)
          .filter(({ argument }) => argument === landing.name)
          .map(({ start }) => start)
      : landing.uuids.flatMap((uuid) => transactionStartsByUuid(tables).get(uuid) ?? []);
  return starts.length === 0 ? undefined : Math.min(...starts);
}

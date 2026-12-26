import { journalTablesKey } from "@ledgerlib/core";
import type { AnnotateContext, JournalTables } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import { reservedSegment } from "../resolved-account/resolved-account.js";
import { inSourceOrder } from "../source-order/source-order.js";

type NamedAccount = { readonly name: string; readonly start: number; readonly end: number };

function hasReservedSegment(name: string): boolean {
  return name.split(":").includes(reservedSegment);
}

// Postings in file order whose account has a reserved segment, read from the raw columns.
function reservedPostings(tables: JournalTables): NamedAccount[] {
  const { postings, names, tree } = columnsOf(tables);
  const reserved = new Map<number, boolean>();
  const found: NamedAccount[] = [];
  for (let row = 0; row < postings.count; row += 1) {
    const index = postings.account[row] ?? 0;
    let isReserved = reserved.get(index);
    if (isReserved === undefined) {
      isReserved = hasReservedSegment(names[index] ?? "");
      reserved.set(index, isReserved);
    }
    if (isReserved) {
      const treeRow = postings.row[row] ?? 0;
      found.push({
        name: names[index] ?? "",
        start: tree.start[treeRow] ?? 0,
        end: tree.end[treeRow] ?? 0,
      });
    }
  }
  return found;
}

function reservedSegmentMessage(account: string): string {
  return `The account "${account}" has a segment "${reservedSegment}", which ledgerlib reserves for showing resolved journal postings. Rename that segment.`;
}

export function checkReservedAccountSegments(context: AnnotateContext): void {
  const tables = context.use(journalTablesKey);
  const declarations = tables
    .directives("account")
    .filter((directive) => hasReservedSegment(directive.argument))
    .map((directive) => ({ name: directive.argument, start: directive.start, end: directive.end }));
  const reported = new Set<string>();
  for (const account of inSourceOrder(declarations, reservedPostings(tables))) {
    if (!reported.has(account.name)) {
      reported.add(account.name);
      context.diagnose("reserved-account-segment", account, reservedSegmentMessage(account.name));
    }
  }
}

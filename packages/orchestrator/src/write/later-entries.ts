import type { DirectiveView, JournalTables } from "@ledgerlib/core";

/**
 * A line ledger applies to a transaction written after it, which ledgerlib does not read: what to
 * call it in a message, and where it starts in the spliced source.
 */
export type LaterEntryLine = { readonly named: string; readonly start: number };

/**
 * Whether a directive ledgerlib does not read changes how ledger 3.4.1 reads a transaction written
 * after it, as measured on ledger: `alias` renames an account, `apply account`, `apply tag`,
 * `apply fixed` and `apply rate` add an account prefix, a tag or a lot price, `C` converts a commodity, `value` sets
 * a valuation, and `payee` with an `alias` line, or a `uuid` line naming the written transaction's
 * uuid, renames a payee; any `uuid` line is counted, since a replace keeps its transaction's uuid.
 * `year`, `Y`, `apply year`, `bucket`, `A` and `D` do not change a transaction as a write lays it
 * out, with a full date and two or more postings each naming its commodity. An `apply` closed
 * before the entry is still counted, since ledgerlib does not read where an `apply` ends.
 */
function changesLaterEntries(directive: DirectiveView): boolean {
  switch (directive.keyword) {
    case "alias":
    case "C":
    case "value":
      return true;
    case "apply":
      return /^(?:account|tag|fixed|rate)(?:\s|$)/u.test(directive.argument);
    case "payee":
      return directive.body.some(({ keyword }) => keyword === "alias" || keyword === "uuid");
    default:
      return false;
  }
}

const directiveKeywords = ["alias", "apply", "C", "value", "payee"] as const;

/**
 * The lines under a declaration that ledger applies to later transactions, as measured on
 * ledger: under `account`, `alias` renames a posting's account, `payee` moves a posting to an
 * account ending in `Unknown`, `value` sets its valuation, and `assert` refuses the journal when it
 * fails for the entry; under `commodity`, `alias` reads an amount in another commodity and `value`
 * sets its valuation, each wherever it is read; under `tag`, `assert` refuses the journal when it fails for the entry. A
 * `check` line only warns in ledger and is not counted. The plugins refuse each by a rule of their
 * own, which a config may turn off, so a write counts them whatever those rules say.
 */
const declarationLines: Readonly<Record<"account" | "commodity" | "tag", readonly string[]>> = {
  account: ["alias", "payee", "value", "assert"],
  commodity: ["alias", "value"],
  tag: ["assert"],
};

function linesOf(
  tables: JournalTables,
): readonly (LaterEntryLine & { readonly anywhere: boolean })[] {
  const found: (LaterEntryLine & { anywhere: boolean })[] = [];
  for (const keyword of directiveKeywords) {
    for (const directive of tables.directives(keyword)) {
      if (changesLaterEntries(directive)) {
        const { line } = tables.locate(directive.start);
        found.push({
          named: `the ${keyword} directive at ${addressAt(tables, directive.start)} line ${String(line)}`,
          start: directive.start,
          anywhere: false,
        });
      }
    }
  }
  for (const [keyword, lines] of Object.entries(declarationLines)) {
    for (const directive of tables.directives(keyword)) {
      for (const line of directive.body) {
        if (lines.includes(line.keyword)) {
          const at = tables.locate(line.start);
          found.push({
            named: `the ${line.keyword} line of the ${keyword} directive at ${addressAt(tables, line.start)} line ${String(at.line)}`,
            start: line.start,
            // A commodity's lines reach every amount in it, wherever ledger 3.4.1 reads them: read after
            // a transaction, its alias makes ledger refuse the journal and its value sets the valuation -V uses.
            anywhere: keyword === "commodity",
          });
        }
      }
    }
  }
  return found;
}

function addressAt(tables: JournalTables, offset: number): string {
  return tables.locate(offset).address ?? "the journal";
}

/**
 * The first line, in reading order, that ledger applies to a transaction written at `before`, an
 * offset of the spliced source, and that ledgerlib does not read. Ledger reads each in file order,
 * so one read after the entry does not change it, except a commodity's `alias`, which counts
 * wherever it is read.
 */
export function laterEntryLineBefore({
  tables,
  before,
}: {
  tables: JournalTables;
  before: number;
}): LaterEntryLine | undefined {
  return linesOf(tables)
    .filter(({ start, anywhere }) => anywhere || start < before)
    .toSorted((a, b) => a.start - b.start)[0];
}

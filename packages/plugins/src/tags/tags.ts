import { defineService, definePlugin, journalTablesKey } from "@ledgerlib/core";
import type { JournalTables, PostingView, TransactionView } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import {
  assertionLines,
  unrunAssertionMessage,
  unrunRule,
} from "../assertion-lines/assertion-lines.js";
import { tagsOfComment } from "./tags-of-comment.js";
import type { Tag } from "./tags-of-comment.js";
import { tagsOfOwnerRow } from "./tag-rows.js";

export type { Tag, TagForm, TaggedComment } from "./tags-of-comment.js";
export { tagsOfComment };

export type Tags = {
  /** The tags of the owner's own comments, in file order; a posting's do not include its transaction's. Answers for an owner of any journal. */
  readonly tagsOf: (owner: TransactionView | PostingView) => readonly Tag[];
};

export const tagsKey = defineService<Tags>("tags");

/*
 * Tags are a function of the owner's own text, so tagsOf keeps nothing and decodes the owner's
 * rows on every call. Tags are intrinsic to their owner, so no journal's plugin service guards by its
 * own tables.
 */
function tagsOf(owner: TransactionView | PostingView): readonly Tag[] {
  const columns = columnsOf(owner.tables);
  const rows = owner.kind === "transaction" ? columns.transactions.row : columns.postings.row;
  return tagsOfOwnerRow(columns, rows[owner.row] ?? 0);
}

// ledger folds only ASCII letters when it compares tag names, so Ä and ä stay two names.
function asciiLowerCase(text: string): string {
  return text.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());
}

// ledger keeps one tag per name on each transaction or posting, in the first spelling written, and checks only that one.
function firstSpellings(tags: readonly Tag[]): readonly Tag[] {
  const seen = new Set<string>();
  return tags.filter((tag) => {
    const name = asciiLowerCase(tag.key);
    if (seen.has(name)) {
      return false;
    }
    seen.add(name);
    return true;
  });
}

/** The first declaration of each name, keyed as written: ledger matches a declaration by exact case. */
function firstDeclarations(tables: JournalTables): ReadonlyMap<string, number> {
  const declarations = new Map<string, number>();
  for (const directive of tables.directives("tag")) {
    const name = directive.argument;
    if (name !== "" && !declarations.has(name)) {
      declarations.set(name, directive.start);
    }
  }
  return declarations;
}

function undeclaredMessage(key: string, declarations: ReadonlyMap<string, number>): string {
  if (declarations.has(key)) {
    return `The tag "${key}" is used before its declaration. Move "tag ${key}" above its first use: ledger reads a declaration only for what follows it.`;
  }
  const name = asciiLowerCase(key);
  const otherCase = [...declarations.keys()].find((declared) => asciiLowerCase(declared) === name);
  if (otherCase !== undefined) {
    return `The tag "${key}" is declared only as "${otherCase}", and ledger matches tag declarations by exact case. Add "tag ${key}", or write the tag as "${otherCase}".`;
  }
  return `The tag "${key}" is used but never declared. Add "tag ${key}" above its first use, or check the tag name for a typo.`;
}

// ledger values by a `value` tag that has a value, in place of prices; a flag, an empty value or an empty quoted string leaves prices in charge.
function setsValuation(tag: Tag): boolean {
  if (tag.form === "flag" || (tag.form === "typed" && tag.value === "")) {
    return false;
  }
  return asciiLowerCase(tag.key) === "value";
}

type OwnerKind = "transaction" | "posting";

function valuationTagMessage(tag: Tag, owner: OwnerKind): string {
  const valued = owner === "transaction" ? "every posting of this transaction" : "this posting";
  return `ledger values ${valued} by the expression "${tag.value}" per unit under -V and -X because of this tag, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the tag; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.`;
}

export const tagsPlugin = definePlugin({
  name: "tags",
  annotate: (context) => {
    context.provide(tagsKey, { tagsOf });
  },
  directives: {
    tag: (directive, context) => {
      if (directive.argument === "") {
        context.diagnose(
          "missing-tag-name",
          directive,
          'A "tag" directive needs a tag name. Write it as "tag UUID".',
        );
      }
      for (const line of assertionLines(directive)) {
        context.diagnose(unrunRule(line), line, unrunAssertionMessage(line, "tags"));
      }
    },
  },
  rules: {
    "missing-tag-name": {
      description: "A tag directive has no tag name after the keyword.",
      severity: "error",
    },
    "unrun-check": {
      description:
        "A check line under a tag directive, which ledger evaluates and warns about when false, and ledgerlib does not evaluate.",
      severity: "warning",
    },
    "unrun-assert": {
      description:
        "An assert line under a tag directive, which ledger evaluates and refuses the journal over when false, and ledgerlib does not evaluate.",
      severity: "error",
    },
    "valuation-tag": {
      description:
        "A `VALUE` tag with a value, in any form, on a transaction or posting, which ledger uses in place of prices under -V and -X and ledgerlib does not.",
      severity: "error",
      floor: "warning",
    },
    "undeclared-tag": {
      description:
        "A tag on a transaction or posting has no tag directive above it with the same name in the same case.",
      severity: "off",
    },
  },
  validate: (context) => {
    const tables = context.use(journalTablesKey);
    const columns: TableColumns = columnsOf(tables);
    const declarations = firstDeclarations(tables);
    const reported = new Set<string>();
    const checkTag = (tag: Tag): void => {
      const declaration = declarations.get(tag.key);
      if (reported.has(tag.key) || (declaration !== undefined && declaration < tag.span.start)) {
        return;
      }
      reported.add(tag.key);
      context.diagnose("undeclared-tag", tag.span, undeclaredMessage(tag.key, declarations));
    };
    const checkOwner = (owner: OwnerKind, treeRow: number): void => {
      const tags = tagsOfOwnerRow(columns, treeRow);
      // A tag comes from a comment, so an owner without tags has nothing to check.
      if (tags.length === 0) {
        return;
      }
      for (const tag of tags.filter(setsValuation)) {
        context.diagnose("valuation-tag", tag.span, valuationTagMessage(tag, owner));
      }
      // Reusing one callback avoids the per-owner iterator allocations observed in profiling.
      // oxlint-disable-next-line unicorn/no-array-for-each
      firstSpellings(tags).forEach(checkTag);
    };
    const { transactions, postings } = columns;
    for (let transaction = 0; transaction < transactions.count; transaction += 1) {
      checkOwner("transaction", transactions.row[transaction] ?? 0);
      const to = transactions.postings[transaction + 1] ?? 0;
      for (let posting = transactions.postings[transaction] ?? 0; posting < to; posting += 1) {
        checkOwner("posting", postings.row[posting] ?? 0);
      }
    }
  },
});

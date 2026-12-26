import { defineService, definePlugin, journalTablesKey } from "@ledgerlib/core";
import type { DirectiveContext, DirectiveView, JournalTables, Span } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import {
  assertionLines,
  unrunAssertionMessage,
  unrunRule,
} from "../assertion-lines/assertion-lines.js";
import { compareCodePoints } from "../collation/collation.js";
import { commentNote, ledgerArgument } from "../declaration-lines/declaration-lines.js";
import type { DeclarationLine } from "../declaration-lines/declaration-lines.js";

export type TreeAccount = {
  readonly name: string;
  readonly fullName: string;
  /** The name ledger's register and accounts print: empty segments above the last are dropped. */
  readonly reportedName: string;
  readonly parent: TreeAccount | undefined;
  readonly children: readonly TreeAccount[];
  /**
   * The account's first `account` directive in its journal, as a view of that journal's
   * tables. A view holds its row, so it names the directive within one run only.
   */
  readonly declaration: DirectiveView | undefined;
};

export type AccountTree = {
  readonly root: TreeAccount;
  /** A top-level empty segment shares fullName "" with the root, so find("") returns the root. */
  readonly find: (fullName: string) => TreeAccount | undefined;
  /** Depth-first pre-order, root excluded. */
  readonly walk: () => readonly TreeAccount[];
};

export const accountTreeKey = defineService<AccountTree>("account-tree");

type MutableTreeAccount = {
  readonly name: string;
  readonly fullName: string;
  readonly reportedName: string;
  /** What a child's reported name starts with: this account's, unless this segment is empty. */
  readonly reportedPrefix: string;
  readonly parent: MutableTreeAccount | undefined;
  readonly children: MutableTreeAccount[];
  readonly childrenByName: Map<string, MutableTreeAccount>;
  declaration: DirectiveView | undefined;
};

const separator = ":";

// Ledger sorts siblings by UTF-8 bytes, so uppercase precedes lowercase and "Bank" precedes "Bank Fees".
function compareNames(left: MutableTreeAccount, right: MutableTreeAccount): number {
  return compareCodePoints(left.name, right.name);
}

function createTreeAccount(
  name: string,
  parent: MutableTreeAccount | undefined,
): MutableTreeAccount {
  const fullName =
    parent === undefined || parent.parent === undefined
      ? name
      : `${parent.fullName}${separator}${name}`;
  const parentPrefix = parent?.reportedPrefix ?? "";
  const reportedName = parentPrefix === "" ? name : `${parentPrefix}${separator}${name}`;
  return {
    name,
    fullName,
    reportedName,
    reportedPrefix: name === "" ? parentPrefix : reportedName,
    parent,
    children: [],
    childrenByName: new Map(),
    declaration: undefined,
  };
}

function insertAccount(
  root: MutableTreeAccount,
  index: Map<string, MutableTreeAccount>,
  fullName: string,
): MutableTreeAccount {
  const existing = index.get(fullName);
  if (existing !== undefined) {
    return existing;
  }
  let treeAccount = root;
  for (const name of fullName.split(separator)) {
    let child = treeAccount.childrenByName.get(name);
    if (child === undefined) {
      child = createTreeAccount(name, treeAccount);
      treeAccount.children.push(child);
      treeAccount.childrenByName.set(name, child);
      // A "" segment under the root has fullName "", which must not shadow the root.
      if (child.fullName !== "") {
        index.set(child.fullName, child);
      }
    }
    treeAccount = child;
  }
  return treeAccount;
}

// Iterative so that a very deep account name cannot overflow the call stack.
function sortChildren(root: MutableTreeAccount): void {
  const pending = [root];
  for (let treeAccount = pending.pop(); treeAccount !== undefined; treeAccount = pending.pop()) {
    treeAccount.children.sort(compareNames);
    for (const child of treeAccount.children) {
      pending.push(child);
    }
  }
}

/**
 * The declaration of each account in one journal: the first `account` directive naming it, in
 * file order, with an empty name skipped, as ledger reads a declaration once.
 */
function accountDeclarations(tables: JournalTables): ReadonlyMap<string, DirectiveView> {
  const declarations = new Map<string, DirectiveView>();
  for (const directive of tables.directives("account")) {
    const name = directive.argument;
    if (name !== "" && !declarations.has(name)) {
      declarations.set(name, directive);
    }
  }
  return declarations;
}

function buildAccountTree(tables: JournalTables): AccountTree {
  const root = createTreeAccount("", undefined);
  const index = new Map<string, MutableTreeAccount>();

  for (const [name, declaration] of accountDeclarations(tables)) {
    insertAccount(root, index, name).declaration = declaration;
  }
  // The raw account column names each posting's account; each name of this journal's names
  // table is inserted once, and the table holds each string once.
  const { postings, names } = columnsOf(tables);
  const inserted = new Set<number>();
  for (let row = 0; row < postings.count; row += 1) {
    const name = postings.account[row] ?? 0;
    if (!inserted.has(name)) {
      inserted.add(name);
      insertAccount(root, index, names[name] ?? "");
    }
  }

  sortChildren(root);

  const walk = (): readonly TreeAccount[] => {
    const ordered: TreeAccount[] = [];
    const pending = root.children.toReversed();
    for (let treeAccount = pending.pop(); treeAccount !== undefined; treeAccount = pending.pop()) {
      ordered.push(treeAccount);
      for (const child of treeAccount.children.toReversed()) {
        pending.push(child);
      }
    }
    return ordered;
  };

  return { root, find: (fullName) => (fullName === "" ? root : index.get(fullName)), walk };
}

function undeclaredMessage(account: string, declaration: DirectiveView | undefined): string {
  if (declaration !== undefined) {
    return `The account "${account}" is used before its declaration. Move "account ${account}" above its first use: ledger reads a declaration only for what follows it.`;
  }
  return `The account "${account}" is used but never declared. Add "account ${account}" above its first use, or check the account name for a typo.`;
}

// ledger moves or values postings by these lines, so a journal that keeps them reads differently in ledger.
function refuseUnappliedLines(directive: DirectiveView, context: DirectiveContext): void {
  for (const line of directive.body) {
    if (line.keyword === "alias") {
      context.diagnose("account-alias", line, aliasMessage(line, directive.argument));
    } else if (line.keyword === "payee") {
      context.diagnose("account-payee", line, payeeMessage(line, directive.argument));
    } else if (line.keyword === "value") {
      context.diagnose("account-value", line, valueMessage(line, directive.argument));
    }
  }
}

function aliasMessage(line: DeclarationLine, account: string): string {
  const argument = ledgerArgument(line);
  return `ledger reads a posting to "${argument}" as a posting to "${account}" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write "${account}" where postings write "${argument}", or declare "account ${argument}" if it is an account of its own.${commentNote(line)}`;
}

function payeeMessage(line: DeclarationLine, account: string): string {
  const argument = ledgerArgument(line);
  return `ledger moves a posting to an account ending in "Unknown" to "${account}" because of this line, when its transaction's payee matches "${argument}", and ledgerlib does not apply payee lines, so the two would report different balances. Remove the line, then write "${account}" in place of the Unknown account.${commentNote(line)}`;
}

function valueMessage(line: DeclarationLine, account: string): string {
  const argument = ledgerArgument(line);
  return `ledger values every commodity posted to "${account}" by the expression "${argument}" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.${commentNote(line)}`;
}

export const accountsPlugin = definePlugin({
  name: "accounts",
  directives: {
    // The tree reads declarations from the journal in annotate; parse only rejects a nameless directive.
    account: (directive, context) => {
      if (directive.argument === "") {
        context.diagnose(
          "missing-account-name",
          directive,
          'An "account" directive needs an account name. Write it as "account Assets:Bank".',
        );
      } else {
        refuseUnappliedLines(directive, context);
      }
      for (const line of assertionLines(directive)) {
        context.diagnose(unrunRule(line), line, unrunAssertionMessage(line, "accounts"));
      }
    },
  },
  rules: {
    "missing-account-name": {
      description: "An account directive has no account name after the keyword.",
      severity: "error",
    },
    "account-alias": {
      description:
        "An alias line under an account directive, which ledger applies to postings and ledgerlib does not.",
      severity: "error",
      floor: "error",
    },
    "account-payee": {
      description:
        "A payee line under an account directive, which ledger applies to postings and ledgerlib does not.",
      severity: "error",
      floor: "error",
    },
    "account-value": {
      description:
        "A value line under an account directive, which ledger uses in place of prices under -V and -X and ledgerlib does not.",
      severity: "error",
      floor: "warning",
    },
    "unrun-check": {
      description:
        "A check line under an account directive, which ledger evaluates and warns about when false, and ledgerlib does not evaluate.",
      severity: "warning",
    },
    "unrun-assert": {
      description:
        "An assert line under an account directive, which ledger evaluates and refuses the journal over when false, and ledgerlib does not evaluate.",
      severity: "error",
    },
    "undeclared-account": {
      description: "An account is used in a posting but no account directive above it declares it.",
      severity: "off",
    },
  },
  annotate: (context) => {
    context.provide(accountTreeKey, buildAccountTree(context.use(journalTablesKey)));
  },
  validate: (context) => {
    const tree = context.use(accountTreeKey);
    // Each posting's account and offsets come from the columns, so no view is made.
    const columns = columnsOf(context.use(journalTablesKey));
    const { names, tree: rows } = columns;
    // The first posting of each name, by index into this journal's names table: a periodic
    // posting is a use as a transaction's is, whichever comes first in the file.
    const firstUses = new Map<number, Span>();
    const collect = (postings: TableColumns["postings"]): void => {
      for (let row = 0; row < postings.count; row += 1) {
        const name = postings.account[row] ?? 0;
        const treeRow = postings.row[row] ?? 0;
        const start = rows.start[treeRow] ?? 0;
        const earlier = firstUses.get(name);
        if (earlier === undefined || start < earlier.start) {
          firstUses.set(name, { start, end: rows.end[treeRow] ?? 0 });
        }
      }
    };
    collect(columns.postings);
    collect(columns.periodicPostings);
    const uses = [...firstUses].toSorted(([, left], [, right]) => left.start - right.start);
    for (const [name, posting] of uses) {
      const account = names[name] ?? "";
      const declaration = tree.find(account)?.declaration;
      // ledger reads a declaration only for the postings below it, so one declared above the
      // first posting is declared above every later one too.
      if (declaration !== undefined && declaration.start < posting.start) {
        continue;
      }
      context.diagnose("undeclared-account", posting, undeclaredMessage(account, declaration));
    }
  },
});

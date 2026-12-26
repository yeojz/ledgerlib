import { defineService, defineColumn, definePlugin, journalTablesKey } from "@ledgerlib/core";
import type {
  AnnotateContext,
  AnnotationReader,
  JournalTables,
  Span,
  ValidateContext,
} from "@ledgerlib/core";
import {
  BRANCH_KIND,
  NONE,
  columnsOf,
  commentFieldsOfRow,
  metadataOfRow,
  viewsOf,
} from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { tagsOfComment } from "../tags/tags.js";
import type { Tag } from "../tags/tags.js";
import { isUuidTag, uuidCommentAfter } from "./uuid-comments.js";
import { transactionUuidsKey } from "./uuid-service.js";
import type { TransactionUuids, UuidLookup } from "./uuid-service.js";
import { transactionsReport } from "./transactions-report.js";

export { isUuidTag } from "./uuid-comments.js";
export { transactionUuidsKey } from "./uuid-service.js";
export type { TransactionUuids, UuidLookup } from "./uuid-service.js";

/** A uuid tag ledger reads as an identity: a value tag, or a typed tag with a quoted value. */
type UuidTag = { readonly value: string; readonly span: Span };

const noUuidTags: readonly UuidTag[] = [];

// ledger crashes on an empty typed value as it does on a uuid tag with no value, so that is no identity.
function isReadTypedUuidTag(tag: Tag): boolean {
  return tag.form === "typed" && tag.value !== "" && isUuidTag(tag);
}

type UnreadForm = "expression" | "flag";

/** A uuid tag ledger may not read the way ledgerlib does, for the unread-uuid-tag rule. */
type UnreadTag = { readonly form: UnreadForm; readonly span: Span };

const noUnreadTags: readonly UnreadTag[] = [];

// An empty typed value is reported with the tags that have no value, because ledger fails on it the same way.
function unreadFormOf(tag: Tag): UnreadForm | undefined {
  if (tag.form === "expression" || tag.form === "flag") {
    return tag.form;
  }
  return tag.form === "typed" && tag.value === "" ? "flag" : undefined;
}

/**
 * The uuid tags of one transaction's or posting's own comments, in order: those ledger reads,
 * those in a form it may not, and the tree row of the comment holding the last one read.
 */
type OwnerUuids = {
  readonly tags: readonly UuidTag[];
  readonly unread: readonly UnreadTag[];
  readonly identityRow: number;
};

/*
 * Reads the comments of tree row `owner` that mention the word, from their rows. A value tag's
 * metadata is read straight from the source; only another comment is decoded whole, once, for
 * the tag reader. Undefined when no comment mentions the word, which is most transactions, so
 * they allocate nothing.
 */
function readUuidTagsOf(columns: TableColumns, owner: number): OwnerUuids | undefined {
  let tags: UuidTag[] | undefined;
  let unread: UnreadTag[] | undefined;
  let identityRow: number = NONE;
  let found = false;
  for (
    let row = uuidCommentAfter(columns, owner, owner);
    row !== NONE;
    row = uuidCommentAfter(columns, owner, row)
  ) {
    found = true;
    const metadata = metadataOfRow(columns, row);
    if (metadata !== undefined) {
      if (isUuidTag(metadata)) {
        tags ??= [];
        tags.push(metadata);
        identityRow = row;
      }
      continue;
    }
    for (const tag of tagsOfComment(commentFieldsOfRow(columns, row))) {
      if (isReadTypedUuidTag(tag)) {
        tags ??= [];
        tags.push(tag);
        identityRow = row;
      }
      const form = isUuidTag(tag) ? unreadFormOf(tag) : undefined;
      if (form !== undefined) {
        unread ??= [];
        unread.push({ form, span: tag.span });
      }
    }
  }
  return found
    ? { tags: tags ?? noUuidTags, unread: unread ?? noUnreadTags, identityRow }
    : undefined;
}

/** What ledger treats as the transaction's identity: its last uuid tag. */
function identityTagOf(tags: readonly UuidTag[]): UuidTag | undefined {
  return tags[tags.length - 1];
}

/**
 * A transaction's identity, written at its row by its own journal: the uuid ledger reads and
 * the tree row of the comment holding it. A uuid tag is a whole comment, so that comment is the
 * one the uuid was written in. It keeps no view: the comment view is built from the asking
 * transaction's tables only when asked for.
 */
type Identity = {
  readonly value: string;
  readonly commentRow: number;
};

const identityKey = defineColumn("transaction")<Identity>("uuid/identity");

// Whether any posting among the children of transaction tree row `from` has a comment that mentions the word.
function postingsMention(columns: TableColumns, from: number): boolean {
  const { tree } = columns;
  const to = tree.next[from] ?? from;
  for (let child = from + 1; child < to; child = tree.next[child] ?? to) {
    if (
      tree.kind[child] === BRANCH_KIND.posting &&
      uuidCommentAfter(columns, child, child) !== NONE
    ) {
      return true;
    }
  }
  return false;
}

/** A transaction of this journal with a comment that mentions the word, by its row, and its own uuid tags. */
type Scanned = {
  readonly row: number;
  readonly tags: readonly UuidTag[];
  readonly unread: readonly UnreadTag[];
  readonly onPostings: boolean;
};

/** The first holder of a uuid, as a transaction row of this journal's tables, and whether others hold it too. */
type Holders = { readonly first: number; readonly several: boolean };

function hold(holders: Map<string, Holders>, uuid: string, row: number): void {
  const known = holders.get(uuid);
  holders.set(uuid, {
    first: known?.first ?? row,
    several: known !== undefined,
  });
}

/** Indexed by ledger's identity, so a transaction with several uuid tags holds only its last. */
type TransactionHolders = {
  /** The row of the first transaction of this journal holding the uuid, in the transactions table. */
  readonly firstHolderOf: (uuid: string) => number | undefined;
  /** Every transaction annotate read, in file order, so validate reads no comment twice. */
  readonly scanned: readonly Scanned[];
};

const transactionHoldersKey = defineService<TransactionHolders>("transaction-uuid-holders");

const noHolder: UuidLookup = { kind: "none" };
const severalHolders: UuidLookup = { kind: "several" };

type Index = {
  readonly byIdentity: ReadonlyMap<string, Holders>;
  readonly scanned: readonly Scanned[];
};

// Writes each transaction's identity at its row and indexes this journal's holders by row.
function indexUuids(context: AnnotateContext, tables: JournalTables): Index {
  const columns = columnsOf(tables);
  const views = viewsOf(tables);
  const byIdentity = new Map<string, Holders>();
  const scanned: Scanned[] = [];
  for (let row = 0; row < columns.transactions.count; row += 1) {
    const from = columns.transactions.row[row] ?? 0;
    const own = readUuidTagsOf(columns, from);
    const onPostings = postingsMention(columns, from);
    if (own === undefined && !onPostings) {
      continue;
    }
    const tags = own?.tags ?? noUuidTags;
    scanned.push({
      row,
      tags,
      unread: own?.unread ?? noUnreadTags,
      onPostings,
    });
    const identity = identityTagOf(tags);
    if (identity === undefined || own === undefined) {
      continue;
    }
    // annotate takes a view, so only a transaction with an identity gets one, and nothing keeps it.
    context.annotate(views.transaction(row), identityKey, {
      value: identity.value,
      commentRow: own.identityRow,
    });
    hold(byIdentity, identity.value, row);
  }
  return { byIdentity, scanned };
}

/*
 * A relational plugin service answers from one journal's standpoint, so it guards by its own tables,
 * as journal-references does. A uuid is intrinsic to its transaction's text, so uuidOf and
 * identityCommentOf answer for a transaction of any journal of the run, reading the identity
 * its own journal wrote; only lookup, an index over this journal's rows, is this journal's own.
 */
function createServices(
  reader: AnnotationReader,
  tables: JournalTables,
  { byIdentity, scanned }: Index,
): { readonly uuids: TransactionUuids; readonly holders: TransactionHolders } {
  const firstHolderOf = (uuid: string): number | undefined => byIdentity.get(uuid)?.first;
  return {
    uuids: {
      // The holder's view is made only when the lookup answers with it.
      lookup: (uuid) => {
        const found = byIdentity.get(uuid);
        if (found === undefined) {
          return noHolder;
        }
        if (found.several) {
          return severalHolders;
        }
        const views = viewsOf(tables);
        return { kind: "one", transaction: views.transaction(found.first) };
      },
      uuidOf: (transaction) => reader.annotation(transaction, identityKey)?.value,
      identityCommentOf: (transaction) => {
        const identity = reader.annotation(transaction, identityKey);
        if (identity === undefined) {
          return undefined;
        }
        // The transaction may be another journal's, so its comment is read from its own tables.
        const views = viewsOf(transaction.tables);
        return views.comment(identity.commentRow);
      },
    },
    holders: { firstHolderOf, scanned },
  };
}

const repeatedMessage =
  "ledger reads only the last uuid line of a transaction and ignores this one. Remove this line.";

const duplicateMessage =
  'Another transaction earlier in this journal has the same uuid. ledger refuses a journal where the two transactions differ and counts only one where they match. To give this transaction its own uuid, remove this line and run "ledgerlib uuid". If it was entered twice, remove the transaction.';

function sharedMessage(otherJournal: string): string {
  return `Another transaction in journal "${otherJournal}" has the same uuid. Remove this line and run "ledgerlib uuid" to give this transaction its own.`;
}

const unreadMessages: Readonly<Record<UnreadForm, string>> = {
  expression:
    'ledger reads the value after "::" as an expression, and ledgerlib reads only one quoted string there. Write it as "; UUID: <value>" with one colon.',
  flag: 'Some versions of ledger may fail to load a journal where a transaction carries a uuid tag with no value. Remove the tag, or write it as "; UUID: <value>".',
};

const postingMessage =
  "A uuid names a transaction, so it is ignored on a posting. Move the line under the transaction's date line, above the first posting.";

function otherJournalHolding(context: ValidateContext, uuid: string): string | undefined {
  for (const name of context.journalNames) {
    if (
      name !== context.journalName &&
      context.useIn(name, transactionHoldersKey).firstHolderOf(uuid) !== undefined
    ) {
      return name;
    }
  }
  return undefined;
}

// Ledger keeps the last uuid tag, so every earlier one is ignored.
function reportIgnoredTags(context: ValidateContext, uuidTags: readonly UuidTag[]): void {
  for (let index = 0; index < uuidTags.length - 1; index += 1) {
    const tag = uuidTags[index];
    if (tag !== undefined) {
      context.diagnose("repeated-uuid-tag", tag.span, repeatedMessage);
    }
  }
}

// Both are rows of this journal's transactions table, so equal rows are the same transaction.
function isDuplicate(holders: TransactionHolders, row: number, uuid: string): boolean {
  return holders.firstHolderOf(uuid) !== row;
}

function reportShared(context: ValidateContext, tag: UuidTag): void {
  const other = otherJournalHolding(context, tag.value);
  if (other !== undefined) {
    context.diagnose("shared-uuid", tag.span, sharedMessage(other));
  }
}

function checkPostingTags(context: ValidateContext, columns: TableColumns, from: number): void {
  const { tree } = columns;
  const to = tree.next[from] ?? from;
  for (let child = from + 1; child < to; child = tree.next[child] ?? to) {
    if (tree.kind[child] !== BRANCH_KIND.posting) {
      continue;
    }
    for (const tag of readUuidTagsOf(columns, child)?.tags ?? noUuidTags) {
      context.diagnose("posting-uuid", tag.span, postingMessage);
    }
  }
}

export const uuidPlugin = definePlugin({
  name: "uuid",
  requires: ["tags"],
  rules: {
    "repeated-uuid-tag": {
      description:
        "A transaction has more than one uuid tag, in any key casing; ledger reads only the last.",
      severity: "error",
    },
    "duplicate-uuid": {
      description:
        "Several transactions of one journal have the same uuid; ledger refuses the journal when they differ.",
      severity: "error",
      floor: "error",
    },
    "shared-uuid": {
      description: "A transaction has the same uuid as a transaction of another journal.",
      severity: "warning",
    },
    "unread-uuid-tag": {
      description:
        "A transaction comment has a typed uuid:: tag whose value is not one quoted string, which ledger evaluates as an expression and ledgerlib does not read, or a uuid tag with no value, which some versions of ledger may fail to load.",
      severity: "error",
      floor: "error",
    },
    "posting-uuid": {
      description:
        "A posting has a uuid tag, in any key casing, which names nothing: only a transaction has a uuid.",
      severity: "warning",
    },
  },
  reports: { transactions: transactionsReport },
  annotate: (context) => {
    const tables = context.use(journalTablesKey);
    const { uuids, holders } = createServices(context, tables, indexUuids(context, tables));
    context.provide(transactionUuidsKey, uuids);
    context.provide(transactionHoldersKey, holders);
  },
  validate: (context) => {
    const holders = context.use(transactionHoldersKey);
    const sharesJournalSet = context.journalNames.size > 1;
    const columns = columnsOf(context.use(journalTablesKey));
    // Validate reads rows and spans alone, so it makes no transaction view.
    for (const { row, tags, unread, onPostings } of holders.scanned) {
      if (onPostings) {
        checkPostingTags(context, columns, columns.transactions.row[row] ?? 0);
      }
      const identity = identityTagOf(tags);
      reportIgnoredTags(context, tags);
      if (identity !== undefined) {
        if (isDuplicate(holders, row, identity.value)) {
          context.diagnose("duplicate-uuid", identity.span, duplicateMessage);
        } else if (sharesJournalSet) {
          reportShared(context, identity);
        }
      }
      for (const tag of unread) {
        context.diagnose("unread-uuid-tag", tag.span, unreadMessages[tag.form]);
      }
    }
  },
});

import {
  parseCalendarDate,
  type Amount,
  type SpanIssue,
  type JournalTables,
  type PostingView,
  type TransactionView,
} from "@ledgerlib/core";
import { isUuidTag, tagsOfComment } from "@ledgerlib/plugins/internal";
import { failed, succeeded, type Outcome } from "../outcome.js";
import { amountOf } from "./amount-of.js";
import type { PostingFields, TransactionFields } from "../types.js";
import type { UuidLine } from "./render-transaction.js";

type ReadBack = {
  readonly fields: TransactionFields;
  readonly identity: UuidLine;
  readonly parsed: { readonly tables: JournalTables; readonly diagnostics: readonly SpanIssue[] };
};

type Comments = TransactionView["comments"];

function sameAmount({ read, given }: { read: Amount; given: Amount }): boolean {
  const scale = Math.max(read.scale, given.scale);
  return (
    read.commodity === given.commodity &&
    read.quantity * 10n ** BigInt(scale - read.scale) ===
      given.quantity * 10n ** BigInt(scale - given.scale)
  );
}

function sameNotes({
  comments,
  expected,
}: {
  comments: Comments;
  expected: readonly string[];
}): boolean {
  return (
    comments.length === expected.length &&
    comments.every((comment, position) => comment.body === expected[position])
  );
}

function hasNoTags(comments: Comments): boolean {
  return comments.every((comment) => tagsOfComment(comment).length === 0);
}

function postingIssue({
  read,
  given,
}: {
  read: PostingView;
  given: PostingFields;
}): string | undefined {
  if (read.account !== given.account) {
    return `account "${given.account}"`;
  }
  const readAmount = read.amount?.value;
  const amountsMatch =
    given.amount === undefined
      ? readAmount === undefined
      : readAmount !== undefined && sameAmount({ read: readAmount, given: amountOf(given.amount) });
  if (!amountsMatch) {
    return `amount of "${given.account}"`;
  }
  const notes = given.note === undefined ? [] : [given.note];
  if (
    !sameNotes({ comments: read.comments, expected: notes }) ||
    !hasNoTags(read.comments) ||
    read.metadata.length > 0
  ) {
    return `note of "${given.account}"`;
  }
  return undefined;
}

function headerIssue({
  read,
  fields,
}: {
  read: TransactionView;
  fields: TransactionFields;
}): string | undefined {
  const date = parseCalendarDate(fields.date);
  if (
    date === undefined ||
    read.date.year !== date.year ||
    read.date.month !== date.month ||
    read.date.day !== date.day
  ) {
    return "date";
  }
  if (read.status !== (fields.status ?? "uncleared")) {
    return "status";
  }
  if (read.code !== fields.code) {
    return "code";
  }
  return read.payee === fields.payee ? undefined : "payee";
}

function noteIssue({
  read,
  readBack: { fields, identity },
}: {
  read: TransactionView;
  readBack: ReadBack;
}): string | undefined {
  const notes = [...(fields.note === undefined ? [] : [fields.note]), identity.body];
  // A typed uuid tag is no core metadata, so the tags reader decides, as it does for the uuid plugin.
  const tags = read.comments.flatMap(tagsOfComment);
  const onlyUuidTag =
    tags.length === 1 &&
    tags[0] !== undefined &&
    isUuidTag(tags[0]) &&
    tags[0].value === identity.uuid;
  return sameNotes({ comments: read.comments, expected: notes }) && onlyUuidTag
    ? undefined
    : "note";
}

function issueOf({
  read,
  readBack,
}: {
  read: TransactionView;
  readBack: ReadBack;
}): string | undefined {
  const { postings } = readBack.fields;
  if (read.postings.length !== postings.length) {
    return "postings";
  }
  return (
    headerIssue({ read, fields: readBack.fields }) ??
    noteIssue({ read, readBack }) ??
    postings
      .map((given, position) => {
        const posting = read.postings[position];
        return posting === undefined ? "postings" : postingIssue({ read: posting, given });
      })
      .find((issue) => issue !== undefined)
  );
}

/** Reads the written transaction back as ledger would, so a field holding ledger syntax is refused instead of becoming a tag, a second posting field or a different account. */
export function checkTransactionReadsBack(readBack: ReadBack): Outcome<undefined, string> {
  const { tables, diagnostics } = readBack.parsed;
  const { entries } = tables;
  const [entry] = entries;
  const issue =
    diagnostics.length === 0 && entries.length === 1 && entry?.kind === "transaction"
      ? issueOf({ read: entry, readBack })
      : "transaction";
  if (issue === undefined) {
    return succeeded(undefined);
  }
  return failed(
    `The ${issue} would not read back as given once written as ledger text. Change it so it holds no ledger syntax: no tag such as "name: value", no two spaces inside a name, and no leading * or !.`,
  );
}

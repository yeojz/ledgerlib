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
import type { PostingFields, TagFields, TransactionFields } from "../types.js";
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

/** The comments after the first `skipped`, one for each tag given, in order: the name of the first tag that is not the one given. */
function tagIssue({
  comments,
  skipped,
  given,
}: {
  comments: Comments;
  skipped: number;
  given: readonly TagFields[];
}): string | undefined {
  const differing = given.find((tag, position) => {
    const comment = comments[skipped + position];
    const [read] = comment === undefined ? [] : tagsOfComment(comment);
    return read?.form !== "value" || read.key !== tag.key || read.value !== tag.value;
  });
  return differing === undefined ? undefined : `tag "${differing.key}"`;
}

function sameCost({
  read,
  given,
}: {
  read: PostingView["cost"];
  given: PostingFields["cost"];
}): boolean {
  const price = given?.unit ?? given?.total;
  if (read === undefined || given === undefined || price === undefined) {
    return read === undefined && price === undefined;
  }
  return (
    !read.fixated &&
    read.kind === (given.unit === undefined ? "total" : "unit") &&
    sameAmount({ read: read.amount.value, given: amountOf(price) })
  );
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
  if (!sameCost({ read: read.cost, given: given.cost })) {
    return `cost of "${given.account}"`;
  }
  const notes = given.note === undefined ? [] : [given.note];
  const tags = given.tags ?? [];
  if (
    read.comments.length !== notes.length + tags.length ||
    !sameNotes({ comments: read.comments.slice(0, notes.length), expected: notes }) ||
    read.comments.slice(0, notes.length).some((comment) => tagsOfComment(comment).length > 0)
  ) {
    return `note of "${given.account}"`;
  }
  const tag = tagIssue({ comments: read.comments, skipped: notes.length, given: tags });
  return tag === undefined ? undefined : `${tag} of "${given.account}"`;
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
  const given = fields.tags ?? [];
  const comments = read.comments.slice(0, notes.length);
  // A typed uuid tag is no core metadata, so the tags reader decides, as it does for the uuid plugin.
  const tags = comments.flatMap(tagsOfComment);
  const onlyUuidTag =
    tags.length === 1 &&
    tags[0] !== undefined &&
    isUuidTag(tags[0]) &&
    tags[0].value === identity.uuid;
  return read.comments.length === notes.length + given.length &&
    sameNotes({ comments, expected: notes }) &&
    onlyUuidTag
    ? tagIssue({ comments: read.comments, skipped: notes.length, given })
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
    `The ${issue} would not read back as given once written as ledger text. Change it so it holds no ledger syntax: no tag such as "name: value", which goes in tags, no two spaces inside a name, and no leading * or !.`,
  );
}

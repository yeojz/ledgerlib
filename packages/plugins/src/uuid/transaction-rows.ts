import {
  parse,
  type Amount,
  type CalendarDate,
  type CommentView,
  type PostingView,
  type TransactionView,
} from "@ledgerlib/core";
import type { AmountFields } from "../report-rows/amount-fields.js";
import { tagsOfComment } from "../tags/tags.js";
import { trimWhitespace } from "../tags/tags-of-comment.js";
import { hasControlCharacter } from "../tags/control-characters.js";
import { isUuidTag } from "./uuid-comments.js";

/** What a posting paid for its amount, by its kind: `unit` is written `@` and `total` is written `@@`. */
export type CostFields =
  | { readonly unit: AmountFields; readonly total?: never }
  | { readonly total: AmountFields; readonly unit?: never };

/** A tag with a value, written `; key: value`. */
export type TagFields = { readonly key: string; readonly value: string };

/**
 * A kind of thing a transaction may hold that some set of fields cannot: a cost, a lot annotation,
 * tags, or more comments than a note. Balance assertions, virtual postings, auxiliary dates and
 * posting statuses are refused by the core's reader, so no row holds one.
 */
export type BeyondField = "cost" | "lot" | "tags" | "comments";

/** A posting of a transaction row: the fields a write takes, the amount and the cost exactly as written, and its tags in order, absent when it has none. */
export type TransactionRowPosting = {
  readonly account: string;
  readonly amount?: AmountFields;
  readonly cost?: CostFields;
  readonly note?: string;
  readonly tags?: readonly TagFields[];
};

/** One include line of a transaction row's include chain: the part holding it, its line and its column. */
export type IncludedFromFields = {
  readonly address: string;
  readonly line: number;
  readonly column: number;
};

/**
 * One transaction as the `transactions` report lists it and a write answers it: the fields a write takes, with its uuid, where it is, and what the fields cannot hold.
 * It is the one row that says where a transaction is; a report row names its transaction by uuid alone, and a program finds the place here.
 * `address` is the address of the part the transaction is in, absent for a journal read from text with no address; `line` is its first line in that part;
 * `includedFrom` is the include chain that reached that part, nearest first, absent in the top part, as a diagnostic names them.
 * `tags` holds the transaction's own tags in the order written, without its uuid, and is absent when it has none.
 *
 * `beyondFields` lists what the transaction holds beyond the fields a write took in 0.1.1: the date, status, code, payee, one note,
 * and each posting's account, amount and note. It lists a cost and a tag although the row gives them as fields, so a program that
 * sends back only those first fields, and only when the list is empty, still loses nothing.
 * `lostOnReplace` lists what a replace drops even when it is given every field of the row: a fixated cost, a lot annotation, a tag
 * with no value or a typed one, a `uuid` tag that is not the transaction's uuid, a `payee` tag, a tag whose comment holds a control
 * character or text that is not valid, or a second comment without a tag. When it is empty, sending every field back loses nothing.
 */
export type TransactionRow = {
  readonly kind: "transaction";
  readonly uuid: string | null;
  readonly address?: string;
  readonly line: number;
  readonly includedFrom?: readonly IncludedFromFields[];
  readonly date: string;
  readonly status?: "cleared" | "pending";
  readonly code?: string;
  readonly payee: string;
  readonly note?: string;
  readonly tags?: readonly TagFields[];
  readonly postings: readonly TransactionRowPosting[];
  readonly beyondFields: readonly BeyondField[];
  readonly lostOnReplace: readonly BeyondField[];
};

const beyondOrder: readonly BeyondField[] = ["cost", "lot", "tags", "comments"];

/** Where a transaction starts, as a diagnostic names it: its part's address, its line there and the include chain that reached that part. */
function placeOf(
  transaction: TransactionView,
): Pick<TransactionRow, "address" | "line" | "includedFrom"> {
  const { address, line, includedFrom } = transaction.tables.locate(transaction.start);
  return {
    ...(address === undefined ? {} : { address }),
    line,
    ...(includedFrom.length === 0
      ? {}
      : {
          // A part an include line reads always has an address, since a journal given as text cannot include.
          includedFrom: includedFrom.map((link) => ({
            address: link.address ?? "",
            line: link.line,
            column: link.column,
          })),
        }),
  };
}

function dateOf({ year, month, day }: CalendarDate): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The quantity exactly as the journal writes it, as a plain decimal with no grouping. */
function exactQuantityOf({ quantity, scale }: Amount): string {
  const sign = quantity < 0n ? "-" : "";
  const digits = (quantity < 0n ? -quantity : quantity).toString().padStart(scale + 1, "0");
  return scale === 0
    ? `${sign}${digits}`
    : `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** An amount exactly as written: its commodity and its quantity, unrounded. */
export function exactAmountFieldsOf(amount: Amount): AmountFields {
  return { commodity: amount.commodity, quantity: exactQuantityOf(amount) };
}

/**
 * Whether a tag's key is one ledger reads as something else: the transaction's uuid, or the payee,
 * which a `payee` tag replaces. A write has a field for each, so its tags take neither.
 */
export function isReservedTagKey(key: string): boolean {
  return isUuidTag({ key }) || key.toLowerCase() === "payee";
}

/** What a transaction holds beyond the fields of 0.1.1, and what of it no field gives. */
type Beyond = { readonly fields: Set<BeyondField>; readonly lost: Set<BeyondField> };

function listed(kinds: ReadonlySet<BeyondField>): readonly BeyondField[] {
  return beyondOrder.filter((kind) => kinds.has(kind));
}

// A write takes no control character. The whole comment is judged, not the tag read from it, because ledger
// reads no tag, or another key, where a vertical tab or form feed stands beside the key.
function isWritableComment({ text }: CommentView): boolean {
  return !hasControlCharacter(trimWhitespace(text)) && text.isWellFormed();
}

type CommentFields = { readonly note?: string; readonly tags?: readonly TagFields[] };

/** The note and the tags a list of comments gives as fields, and what else they hold. */
function commentFieldsOf(comments: readonly CommentView[], beyond: Beyond): CommentFields {
  const notes: string[] = [];
  const tags: TagFields[] = [];
  for (const comment of comments) {
    const [tag] = tagsOfComment(comment);
    if (tag === undefined) {
      notes.push(comment.body);
      continue;
    }
    beyond.fields.add("tags");
    if (tag.form === "value" && !isReservedTagKey(tag.key) && isWritableComment(comment)) {
      tags.push({ key: tag.key, value: tag.value });
    } else {
      beyond.lost.add("tags");
    }
  }
  if (comments.length > 1) {
    beyond.fields.add("comments");
  }
  const [note, ...otherNotes] = notes;
  if (otherNotes.length > 0) {
    beyond.lost.add("comments");
  }
  return {
    ...(note === undefined ? {} : { note }),
    ...(tags.length === 0 ? {} : { tags }),
  };
}

function costOf(cost: NonNullable<PostingView["cost"]>, beyond: Beyond): CostFields | undefined {
  beyond.fields.add("cost");
  if (cost.fixated) {
    beyond.lost.add("cost");
    return undefined;
  }
  const amount = exactAmountFieldsOf(cost.amount.value);
  return cost.kind === "unit" ? { unit: amount } : { total: amount };
}

function postingOf(posting: PostingView, beyond: Beyond): TransactionRowPosting {
  const cost = posting.cost === undefined ? undefined : costOf(posting.cost, beyond);
  if (posting.lot !== undefined) {
    beyond.fields.add("lot");
    beyond.lost.add("lot");
  }
  const amount = posting.amount?.value;
  return {
    account: posting.account,
    ...(amount === undefined ? {} : { amount: exactAmountFieldsOf(amount) }),
    ...(cost === undefined ? {} : { cost }),
    ...commentFieldsOf(posting.comments, beyond),
  };
}

// The comment holding the uuid is the transaction's identity, not a note; any other uuid tag is a tag.
function isIdentity(comment: CommentView, identity: CommentView | undefined): boolean {
  if (identity === undefined || comment.row !== identity.row) {
    return false;
  }
  const tags = tagsOfComment(comment);
  return tags.length === 1 && tags[0] !== undefined && isUuidTag(tags[0]);
}

/**
 * A transaction as a row: the fields a write takes, read from the journal. The orchestrator compares a
 * write's fields with these to tell a repeated write from a new one, so the listing and the
 * replay read a transaction one way.
 */
export function transactionRowOf({
  transaction,
  uuid,
  identity,
}: {
  transaction: TransactionView;
  uuid: string | undefined;
  identity: CommentView | undefined;
}): TransactionRow {
  const beyond: Beyond = { fields: new Set(), lost: new Set() };
  const comments = transaction.comments.filter((comment) => !isIdentity(comment, identity));
  const commentFields = commentFieldsOf(comments, beyond);
  const postings = transaction.postings.map((posting) => postingOf(posting, beyond));
  const { status, code } = transaction;
  return {
    kind: "transaction",
    uuid: uuid ?? null,
    ...placeOf(transaction),
    date: dateOf(transaction.date),
    ...(status === "uncleared" ? {} : { status }),
    ...(code === undefined ? {} : { code }),
    payee: transaction.payee,
    ...commentFields,
    postings,
    beyondFields: listed(beyond.fields),
    lostOnReplace: listed(beyond.lost),
  };
}

/** C0 controls but tab, DEL, the C1 controls (U+0085 among them), and the line and paragraph separators. */
function isRefusedInUuid(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (
    (code < 0x20 && code !== 0x09) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029
  );
}

/** A uuid a caller gives, as the uuid plugin reads it back, or why it is refused. */
export type ClientUuidRead =
  | { readonly ok: true; readonly uuid: string }
  | { readonly ok: false; readonly issue: string };

/**
 * Reads a uuid a caller gives for a transaction, by the rule every writer of uuids shares: one
 * line of well-formed text, with no space at either end, no C0 control but a tab, no DEL, no C1
 * control (U+0085 among them) and no line or paragraph separator (U+2028, U+2029), that a
 * `; UUID:` comment reads back as exactly itself. A uuid is opaque, as ledger reads it: any value, compared exactly, case included, so a
 * bank's reference or another tool's identifier is a uuid as much as a uuidv4 is.
 */
export function readClientUuid(value: string): ClientUuidRead {
  if (value === "" || value.trim() !== value) {
    return {
      ok: false,
      issue: `The uuid ${JSON.stringify(value)} is empty or has a space at one end. Give it as text with no space at either end.`,
    };
  }
  // ledger ends a line at NUL and may read other control characters as something else, a line separator ends a line in some readers, and half of a surrogate pair cannot be saved as UTF-8, so such a uuid would not be the one written.
  if (!value.isWellFormed() || [...value].some(isRefusedInUuid)) {
    return {
      ok: false,
      issue: `The uuid ${JSON.stringify(value)} has a character that cannot be written on one line, such as a control character, a line or paragraph separator, or half of a surrogate pair. Remove it.`,
    };
  }
  const { tables, diagnostics } = parse(
    `2000-01-01 Uuid\n    ; UUID: ${value}\n    Assets:A  1 X\n    Assets:B\n`,
  );
  const [transaction] = tables.transactions;
  const read =
    diagnostics.length === 0 && tables.transactions.length === 1 && transaction !== undefined
      ? transaction.metadata
      : [];
  const [only] = read;
  if (read.length !== 1 || only === undefined || !isUuidTag(only) || only.value !== value) {
    return {
      ok: false,
      issue: `The uuid ${JSON.stringify(value)} would not read back as itself from a "; UUID:" line. Give it on one line, without a tag such as "name: value".`,
    };
  }
  return { ok: true, uuid: value };
}

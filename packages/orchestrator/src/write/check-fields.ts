import { parse, parseCalendarDate } from "@ledgerlib/core";
import { hasControlCharacter, isReservedTagKey } from "@ledgerlib/plugins/internal";
import { failed, succeeded, type Outcome } from "../outcome.js";
import type { AmountFields, PostingFields, TagFields, TransactionFields } from "../types.js";

type Check = Outcome<undefined, string>;

const plainDecimal = /^-?\d+(\.\d+)?$/;
const lineBreak = /[\r\n]/;
// ledger reads [2024-03-01] in a note as a posting date and [=2024-05-01] as an effective date.
const dateInNote = /\[[\d=]/;

function emptyField(field: string): Check {
  return failed(`The ${field} is empty. Give the ${field} as text.`);
}

function checkOneLine({ field, value }: { field: string; value: string }): Check {
  if (lineBreak.test(value)) {
    return failed(`The ${field} has a line break. Write the ${field} on one line.`);
  }
  // ledger ends a line at NUL and may read other control characters as something else, so the journal would not say what was asked.
  if (hasControlCharacter(value)) {
    return failed(
      `The ${field} has a control character, such as NUL, which ledger reads differently. Remove it.`,
    );
  }
  // Half of a surrogate pair passes every other check but is saved as U+FFFD, so the journal would not hold what was asked for.
  if (!value.isWellFormed()) {
    return failed(
      `The ${field} holds a character that is not valid text, such as half of a surrogate pair. Remove it.`,
    );
  }
  return succeeded(undefined);
}

/** A field that names or describes something: given, not blank, and on one line. */
export function checkOneLineField({ field, value }: { field: string; value: string }): Check {
  return value.trim() === "" ? emptyField(field) : checkOneLine({ field, value });
}

// ledger trims only ASCII whitespace, so a no-break space alone is a tag's value.
const notAsciiWhitespace = /[^ \t-\r]/;

function checkTagText({ field, value }: { field: string; value: string }): Check {
  return notAsciiWhitespace.test(value) ? checkOneLine({ field, value }) : emptyField(field);
}

function checkOptionalOneLineField({
  field,
  value,
}: {
  field: string;
  value: string | undefined;
}): Check {
  return value === undefined ? succeeded(undefined) : checkOneLineField({ field, value });
}

function checkOptionalNote({ field, value }: { field: string; value: string | undefined }): Check {
  const line = checkOptionalOneLineField({ field, value });
  if (!line.ok || value === undefined || !dateInNote.test(value)) {
    return line;
  }
  return failed(
    `The ${field} has a [ followed by a digit or =, which ledger reads as a date inside the note. Write the ${field} without it.`,
  );
}

function checkDate(date: string): Check {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || parseCalendarDate(date) === undefined) {
    return failed(
      `The date "${date}" is not a real date. Write it as YYYY-MM-DD, for example 2024-01-31.`,
    );
  }
  return succeeded(undefined);
}

function firstRefusal(checks: readonly Check[]): Check {
  return checks.find((check) => !check.ok) ?? succeeded(undefined);
}

function checkAmount({ amount, label }: { amount: AmountFields; label: string }): Check {
  const commodity = checkOneLineField({ field: `commodity of ${label}`, value: amount.commodity });
  if (!commodity.ok || plainDecimal.test(amount.quantity)) {
    return commodity;
  }
  return failed(
    `The quantity "${amount.quantity}" of ${label} is not a plain decimal. Write digits with an optional minus sign and a full stop before any decimals, for example -50.00.`,
  );
}

function checkCost({
  posting: { amount, cost },
  label,
}: {
  posting: PostingFields;
  label: string;
}): Check {
  if (cost === undefined) {
    return succeeded(undefined);
  }
  if (cost.unit !== undefined && cost.total !== undefined) {
    return failed(
      `The cost of ${label} has both a unit and a total. Give one of them: unit for the price of one, or total for the whole amount.`,
    );
  }
  const price = cost.unit ?? cost.total;
  if (price === undefined) {
    return failed(
      `The cost of ${label} has neither a unit nor a total. Give one of them: unit for the price of one, or total for the whole amount.`,
    );
  }
  if (amount === undefined) {
    return failed(
      `The cost of ${label} has no amount beside it. Give the posting the amount the cost was paid for.`,
    );
  }
  const checked = checkAmount({ amount: price, label: `the cost of ${label}` });
  if (!checked.ok) {
    return checked;
  }
  if (price.quantity.startsWith("-")) {
    return failed(
      `The cost of ${label} is negative. Write it without the minus sign: the amount's own sign says which way it goes.`,
    );
  }
  return price.commodity === amount.commodity
    ? failed(
        `The cost of ${label} is in ${price.commodity}, the commodity of its amount. Give the cost in the commodity it was paid in.`,
      )
    : succeeded(undefined);
}

// ledger ends a key at the first colon before a space, so a key with either in the wrong place is read as a note or as another form of tag.
// Only ASCII whitespace counts: a no-break space is part of a key, in ledger and in the journal's rows alike.
const tagKey = /^[^ \t:](?:[^ \t]*[^ \t:])?$/;

// On a posting, ledger reads either key for that posting alone, which no field of a write can say.
function reservedKeyMessage({
  key,
  label,
  owner,
}: {
  key: string;
  label: string;
  owner: string | undefined;
}): string {
  const field = key.toLowerCase();
  if (owner !== undefined) {
    return `The key "${key}" of ${label} is one ledger reads as a ${field} for that posting alone, which a write does not give. Use another key.`;
  }
  return field === "uuid"
    ? `The key "${key}" of ${label} is one ledger reads as the transaction's uuid. Give it as the uuid of the request, beside the transaction.`
    : `The key "${key}" of ${label} is one ledger reads in place of the payee. Give it as the payee of the transaction.`;
}

function checkTag({
  tag: { key, value },
  position,
  owner,
}: {
  tag: TagFields;
  position: number;
  owner: string | undefined;
}): Check {
  const label = `tag ${position + 1}${owner === undefined ? "" : ` of ${owner}`}`;
  const lines = firstRefusal([
    checkTagText({ field: `key of ${label}`, value: key }),
    checkTagText({ field: `value of ${label}`, value }),
  ]);
  if (!lines.ok) {
    return lines;
  }
  if (!tagKey.test(key)) {
    return failed(
      `The key "${key}" of ${label} has a space in it, or a colon at one end, so ledger would not read it as the key. Write it as one word, for example item.`,
    );
  }
  return isReservedTagKey(key)
    ? failed(reservedKeyMessage({ key, label, owner }))
    : succeeded(undefined);
}

function checkTags({
  tags = [],
  owner,
}: {
  tags: readonly TagFields[] | undefined;
  owner?: string;
}): Check {
  return firstRefusal(tags.map((tag, position) => checkTag({ tag, position, owner })));
}

function checkPosting({ posting, position }: { posting: PostingFields; position: number }): Check {
  const label = `posting ${position + 1}`;
  return firstRefusal([
    checkOneLineField({ field: `account of ${label}`, value: posting.account }),
    checkOptionalNote({ field: `note of ${label}`, value: posting.note }),
    ...(posting.amount === undefined ? [] : [checkAmount({ amount: posting.amount, label })]),
    checkCost({ posting, label }),
    checkTags({ tags: posting.tags, owner: label }),
  ]);
}

/** The first field that cannot be written, in the order the fields are given. */
export function checkTransactionFields(fields: TransactionFields): Check {
  const refused = firstRefusal([
    checkDate(fields.date),
    checkOneLineField({ field: "payee", value: fields.payee }),
    checkOptionalOneLineField({ field: "code", value: fields.code }),
    checkOptionalNote({ field: "note", value: fields.note }),
    checkTags({ tags: fields.tags }),
    ...fields.postings.map((posting, position) => checkPosting({ posting, position })),
  ]);
  if (!refused.ok) {
    return refused;
  }
  if (fields.postings.length < 2) {
    return failed(
      "A transaction needs at least two postings. Add the account it balances against.",
    );
  }
  if (fields.postings.filter(({ amount }) => amount === undefined).length > 1) {
    return failed(
      "More than one posting has no amount. Give an amount to all but one posting, which takes the balancing amount.",
    );
  }
  return succeeded(undefined);
}

// Read back as ledger would, so a name holding a comment or extra spaces is refused rather than declared as something else.
function declarationReadsBack({
  keyword,
  name,
}: {
  keyword: "account" | "commodity";
  name: string;
}): boolean {
  const { tables, diagnostics } = parse(`${keyword} ${name}`);
  const { entries } = tables;
  const [entry] = entries;
  return (
    !/;|\s{2}|\t/.test(name) &&
    diagnostics.length === 0 &&
    entries.length === 1 &&
    entry?.kind === "directive" &&
    entry.keyword === keyword &&
    entry.argument === name &&
    entry.comments.length === 0 &&
    entry.body.length === 0
  );
}

/** The name of an `account` or `commodity` declaration: a one-line field that reads back as the name given. */
export function checkDeclarationName({
  keyword,
  name,
}: {
  keyword: "account" | "commodity";
  name: string;
}): Check {
  const line = checkOneLineField({ field: keyword, value: name });
  if (!line.ok || declarationReadsBack({ keyword, name })) {
    return line;
  }
  return failed(
    `The ${keyword} name "${name}" would not read back as given once written as ledger text. Remove any ; comment, tab, two spaces in a row, or leading or trailing space from it.`,
  );
}

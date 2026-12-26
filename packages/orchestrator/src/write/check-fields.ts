import { parse, parseCalendarDate } from "@ledgerlib/core";
import { failed, succeeded, type Outcome } from "../outcome.js";
import type { TransactionFields } from "../types.js";

type Check = Outcome<undefined, string>;

const plainDecimal = /^-?\d+(\.\d+)?$/;
const lineBreak = /[\r\n]/;
const tab = 0x09;

// Tab is left to the read-back, which refuses it where ledger reads it as a separator; line breaks have their own message.
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if ((code < 0x20 && code !== tab) || code === 0x7f) {
      return true;
    }
  }
  return false;
}
// ledger reads [2024-03-01] in a note as a posting date and [=2024-05-01] as an effective date.
const dateInNote = /\[[\d=]/;

/** A field that names or describes something: given, not blank, and on one line. */
export function checkOneLineField({ field, value }: { field: string; value: string }): Check {
  if (value.trim() === "") {
    return failed(`The ${field} is empty. Give the ${field} as text.`);
  }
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

function checkPosting({
  posting,
  position,
}: {
  posting: TransactionFields["postings"][number];
  position: number;
}): Check {
  const label = `posting ${position + 1}`;
  const checks = [
    checkOneLineField({ field: `account of ${label}`, value: posting.account }),
    checkOptionalNote({ field: `note of ${label}`, value: posting.note }),
  ];
  if (posting.amount !== undefined) {
    checks.push(
      checkOneLineField({ field: `commodity of ${label}`, value: posting.amount.commodity }),
      plainDecimal.test(posting.amount.quantity)
        ? succeeded(undefined)
        : failed(
            `The quantity "${posting.amount.quantity}" of ${label} is not a plain decimal. Write digits with an optional minus sign and a full stop before any decimals, for example -50.00.`,
          ),
    );
  }
  return checks.find((check) => !check.ok) ?? succeeded(undefined);
}

/** The first field that cannot be written, in the order the fields are given. */
export function checkTransactionFields(fields: TransactionFields): Check {
  const checks = [
    checkDate(fields.date),
    checkOneLineField({ field: "payee", value: fields.payee }),
    checkOptionalOneLineField({ field: "code", value: fields.code }),
    checkOptionalNote({ field: "note", value: fields.note }),
    ...fields.postings.map((posting, position) => checkPosting({ posting, position })),
  ];
  const refused = checks.find((check) => !check.ok);
  if (refused !== undefined) {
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

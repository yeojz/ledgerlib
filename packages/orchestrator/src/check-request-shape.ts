import { failed, succeeded, type Attempt } from "./outcome.js";
import { invalidRequestIssue } from "./request-words.js";
import type { Command, ResponseJournal } from "./types.js";

/*
 * A request is plain data, so a caller that skips the types, such as a program sending JSON, can
 * send any shape. Each field the orchestrator reads is checked for its type before anything reads it, so a
 * malformed request answers request/invalid rather than throwing.
 */

type FieldType =
  | "string"
  | "number"
  | "boolean"
  | "strings"
  | "transaction"
  | "unbudgeted"
  | "decimalMark";

const fieldTypes: Readonly<Record<string, FieldType>> = {
  begin: "string",
  end: "string",
  period: "string",
  interval: "string",
  sort: "string",
  exchange: "string",
  now: "string",
  depth: "number",
  offset: "number",
  limit: "number",
  market: "boolean",
  basis: "boolean",
  flat: "boolean",
  unbudgeted: "unbudgeted",
  raw: "boolean",
  patterns: "strings",
  payees: "strings",
  uuid: "string",
  expectedVersion: "string",
  part: "string",
  account: "string",
  commodity: "string",
  transaction: "transaction",
  decimalMark: "decimalMark",
};

const typeMessages: Readonly<Record<FieldType, (field: string) => string>> = {
  string: (field) => `The ${field} must be text.`,
  number: (field) => `The ${field} must be a number.`,
  boolean: (field) => `The ${field} option must be true or false.`,
  strings: (field) => `The ${field} must be a list of text.`,
  unbudgeted: () => "The unbudgeted must be hide, add or only.",
  decimalMark: () =>
    'The decimalMark must be "." or ",", the mark journals that declare none are read with.',
  transaction: () =>
    "The transaction must have a date, a payee and a list of postings, each with an account, and with its amount, when given, as a quantity and a commodity, all as text. A cost, when given, is an object whose unit or total is an amount, and tags, when given, are a list, each with a key and a value as text.",
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// every() passes over a hole in a list, which the code that reads the list then trips on; findIndex() visits it.
function isListOf(value: unknown, isItem: (item: unknown) => boolean): value is readonly unknown[] {
  return Array.isArray(value) && value.findIndex((item) => !isItem(item)) === -1;
}

function isOptional(
  record: Readonly<Record<string, unknown>>,
  field: string,
  type: string,
): boolean {
  return record[field] === undefined || typeof record[field] === type;
}

function isJournalInput(value: unknown): boolean {
  if (!isRecord(value) || typeof value["name"] !== "string") {
    return false;
  }
  const hasAddress = typeof value["address"] === "string";
  const hasSource = typeof value["source"] === "string";
  return hasAddress !== hasSource;
}

function isAmount(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) &&
      typeof value["quantity"] === "string" &&
      typeof value["commodity"] === "string")
  );
}

function isCost(value: unknown): boolean {
  return (
    value === undefined || (isRecord(value) && isAmount(value["unit"]) && isAmount(value["total"]))
  );
}

function isTags(value: unknown): boolean {
  return (
    value === undefined ||
    isListOf(
      value,
      (tag) => isRecord(tag) && typeof tag["key"] === "string" && typeof tag["value"] === "string",
    )
  );
}

function isPosting(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value["account"] === "string" &&
    isAmount(value["amount"]) &&
    isCost(value["cost"]) &&
    isOptional(value, "note", "string") &&
    isTags(value["tags"])
  );
}

function isTransaction(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["date"] === "string" &&
    typeof value["payee"] === "string" &&
    isOptional(value, "status", "string") &&
    isOptional(value, "code", "string") &&
    isOptional(value, "note", "string") &&
    isTags(value["tags"]) &&
    isListOf(value["postings"], isPosting)
  );
}

function hasType(value: unknown, type: FieldType): boolean {
  switch (type) {
    case "strings":
      return isListOf(value, (each) => typeof each === "string");
    case "transaction":
      return isTransaction(value);
    case "unbudgeted":
      return typeof value === "string";
    case "decimalMark":
      return value === "." || value === ",";
    default:
      return typeof value === type;
  }
}

/** Checks that a request is an object whose journals are a list of named journals, each by address or as source, and whose other fields, when given, have their types. `required` names the fields the command cannot do without. */
export function checkRequestShape({
  command,
  request,
  required = [],
}: {
  command: Command;
  request: unknown;
  required?: readonly string[];
}): Attempt<undefined> {
  if (!isRecord(request)) {
    return failed([
      invalidRequestIssue(command, "The request must be an object with its journals."),
    ]);
  }
  const { journals } = request;
  if (!isListOf(journals, isJournalInput)) {
    return failed([
      invalidRequestIssue(
        command,
        'Give journals as a list, each with a name and either an address or a source, such as [{ "name": "personal", "address": "personal.journal" }].',
      ),
    ]);
  }
  for (const field of required) {
    if (request[field] === undefined) {
      return failed([invalidRequestIssue(command, `The request has no ${field}. Give it.`)]);
    }
  }
  for (const [field, value] of Object.entries(request)) {
    const type = fieldTypes[field];
    if (value !== undefined && type !== undefined && !hasType(value, type)) {
      return failed([invalidRequestIssue(command, typeMessages[type](field))]);
    }
  }
  return succeeded(undefined);
}

/**
 * The journals a request names, in set order, each with its address when it gives one and no version, for an answer given before any journal was read.
 * Empty when the request cannot be read as a journal set at all.
 */
export function journalsOfRequest(request: unknown): readonly ResponseJournal[] {
  if (!isRecord(request)) {
    return [];
  }
  const { journals } = request;
  if (!isListOf(journals, isJournalInput)) {
    return [];
  }
  return journals.filter(isRecord).map((journal): ResponseJournal => {
    const name = String(journal["name"]);
    const address = journal["address"];
    return typeof address === "string" ? { name, address } : { name };
  });
}

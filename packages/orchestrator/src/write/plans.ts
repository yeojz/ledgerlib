import { parse } from "@ledgerlib/core";
import type { CommodityStyle, RunResult, Span } from "@ledgerlib/core";
import type { FormatStyle, TransactionRow } from "@ledgerlib/plugins";
import {
  assignUuids,
  commodityStylesKey,
  formatStyleKey,
  transactionUuidsKey,
} from "@ledgerlib/plugins";
import { defaultFormatStyle, lineEndingOf, transactionRowOf } from "@ledgerlib/plugins/internal";
import { failed, succeeded, type Outcome } from "../outcome.js";
import type { KnownRequestIssueCode } from "../issues.js";
import type { ReadingRead } from "../include/read-parts.js";
import type { ParsedJournal } from "../run-result-cache.js";
import type { TransactionFields } from "../types.js";
import type { Landing } from "./check-landed.js";
import { renderCheckedTransaction, type ReadBackRefusal } from "./render-transaction.js";
import { isSameTransaction } from "./same-transaction.js";
import {
  appendEntry,
  declarationPlace,
  findDeclaration,
  type DeclarationPlace,
  firstUseOf,
  replaceTransactionText,
  startWithItsComments,
} from "./splice-journal.js";

/** Where an append goes: a reading of the focus journal's parts, its part's text, and the line ending a new entry takes there. */
export type AppendTarget = {
  readonly reading: number;
  readonly text: string;
  readonly lineEnding: string;
};

/** What a plan reads about the journals as they are now. */
export type PlanInput = {
  readonly focus: ParsedJournal;
  /** The focus journal's readings, in the order its tables number them. */
  readonly readings: readonly ReadingRead[];
  /** Where an append goes: the part the request names, or the end of the top part. */
  readonly appendTo: AppendTarget;
  /** The part the request names, when it names one. */
  readonly named: AppendTarget | undefined;
  /** The other journals of the set, by name, for a uuid one of them may hold. */
  readonly others: readonly string[];
  readonly result: RunResult;
  readonly loaded: (plugin: string) => boolean;
  readonly newUuid: () => string;
};

/**
 * A change: the journal's new text, the part of it the write added or replaced, what the changed journal must hold as entries of their own, and the uuid of the transaction the write answers as a row.
 * Or nothing to change, because the journal already holds what the write asks for.
 */
export type Planned =
  | {
      readonly kind: "change";
      /** The reading of the focus journal whose part the write changes; every reading of that part takes `text`. */
      readonly reading: number;
      readonly text: string;
      /** The one stretch of the part's text the write replaces, when the write is one insertion or one replacement, for the write to check. */
      readonly edit?: Edit;
      readonly output: string;
      readonly landing: Landing;
      readonly answerUuid?: string;
    }
  | {
      readonly kind: "unchanged";
      readonly row?: TransactionRow;
      /** The reading holding what the write asked for, when the plan knows it. */
      readonly reading?: number;
    };

/** One replacement in a part's text, an insertion when `start` equals `end`. */
export type Edit = { readonly start: number; readonly end: number; readonly inserted: string };

/** Why a plan refuses, as the issue the write answers with, about `subject` when given. */
export type PlanRefusal = {
  readonly code: KnownRequestIssueCode;
  readonly message: string;
  readonly subject?: string;
  /** Set when the written text would not read back as the fields, which an error the journal already holds can cause. */
  readonly readBack?: true;
};

export type WritePlan = (input: PlanInput) => Outcome<Planned, PlanRefusal>;

function invalid(message: string): Outcome<never, PlanRefusal> {
  return failed({ code: "request/invalid", message });
}

// Only amounts that would not read back may be the journal's fault, through its styles and mark.
function unreadable({ message, amounts }: ReadBackRefusal): Outcome<never, PlanRefusal> {
  return amounts ? failed({ code: "request/invalid", message, readBack: true }) : invalid(message);
}

// Without the commodities plugin, or before the journal writes the commodity, there is no style to follow.
function stylesOf({ result, loaded }: PlanInput): ReadonlyMap<string, CommodityStyle> {
  return loaded("commodities") ? result.use(commodityStylesKey) : new Map();
}

// A config without the format plugin writes as a journal with no style does.
function layoutOf({ result, loaded }: PlanInput): FormatStyle {
  return loaded("format") ? result.use(formatStyleKey) : defaultFormatStyle;
}

/** A uuid the set already holds: the focus journal's transaction when it is the one the fields describe, or why the uuid cannot be used. */
function heldUuid({
  input,
  uuid,
  fields,
}: {
  input: PlanInput;
  uuid: string;
  fields: TransactionFields;
}): Outcome<Planned, PlanRefusal> | undefined {
  const uuids = input.result.use(transactionUuidsKey);
  const found = uuids.lookup(uuid);
  if (found.kind === "several") {
    return failed({
      code: "journal/shared-uuid",
      message: `Several transactions in ${input.focus.name} hold uuid ${uuid}. Give each its own uuid first, then try again.`,
    });
  }
  if (found.kind === "one") {
    const row = transactionRowOf({
      transaction: found.transaction,
      uuid,
      identity: uuids.identityCommentOf(found.transaction),
    });
    return isSameTransaction({ fields, row })
      ? succeeded({
          kind: "unchanged",
          row,
          reading: input.focus.tables.locate(found.transaction.start).reading,
        })
      : failed({
          code: "request/uuid-taken",
          message: `${input.focus.name} already holds a different transaction with uuid ${uuid}. Send this transaction with a uuid of its own, or replace that one with replace_transaction.`,
        });
  }
  const other = input.others.find(
    (name) => input.result.useIn(name, transactionUuidsKey).lookup(uuid).kind !== "none",
  );
  return other === undefined
    ? undefined
    : failed({
        code: "request/uuid-taken",
        message: `The journal ${other} of this set already holds uuid ${uuid}. Give this transaction a uuid of its own.`,
      });
}

/** Appends the transaction under the caller's uuid or a new one; a uuid the focus journal already holds for the same fields answers that nothing changed. */
export function appendTransactionPlan({
  fields,
  uuid: given,
}: {
  fields: TransactionFields;
  uuid: string | undefined;
}): WritePlan {
  return (input) => {
    if (given !== undefined) {
      const held = heldUuid({ input, uuid: given, fields });
      if (held !== undefined) {
        return held;
      }
    }
    const { reading, text, lineEnding } = input.appendTo;
    const uuid = given ?? input.newUuid();
    const rendered = renderCheckedTransaction({
      fields,
      identity: { uuid, body: `UUID: ${uuid}` },
      styles: stylesOf(input),
      layout: layoutOf(input),
      lineEnding,
      decimalMark: input.focus.tables.numberFormat.decimalMark,
    });
    if (!rendered.ok) {
      return unreadable(rendered.failure);
    }
    const appended = appendEntry({ text, entry: rendered.value, lineEnding });
    return succeeded({
      kind: "change",
      reading,
      text: appended,
      edit: { start: text.length, end: text.length, inserted: appended.slice(text.length) },
      output: rendered.value,
      landing: { kind: "transactions", uuids: [uuid] },
      answerUuid: uuid,
    });
  };
}

/**
 * The transaction's own lines in the part that holds them: the reading, its part's text, and the span there. A row may
 * run one past its part span, on the line ending the splice added after a part that lacks one, so its end is clamped to
 * the span's end, and no byte of another part is taken.
 */
function partSpanOf({
  input,
  transaction,
}: {
  input: PlanInput;
  transaction: { readonly start: number; readonly end: number };
}): { readonly reading: number; readonly text: string; readonly span: Span } {
  const { tables } = input.focus;
  const located = tables.locate(transaction.start);
  const partSpan = located.span === undefined ? undefined : tables.partSpans[located.span];
  const text = input.readings[located.reading]?.text;
  if (partSpan === undefined || text === undefined) {
    throw new Error("A transaction lies outside every part span of its journal");
  }
  const end = Math.min(transaction.end, partSpan.end);
  const span = { start: located.partOffset, end: located.partOffset + (end - transaction.start) };
  if (text.slice(span.start, span.end) !== tables.source.slice(transaction.start, end)) {
    throw new Error("A transaction's text in its part is not its text in the spliced journal");
  }
  return { reading: located.reading, text, span };
}

export function replaceTransactionPlan({
  uuid,
  fields,
}: {
  uuid: string;
  fields: TransactionFields;
}): WritePlan {
  return (input) => {
    const found = input.result.use(transactionUuidsKey).lookup(uuid);
    if (found.kind === "none") {
      return failed({
        code: "request/unknown-uuid",
        message: `No transaction in ${input.focus.name} has uuid ${uuid}. Check the uuid, for example with the transactions command, and try again.`,
      });
    }
    if (found.kind === "several") {
      return failed({
        code: "journal/shared-uuid",
        message: `Several transactions in ${input.focus.name} hold uuid ${uuid}. Give each its own uuid first, then try again.`,
      });
    }
    // The transaction lookup found holds a uuid tag, so it has a comment holding that tag.
    const identityComment = input.result
      .use(transactionUuidsKey)
      .identityCommentOf(found.transaction);
    if (identityComment === undefined) {
      throw new Error(`The transaction holding uuid ${uuid} has no comment holding it`);
    }
    const row = transactionRowOf({
      transaction: found.transaction,
      uuid,
      identity: identityComment,
    });
    const rendered = renderCheckedTransaction({
      fields,
      identity: { uuid, body: identityComment.body },
      styles: stylesOf(input),
      layout: layoutOf(input),
      lineEnding: lineEndingOf(found.transaction.text),
      decimalMark: input.focus.tables.numberFormat.decimalMark,
    });
    if (!rendered.ok) {
      return unreadable(rendered.failure);
    }
    const { reading, text: partText, span } = partSpanOf({ input, transaction: found.transaction });
    const text = replaceTransactionText({ text: partText, span, rendered: rendered.value });
    // Only a part left byte for byte as it is writes nothing: a replace that would change only how
    // the transaction is laid out, such as 15 to 15.00 or a wider gap before an amount, is a change.
    // Equal text needs no comparison of fields as well: the rendered text was just read back as the
    // fields, date, payee, notes and amounts as numbers alike, and that text is the transaction's own.
    if (text === partText) {
      return succeeded({ kind: "unchanged", row, reading });
    }
    const after = text.length - (partText.length - span.end);
    return succeeded({
      kind: "change",
      reading,
      text,
      edit: { start: span.start, end: span.end, inserted: text.slice(span.start, after) },
      output: rendered.value,
      landing: { kind: "transactions", uuids: [uuid] },
      answerUuid: uuid,
    });
  };
}

/** The address a reading answers to in messages: the request's for the top part, the store's for any other. */
function addressOfReading(input: PlanInput, reading: number): string {
  return input.readings[reading]?.address ?? input.focus.name;
}

/** The line ending a new line takes in a reading's part: the named part's when it is that one, as a part a write creates takes its holder's. */
function lineEndingIn(input: PlanInput, reading: number): string {
  return input.named?.reading === reading
    ? input.named.lineEnding
    : lineEndingOf(input.readings[reading]?.text ?? "");
}

/** One insertion at an offset of a reading's part, as a change. */
function insertion({
  input,
  reading,
  at,
  inserted,
}: {
  input: PlanInput;
  reading: number;
  at: number;
  inserted: string;
}): { readonly reading: number; readonly text: string; readonly edit: Edit } {
  const text = input.readings[reading]?.text ?? "";
  return {
    reading,
    text: `${text.slice(0, at)}${inserted}${text.slice(at)}`,
    edit: { start: at, end: at, inserted },
  };
}

/**
 * Where a declaration goes, in whichever part that is: the rule of `declarationPlace` over the
 * spliced journal, or over the named part's own entries, refused when the journal uses the name
 * before that part, since no place in it could serve. An entry first in its part is written at
 * that part's start, not after the include line in the part that holds it.
 */
function placeDeclaration({
  input,
  keyword,
  name,
}: {
  input: PlanInput;
  keyword: "account" | "commodity";
  name: string;
}): Outcome<{ readonly reading: number; readonly text: string; readonly edit: Edit }, PlanRefusal> {
  const { tables } = input.focus;
  const line = `${keyword} ${name}`;
  const readingOf = (offset: number): number => tables.locate(offset).reading;
  const sameStretch = (a: number, b: number): boolean => readingOf(a) === readingOf(b);
  const within = input.named?.reading;
  let { entries } = tables;
  if (within !== undefined) {
    const use = firstUseOf({ entries, keyword, name });
    const part = tables.readings[within];
    if (use !== undefined && part !== undefined && use.start < part.start) {
      const at = tables.locate(use.start);
      const named = addressOfReading(input, within);
      return failed({
        code: "request/part-after-use",
        subject: named,
        message: `No place in ${named} can declare ${line}: the journal uses it first at ${at.address ?? input.focus.name} line ${String(at.line)}, which ledger reads before that part, and ledger --pedantic refuses a declaration read after a use. Name a part read before that line, or send the declaration with no part.`,
      });
    }
    entries = entries.filter((entry) => readingOf(entry.start) === within);
    // A use inside a part the named part reads in turn is read within the named part, so the
    // declaration goes among the part's own entries before it, or above the include line leading to it.
    if (
      use !== undefined &&
      part !== undefined &&
      use.start < part.end &&
      readingOf(use.start) !== within
    ) {
      const before = entries.filter((entry) => entry.start < use.start);
      const inner = declarationPlace({ entries: before, keyword, name, sameStretch });
      if (inner.kind === "end" && before.length > 0) {
        // Above the include line leading to the use, with the comment lines written directly above it.
        return placed({
          kind: "above",
          start: startWithItsComments({
            entries: before,
            position: before.length - 1,
            sameStretch,
          }),
        });
      }
      return placed(inner);
    }
  }
  return placed(declarationPlace({ entries, keyword, name, sameStretch }));

  function placed(
    place: DeclarationPlace,
  ): Outcome<
    { readonly reading: number; readonly text: string; readonly edit: Edit },
    PlanRefusal
  > {
    if (place.kind === "above") {
      const at = tables.locate(place.start);
      const ending = lineEndingIn(input, at.reading);
      return succeeded(
        insertion({
          input,
          reading: at.reading,
          at: at.partOffset,
          inserted: `${line}${ending}${ending}`,
        }),
      );
    }
    if (place.kind === "after") {
      const { declaration } = place;
      const at = tables.locate(declaration.start);
      const span = at.span === undefined ? undefined : tables.partSpans[at.span];
      const end =
        at.partOffset +
        (Math.min(declaration.end, span?.end ?? declaration.end) - declaration.start);
      const partText = input.readings[at.reading]?.text ?? "";
      const ending = lineEndingIn(input, at.reading);
      const lineBreak = end === 0 || partText[end - 1] === "\n" ? "" : ending;
      return succeeded(
        insertion({
          input,
          reading: at.reading,
          at: end,
          inserted: `${lineBreak}${line}${ending}`,
        }),
      );
    }
    const reading = within ?? 0;
    const text = input.readings[reading]?.text ?? "";
    const appended = appendEntry({ text, entry: line, lineEnding: lineEndingIn(input, reading) });
    return succeeded({
      reading,
      text: appended,
      edit: { start: text.length, end: text.length, inserted: appended.slice(text.length) },
    });
  }
}

/**
 * The name is already known to read back as given, so the plan only places the line.
 * A name already declared just as this would write it, the keyword and the name alone, is already there; one declared with more, such as a comment or a sub-directive, is refused, because the request did not say whether that more should stay.
 */
export function declarePlan({
  keyword,
  name,
}: {
  keyword: "account" | "commodity";
  name: string;
}): WritePlan {
  return (input) => {
    const { focus } = input;
    const declared = findDeclaration({ tables: focus.tables, keyword, name });
    if (declared === "same") {
      const held = focus.tables.directives(keyword).find(({ argument }) => argument === name);
      return succeeded({
        kind: "unchanged",
        ...(held === undefined ? {} : { reading: focus.tables.locate(held.start).reading }),
      });
    }
    if (declared === "different") {
      return failed({
        code: "journal/declared-differently",
        message: `The ${keyword} ${name} is already declared in ${focus.name} with more than its name, such as a comment or a sub-directive. Leave it as it is, or change it by hand.`,
      });
    }
    const placed = placeDeclaration({ input, keyword, name });
    if (!placed.ok) {
      return placed;
    }
    return succeeded({
      kind: "change",
      ...placed.value,
      output: `${keyword} ${name}`,
      landing: { kind: "declaration", keyword, name },
    });
  };
}

/** A uuid good enough to count the transactions a part lacks uuids for, never written. */
const countingUuid = "00000000-0000-4000-8000-000000000000";

/** How many transactions of a part's own text have no uuid, read alone, as the core reads a part without state from the parts around it. */
function missingUuidsIn(text: string): number {
  let missing = 0;
  assignUuids(parse(text).tables, () => {
    missing += 1;
    return countingUuid;
  });
  return missing;
}

/**
 * Gives every transaction of one part that has no uuid one: the named part, or else the one part
 * that has such transactions, refused as `request/part-required` when several have, since a write
 * changes one address. A part read twice is counted once, at its first reading.
 */
export function assignUuidsPlan(): WritePlan {
  return (input) => {
    const { readings, newUuid } = input;
    const firstReadings = readings
      .map((reading, index) => ({ reading, index }))
      .filter(
        ({ reading, index }) =>
          index === 0 || readings.findIndex(({ address }) => address === reading.address) === index,
      );
    let reading = input.named?.reading;
    if (reading === undefined) {
      const lacking = firstReadings.filter(({ reading: each }) => missingUuidsIn(each.text) > 0);
      if (lacking.length > 1) {
        const names = lacking.map(({ index }) => addressOfReading(input, index));
        return failed({
          code: "request/part-required",
          message: `Transactions without a uuid are in more than one part of ${names[0] ?? input.focus.name}: ${listed(names)}. A write changes one part, so send assign_uuids once for each, naming it with part.`,
        });
      }
      reading = lacking[0]?.index ?? 0;
    }
    const text = readings[reading]?.text ?? "";
    const assigned: string[] = [];
    const written = assignUuids(parse(text).tables, () => {
      const uuid = newUuid();
      assigned.push(uuid);
      return uuid;
    });
    if (assigned.length === 0) {
      return succeeded({ kind: "unchanged", reading });
    }
    const lines = assigned.map((uuid) => `; UUID: ${uuid}`);
    return succeeded({
      kind: "change",
      reading,
      text: written,
      output: lines.join(lineEndingOf(text)),
      landing: { kind: "transactions", uuids: assigned },
    });
  };
}

function listed(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

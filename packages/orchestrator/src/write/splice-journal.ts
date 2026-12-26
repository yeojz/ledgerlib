import { lineEndingOf } from "@ledgerlib/plugins/internal";
import { isLedgerlibLine } from "@ledgerlib/core";
import type {
  AmountView,
  DirectiveView,
  EntryView,
  JournalTables,
  PeriodicPostingView,
  PostingView,
  Span,
} from "@ledgerlib/core";

const endsWithBlankLine = /(?:^|\n)[ \t]*\r?\n$/;
const trailingLineEnding = /\r?\n$/;

function endsLine(text: string): boolean {
  return text === "" || text.endsWith("\n");
}

/** Adds `entry` at the end after exactly one blank line, ending the last line first when it has no line ending; `lineEnding` is the text's own unless given. */
export function appendEntry({
  text,
  entry,
  lineEnding = lineEndingOf(text),
}: {
  text: string;
  entry: string;
  lineEnding?: string;
}): string {
  if (text === "") {
    return `${entry}${lineEnding}`;
  }
  const ended = endsLine(text) ? text : `${text}${lineEnding}`;
  const separated = endsWithBlankLine.test(ended) ? ended : `${ended}${lineEnding}`;
  return `${separated}${entry}${lineEnding}`;
}

function lastDeclarationBefore({
  entries,
  keyword,
  before,
}: {
  entries: readonly EntryView[];
  keyword: string;
  before: number;
}): DirectiveView | undefined {
  for (let position = before - 1; position >= 0; position -= 1) {
    const entry = entries[position];
    if (entry?.kind === "directive" && entry.keyword === keyword) {
      return entry;
    }
  }
  return undefined;
}

/** The first entry with postings: a transaction, or a periodic transaction. */
function firstTransaction(entries: readonly EntryView[]): number | undefined {
  const position = entries.findIndex(
    (entry) => entry.kind === "transaction" || entry.kind === "periodic-transaction",
  );
  return position === -1 ? undefined : position;
}

/**
 * Where an entry starts with the comment lines directly above it, with no blank line between, which
 * belong to it; taken only within one stretch of text. A ledgerlib line is the journal's
 * frontmatter, not a note on the entry below it, so the comments taken stop below it.
 */
export function startWithItsComments({
  entries,
  position,
  sameStretch,
}: {
  entries: readonly EntryView[];
  position: number;
  sameStretch: (a: number, b: number) => boolean;
}): number {
  const own = entries[position]?.start ?? 0;
  let start = own;
  for (let above = position - 1; above >= 0; above -= 1) {
    const entry = entries[above];
    if (
      entry?.kind !== "comment" ||
      entry.end !== start ||
      !sameStretch(entry.start, own) ||
      isLedgerlibLine(entry.text)
    ) {
      break;
    }
    start = entry.start;
  }
  return start;
}

function amountsOf(posting: PostingView | PeriodicPostingView): readonly AmountView[] {
  return [posting.amount, posting.cost?.amount, posting.lot?.price?.amount].filter(
    (amount): amount is AmountView => amount !== undefined,
  );
}

function usesName({
  entry,
  keyword,
  name,
}: {
  entry: EntryView;
  keyword: "account" | "commodity";
  name: string;
}): boolean {
  if (entry.kind === "directive") {
    if (keyword !== "commodity") {
      return false;
    }
    const { price } = entry;
    return (
      price !== undefined && (price.commodity === name || price.price.value.commodity === name)
    );
  }
  // ledger's --pedantic checks a periodic transaction's postings as a transaction's.
  if (entry.kind !== "transaction" && entry.kind !== "periodic-transaction") {
    return false;
  }
  return entry.postings.some((posting) =>
    keyword === "account"
      ? posting.account === name
      : amountsOf(posting).some((amount) => amount.value.commodity === name),
  );
}

/** The position among the entries of the first that names it; ledger's --pedantic needs the declaration above it. */
function firstUse({
  entries,
  keyword,
  name,
}: {
  entries: readonly EntryView[];
  keyword: "account" | "commodity";
  name: string;
}): number | undefined {
  const position = entries.findIndex((entry) => usesName({ entry, keyword, name }));
  return position === -1 ? undefined : position;
}

/**
 * Whether the journal declares the name: "same" when a top-level declaration of it is the keyword and the name alone, as a write would put it, with no comment and no sub-directive; "different" when every declaration of it says more; "none" when there is none.
 * A directive inside a comment block or an invalid entry has no row, so it declares nothing.
 */
export function findDeclaration({
  tables,
  keyword,
  name,
}: {
  tables: JournalTables;
  keyword: "account" | "commodity";
  name: string;
}): "same" | "different" | "none" {
  const declarations = tables.directives(keyword).filter(({ argument }) => argument === name);
  if (declarations.length === 0) {
    return "none";
  }
  const line = `${keyword} ${name}`;
  const isBare = (declaration: (typeof declarations)[number]): boolean =>
    declaration.body.length === 0 &&
    declaration.comments.length === 0 &&
    declaration.text.replace(/\r?\n$/, "") === line;
  return declarations.some(isBare) ? "same" : "different";
}

/**
 * Where a declaration goes among `entries`, in file order: after the last declaration of its kind
 * above the name's first use, or else above the first transaction or that use, with the comment
 * lines written directly above it, or else at the end, because ledger's --pedantic refuses a
 * declaration after the first use. The name is not yet declared. `use` is the first use among
 * `entries`, when there is one.
 */
export type DeclarationPlace =
  | { readonly kind: "after"; readonly declaration: DirectiveView }
  | { readonly kind: "above"; readonly start: number }
  | { readonly kind: "end" };

export function declarationPlace({
  entries,
  keyword,
  name,
  sameStretch = () => true,
}: {
  entries: readonly EntryView[];
  keyword: "account" | "commodity";
  name: string;
  /** Whether two offsets lie in one stretch of text, so comment lines above an entry are taken with it only from its own part. */
  sameStretch?: (a: number, b: number) => boolean;
}): DeclarationPlace {
  const use = firstUse({ entries, keyword, name });
  const last = lastDeclarationBefore({ entries, keyword, before: use ?? entries.length });
  if (last !== undefined) {
    return { kind: "after", declaration: last };
  }
  // Entries are in file order, so the earlier position is the earlier start.
  const transaction = firstTransaction(entries);
  const first =
    transaction === undefined || use === undefined
      ? (transaction ?? use)
      : Math.min(transaction, use);
  if (first === undefined) {
    return { kind: "end" };
  }
  return { kind: "above", start: startWithItsComments({ entries, position: first, sameStretch }) };
}

/** The first entry among `entries` that uses the name, as an account in a posting or a commodity in an amount or a price line. */
export function firstUseOf({
  entries,
  keyword,
  name,
}: {
  entries: readonly EntryView[];
  keyword: "account" | "commodity";
  name: string;
}): EntryView | undefined {
  const position = firstUse({ entries, keyword, name });
  return position === undefined ? undefined : entries[position];
}

/** Places a declaration in a journal read from one text, as `declarationPlace` says. */
export function insertDeclaration({
  tables,
  keyword,
  name,
}: {
  tables: JournalTables;
  keyword: "account" | "commodity";
  name: string;
}): string {
  const line = `${keyword} ${name}`;
  const text = tables.source;
  const lineEnding = lineEndingOf(text);
  const place = declarationPlace({ entries: tables.entries, keyword, name });
  switch (place.kind) {
    case "after": {
      const { end } = place.declaration;
      const lineBreak = endsLine(place.declaration.text) ? "" : lineEnding;
      return `${text.slice(0, end)}${lineBreak}${line}${lineEnding}${text.slice(end)}`;
    }
    case "above":
      return `${text.slice(0, place.start)}${line}${lineEnding}${lineEnding}${text.slice(place.start)}`;
    case "end":
      return appendEntry({ text, entry: line });
  }
}

/** Replaces the transaction's own lines, leaving the blank lines after it and everything else as they were. */
export function replaceTransactionText({
  text,
  span,
  rendered,
}: {
  text: string;
  span: Span;
  rendered: string;
}): string {
  const lineEnding = trailingLineEnding.exec(text.slice(span.start, span.end))?.[0] ?? "";
  return `${text.slice(0, span.start)}${rendered}${lineEnding}${text.slice(span.end)}`;
}

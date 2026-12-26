import { isRuleSetting } from "../config/rule-setting.js";
import type { Span } from "../diagnostics/span.js";
import type { RuleSetting } from "../plugin/types.js";
import { columnsOf, opensWithWord, type JournalTables } from "../tables/journal-tables.js";
import { BRANCH_KIND } from "../tables/row-kinds.js";
import { decimalCommaKeyword, isFullStopLine } from "../tables/row-lexer.js";
import type { FrontmatterCode } from "./frontmatter-rules.js";
import type {
  ClaimedLine,
  Frontmatter,
  FrontmatterPlaces,
  FrontmatterSpanIssue,
  FrontmatterRead,
  FrontmatterReading,
} from "./frontmatter.js";

/** The word that opens a ledgerlib line. */
export const ledgerlibPrefix = "#ledgerlib";

/**
 * Whether the text of a line is a ledgerlib line: one that opens with the prefix, after a byte
 * order mark on a first line, followed by a blank, a line ending or nothing.
 */
export function isLedgerlibLine(text: string): boolean {
  return opensWithWord(text, 0, ledgerlibPrefix);
}

const journalReads =
  "A journal reads only #ledgerlib plugin uses <name>, #ledgerlib option <plugin> <name> <value> and #ledgerlib rule <code> <severity>; other ledgerlib lines belong in the config file.";

const blank = /[ \t]/;

type Word = { readonly text: string; readonly start: number; readonly end: number };

/** The line `[start, end)` of `source` that holds `offset`, its line ending left out. */
function lineAt(source: string, offset: number): Span {
  const start = source.lastIndexOf("\n", offset - 1) + 1;
  const newline = source.indexOf("\n", offset);
  let end = newline === -1 ? source.length : newline;
  if (end > start && source.charAt(end - 1) === "\r") {
    end -= 1;
  }
  return { start, end };
}

/** The words of `text` split on runs of spaces and tabs, each with its offsets in `text`. */
function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  for (const match of text.matchAll(/[^ \t]+/g)) {
    words.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return words;
}

/**
 * Whether two parsed JSON values are equal, key order aside. It walks with a stack of its own, not
 * by recursion, so a value nested as deep as `JSON.parse` reads cannot overflow the call stack.
 */
function isSameJson(first: unknown, second: unknown): boolean {
  const pending: [unknown, unknown][] = [[first, second]];
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [a, b] = pair;
    if (a === b) {
      continue;
    }
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
      return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) {
      return false;
    }
    const aKeys = Object.keys(a);
    if (aKeys.length !== Object.keys(b).length) {
      return false;
    }
    for (const key of aKeys) {
      if (!Object.hasOwn(b, key)) {
        return false;
      }
      pending.push([(a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]]);
    }
  }
  return true;
}

class Reader {
  readonly issues: FrontmatterSpanIssue[] = [];
  /** What the messages call the text, "journal" unless the caller names it otherwise. */
  readonly noun: string;
  readonly claim: (line: ClaimedLine) => boolean;
  readonly reading: FrontmatterReading;
  /** Whether this reader only tries a mended near miss, offering every line to the caller as a trial. */
  readonly trial: boolean;
  readonly #plugins = new Map<string, Map<string, unknown>>();
  readonly #rules = new Map<string, RuleSetting>();
  readonly #pluginPlaces = new Map<string, Span>();
  readonly #optionPlaces = new Map<string, Map<string, Span>>();
  readonly #rulePlaces = new Map<string, Span>();
  readonly #rejectedPlaces = new Map<string, Span>();
  readonly #usesPlaces = new Map<string, Span>();

  constructor(reading: FrontmatterReading = {}, trial = false) {
    this.reading = reading;
    this.trial = trial;
    this.noun = reading.noun ?? "journal";
    this.claim = reading.claim ?? (() => false);
  }

  report(code: FrontmatterCode, message: string, span: Span): void {
    this.issues.push({ code, message, span: { start: span.start, end: span.end } });
  }

  /** Reports an issue on a line that names `plugin`, and keeps the first such line for the plugin. */
  reject(plugin: string, code: FrontmatterCode, message: string, span: Span): void {
    this.report(code, message, span);
    if (!this.#rejectedPlaces.has(plugin)) {
      this.#rejectedPlaces.set(plugin, { start: span.start, end: span.end });
    }
  }

  #use(plugin: string, span: Span): Map<string, unknown> {
    let options = this.#plugins.get(plugin);
    if (options === undefined) {
      options = new Map();
      this.#plugins.set(plugin, options);
      this.#pluginPlaces.set(plugin, { start: span.start, end: span.end });
    }
    return options;
  }

  /** The first number format declaration among the frontmatter lines, by its kind. */
  #numberFormat: "line" | "tag" | undefined;

  /**
   * Records a number format declaration at `span`: a second one of the same kind is a repeated
   * line. One of the other kind, and one after the frontmatter, the parser refuses, so no config
   * can loosen what makes ledger read other numbers.
   */
  declareNumberFormat(kind: "line" | "tag", span: Span): void {
    if (this.#numberFormat === undefined) {
      this.#numberFormat = kind;
      return;
    }
    if (this.#numberFormat === kind) {
      this.report(
        "core/frontmatter-repeated",
        kind === "line"
          ? `This ${this.noun} already has a --decimal-comma line. Remove this line.`
          : `This ${this.noun} already states the full stop. Remove this line.`,
        span,
      );
    }
  }

  usePlugin(plugin: string, span: Span): void {
    if (this.#usesPlaces.has(plugin)) {
      this.report(
        "core/frontmatter-repeated",
        `This ${this.noun} already says it uses the plugin ${JSON.stringify(plugin)}. Remove this line.`,
        span,
      );
      return;
    }
    this.#usesPlaces.set(plugin, { start: span.start, end: span.end });
    this.#use(plugin, span);
  }

  setOption(plugin: string, name: string, value: unknown, span: Span): void {
    const options = this.#use(plugin, span);
    if (options.has(name)) {
      const same = isSameJson(options.get(name), value);
      this.report(
        same ? "core/frontmatter-repeated" : "core/frontmatter-conflict",
        same
          ? `This ${this.noun} already sets the option ${JSON.stringify(name)} of the plugin ${JSON.stringify(plugin)} to the same value. Remove this line.`
          : `This ${this.noun} already sets the option ${JSON.stringify(name)} of the plugin ${JSON.stringify(plugin)} to another value, which stays. Keep one of the two lines.`,
        span,
      );
      return;
    }
    options.set(name, value);
    let places = this.#optionPlaces.get(plugin);
    if (places === undefined) {
      places = new Map();
      this.#optionPlaces.set(plugin, places);
    }
    places.set(name, { start: span.start, end: span.end });
  }

  setRule(code: string, setting: RuleSetting, span: Span): void {
    const earlier = this.#rules.get(code);
    if (earlier !== undefined) {
      const same = earlier === setting;
      this.report(
        same ? "core/frontmatter-repeated" : "core/frontmatter-conflict",
        same
          ? `This ${this.noun} already sets the rule ${JSON.stringify(code)} to "${setting}". Remove this line.`
          : `This ${this.noun} already sets the rule ${JSON.stringify(code)} to "${earlier}", which stays. Keep one of the two lines.`,
        span,
      );
      return;
    }
    this.#rules.set(code, setting);
    this.#rulePlaces.set(code, { start: span.start, end: span.end });
  }

  result(): FrontmatterRead {
    // fromEntries defines own properties, so "__proto__" stays an ordinary name.
    const plugins = Object.fromEntries(
      [...this.#plugins].map(([name, options]) => [
        name,
        Object.freeze(Object.fromEntries(options)),
      ]),
    );
    const frontmatter: Frontmatter = Object.freeze({
      plugins: Object.freeze(plugins),
      rules: Object.freeze(Object.fromEntries(this.#rules)),
    });
    const places: FrontmatterPlaces = {
      plugins: this.#pluginPlaces,
      options: this.#optionPlaces,
      rules: this.#rulePlaces,
      rejected: this.#rejectedPlaces,
      uses: this.#usesPlaces,
    };
    return { frontmatter, places, issues: this.issues };
  }
}

/** Offers a line to the caller; true when the caller took it, and the reader says nothing of it. */
function offer(reader: Reader, text: string, words: readonly Word[], span: Span): boolean {
  return reader.claim({
    keyword: words[0]?.text ?? "",
    words: words.map((word) => ({ text: word.text, start: word.start, end: word.end })),
    text,
    span: { start: span.start, end: span.end },
    trial: reader.trial,
  });
}

function readPluginLine(reader: Reader, text: string, words: readonly Word[], span: Span): void {
  const [, verb, name, ...rest] = words;
  if (verb?.text !== "uses" && offer(reader, text, words, span)) {
    return;
  }
  if (verb === undefined) {
    reader.report(
      "core/frontmatter-invalid-line",
      "This line names no plugin. Write it as #ledgerlib plugin uses <name>, such as #ledgerlib plugin uses accounts.",
      span,
    );
    return;
  }
  if (verb.text !== "uses") {
    if (name === undefined) {
      reader.reject(
        verb.text,
        "core/frontmatter-invalid-line",
        `A plugin line says what the journal does with the plugin. Write it as #ledgerlib plugin uses ${verb.text}.`,
        span,
      );
      return;
    }
    reader.report(
      "core/frontmatter-unknown-keyword",
      `This line is not one a journal reads. ${journalReads}`,
      span,
    );
    return;
  }
  if (name === undefined || rest.length > 0) {
    const message =
      "A plugin line names one plugin. Write it as #ledgerlib plugin uses <name>, such as #ledgerlib plugin uses accounts.";
    if (name === undefined) {
      reader.report("core/frontmatter-invalid-line", message, span);
    } else {
      reader.reject(name.text, "core/frontmatter-invalid-line", message, span);
    }
    return;
  }
  reader.usePlugin(name.text, span);
}

function readOptionLine(reader: Reader, text: string, words: readonly Word[], span: Span): void {
  const [, plugin, name, first] = words;
  if (plugin === undefined || name === undefined || first === undefined) {
    const message =
      "An option line names a plugin, an option and its value. Write it as #ledgerlib option <plugin> <name> <value>, such as #ledgerlib option format indent 4.";
    if (plugin === undefined) {
      reader.report("core/frontmatter-invalid-line", message, span);
    } else {
      reader.reject(plugin.text, "core/frontmatter-invalid-line", message, span);
    }
    return;
  }
  const valueText = text.slice(first.start).replace(/[ \t]+$/, "");
  let value: unknown;
  try {
    value = JSON.parse(valueText);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    const remedy = blank.test(valueText)
      ? "Write it as one JSON value, with no note after it."
      : `Write it as ${JSON.stringify(valueText)} if it is text.`;
    reader.reject(
      plugin.text,
      "core/frontmatter-invalid-value",
      `The value of the option ${JSON.stringify(name.text)} of the plugin ${JSON.stringify(plugin.text)} is not JSON. ${remedy}`,
      span,
    );
    return;
  }
  reader.setOption(plugin.text, name.text, value, span);
}

/**
 * Reads a journal's `#ledgerlib config` line. A journal reads one, `decimal-mark full-stop`, which
 * states the full stop its numbers use; the lexer has already read the journal by it.
 */
function readJournalConfigLine(reader: Reader, words: readonly Word[], span: Span): void {
  const [, name, value, ...rest] = words;
  if (name?.text !== "decimal-mark") {
    reader.report(
      "core/frontmatter-unknown-keyword",
      `A journal has no ledgerlib line "config". ${journalReads}`,
      span,
    );
    return;
  }
  if (value?.text === "full-stop" && rest.length === 0) {
    reader.declareNumberFormat("tag", span);
    return;
  }
  reader.report(
    "core/frontmatter-invalid-value",
    value?.text === "comma" && rest.length === 0
      ? "A journal declares a decimal comma with ledger's own --decimal-comma line, so that ledger reads its numbers the same way. Write --decimal-comma on a line of its own in place of this line."
      : "A journal's decimal-mark line states the full stop: write it as #ledgerlib config decimal-mark full-stop, or write --decimal-comma on a line of its own for a decimal comma.",
    span,
  );
}

function readRuleLine(reader: Reader, words: readonly Word[], span: Span): void {
  const [, code, severity, ...rest] = words;
  if (code === undefined || severity === undefined || rest.length > 0) {
    reader.report(
      "core/frontmatter-invalid-line",
      "A rule line names a rule and its severity. Write it as #ledgerlib rule <code> <severity>, such as #ledgerlib rule accounts/undeclared-account error.",
      span,
    );
    return;
  }
  if (!isRuleSetting(severity.text)) {
    const unquoted = severity.text.replace(/^"(.*)"$/, "$1");
    const remedy = isRuleSetting(unquoted) ? ` Write it as ${unquoted}, without quotes.` : "";
    reader.report(
      "core/frontmatter-invalid-value",
      `The severity of the rule ${JSON.stringify(code.text)} must be "off", "warning" or "error".${remedy}`,
      span,
    );
    return;
  }
  reader.setRule(code.text, severity.text, span);
}

function readLine(reader: Reader, text: string, span: Span): void {
  if (text.includes("\r")) {
    // A line ending CR CR LF keeps a return at its end once the line ending is removed.
    const atEnd = /^[^\r]*\r+[ \t]*$/u.test(text);
    const message = atEnd
      ? "This ledgerlib line ends with a carriage return before its line ending, which ledger reads as part of the line. Remove it."
      : "This ledgerlib line holds a carriage return before its end, which ledger reads as part of the line. Remove it, or start a new line there.";
    reader.report("core/frontmatter-invalid-line", message, span);
    return;
  }
  const words = wordsOf(text.slice(ledgerlibPrefix.length));
  const shifted = words.map((word) => ({
    text: word.text,
    start: word.start + ledgerlibPrefix.length,
    end: word.end + ledgerlibPrefix.length,
  }));
  const [keyword] = shifted;
  if (
    keyword === undefined ||
    (keyword.text !== "plugin" &&
      keyword.text !== "option" &&
      keyword.text !== "rule" &&
      keyword.text !== "config")
  ) {
    if (offer(reader, text, shifted, span)) {
      return;
    }
  }
  if (keyword === undefined) {
    reader.report(
      "core/frontmatter-unknown-keyword",
      `This line has no keyword. ${journalReads}`,
      span,
    );
    return;
  }
  switch (keyword.text) {
    case "plugin":
      readPluginLine(reader, text, shifted, span);
      return;
    case "option":
      readOptionLine(reader, text, shifted, span);
      return;
    case "rule":
      readRuleLine(reader, shifted, span);
      return;
    case "config":
      if (!offer(reader, text, shifted, span)) {
        readJournalConfigLine(reader, shifted, span);
      }
      return;
    default:
      reader.report(
        "core/frontmatter-unknown-keyword",
        `A journal has no ledgerlib line ${JSON.stringify(keyword.text)}. ${journalReads}`,
        span,
      );
  }
}

/**
 * A near miss: a comment line whose first word is `ledgerlib` in another spelling, or the prefix
 * followed by a no-break space, which looks the same on screen, then a keyword a journal reads.
 */
const nearMiss = /^[;#%|*][ \t]*ledgerlib[:=]?(?=[ \t\u00A0])/i;

/** The form of each line a journal reads, for a near miss that the mended prefix alone does not make valid. */
const lineForms: Readonly<Record<string, string>> = {
  plugin: `${ledgerlibPrefix} plugin uses <name>`,
  option: `${ledgerlibPrefix} option <plugin> <name> <JSON value>`,
  rule: `${ledgerlibPrefix} rule <code> <severity>`,
};

/**
 * The line to write for a near miss: the caller's form for a line the core reads itself when the
 * caller has one, else the person's own line with the prefix mended when that reads, tried with
 * the caller's claim as a trial, else the caller's form of the line or the keyword's form a
 * journal reads. A line neither reads is not a near miss.
 */
function nearMissOf(text: string, reading: FrontmatterReading): string | undefined {
  const match = nearMiss.exec(text);
  if (match === null) {
    return undefined;
  }
  const rest = text.slice(match[0].length).replace(/^[ \t\u00A0]+/, "");
  const [keyword, verb] = wordsOf(rest);
  if (keyword === undefined) {
    return undefined;
  }
  // A line the core reads itself is never offered to the caller, so the caller's form, when it
  // has one, says what such a line means to it, such as a journal's line that a config refuses.
  const coreReads =
    keyword.text === "option" ||
    keyword.text === "rule" ||
    (keyword.text === "plugin" && verb?.text === "uses");
  const callerForm = reading.formOf?.(keyword.text, verb?.text);
  if (coreReads && callerForm !== undefined) {
    return callerForm;
  }
  const mended = `${ledgerlibPrefix} ${rest}`;
  const trial = new Reader(reading, true);
  readLine(trial, mended, { start: 0, end: mended.length });
  if (trial.issues.length === 0) {
    return mended;
  }
  return (
    callerForm ?? (Object.hasOwn(lineForms, keyword.text) ? lineForms[keyword.text] : undefined)
  );
}

/**
 * The text of the line at `span`, a byte order mark before the first line left out of the text;
 * the span keeps the mark, so an issue on that line is reported at its first column.
 */
function textAt(source: string, span: Span): { readonly text: string; readonly span: Span } {
  const start = span.start === 0 && source.startsWith("﻿") ? 1 : span.start;
  return { text: source.slice(start, span.end), span };
}

/** An entry as the frontmatter reads it: whether it is a comment, a comment block or another entry, and its span. */
type EntryRow = {
  readonly kind: "comment" | "comment-block" | "other";
  readonly start: number;
  readonly end: number;
};

const entryKinds: ReadonlyMap<number, EntryRow["kind"]> = new Map([
  [BRANCH_KIND.comment, "comment"],
  [BRANCH_KIND["comment-block"], "comment-block"],
  [BRANCH_KIND.transaction, "other"],
  [BRANCH_KIND["periodic-transaction"], "other"],
  [BRANCH_KIND.directive, "other"],
  [BRANCH_KIND.invalid, "other"],
]);

/**
 * The journal's entries in file order, read from the journal row's children in the tree, as
 * `tables.entries` lists them, without making or keeping a view of each.
 */
function* entryRows(tables: JournalTables): Generator<EntryRow> {
  const { tree } = columnsOf(tables);
  const end = tree.next[0] ?? 0;
  for (let row = 1; row < end; row = tree.next[row] ?? end) {
    const kind = entryKinds.get(tree.kind[row] ?? 0);
    if (kind !== undefined) {
      yield { kind, start: tree.start[row] ?? 0, end: tree.end[row] ?? 0 };
    }
  }
}

/** Every indented line opening with the prefix, outside comment blocks, which ledger would read as a posting or refuse. */
function indentedLines(tables: JournalTables): Span[] {
  const { source } = tables;
  if (!source.includes(ledgerlibPrefix)) {
    return [];
  }
  const blocks = [...entryRows(tables)]
    .filter((entry) => entry.kind === "comment-block")
    .map(({ start, end }) => ({ start, end }));
  const found: Span[] = [];
  for (
    let at = source.indexOf(ledgerlibPrefix);
    at !== -1;
    at = source.indexOf(ledgerlibPrefix, at + ledgerlibPrefix.length)
  ) {
    const line = lineAt(source, at);
    const indent = source.slice(line.start, at);
    const next = source.charAt(at + ledgerlibPrefix.length);
    if (
      indent.length > 0 &&
      /^[ \t]+$/.test(indent) &&
      (next === "" || next === " " || next === "\t" || next === "\r" || next === "\n") &&
      !blocks.some((block) => block.start <= line.start && line.start < block.end)
    ) {
      found.push({ start: at, end: line.end });
    }
  }
  return found;
}

/**
 * Reads the journal's frontmatter: the ledgerlib lines of its top part that come before its first
 * entry other than a comment or comment block. A ledgerlib line in another part is not
 * the journal's frontmatter, so it is neither read nor reported here. Each issue is
 * reported on its own line, and a line with an issue sets nothing. A line whose keyword, or
 * whose `plugin` verb, a journal does not read is first offered to the reading's `claim`, so a
 * caller such as the orchestrator's config reader reads its own lines and the core keeps no list of them.
 */
export function readFrontmatter(
  tables: JournalTables,
  reading: FrontmatterReading = {},
): FrontmatterRead {
  const { source } = tables;
  const reader = new Reader(reading);
  let late = false;
  for (const entry of entryRows(tables)) {
    // Once a line is late only comments are read, and a part's entries all follow an include line
    // of the top part, so only a comment, or an entry before the first late one, is located.
    if ((entry.kind === "comment" || !late) && tables.locate(entry.start).reading !== 0) {
      continue;
    }
    if (entry.kind !== "comment") {
      // The --decimal-comma line belongs to a journal's frontmatter; the parser refuses one after it.
      const declares: boolean = !late && opensWithWord(source, entry.start, decimalCommaKeyword);
      if (declares) {
        reader.declareNumberFormat("line", lineAt(source, entry.start));
      }
      late ||= entry.kind !== "comment-block" && !declares;
      continue;
    }
    const { text, span } = textAt(source, lineAt(source, entry.start));
    if (opensWithWord(source, entry.start, ledgerlibPrefix)) {
      // The parser refuses a full-stop line after the frontmatter, and no config can loosen that.
      if (late && isFullStopLine(text)) {
        continue;
      }
      if (late) {
        reader.report(
          "core/frontmatter-late-line",
          `This ledgerlib line comes after the ${reader.noun}'s first entry, so it sets nothing. Move it above the first transaction or directive, with the ${reader.noun}'s other ledgerlib lines.`,
          span,
        );
      } else {
        readLine(reader, text, span);
      }
      continue;
    }
    const written = nearMissOf(text, reader.reading);
    if (written !== undefined) {
      reader.report(
        "core/frontmatter-near-miss",
        `This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as ${written}.`,
        span,
      );
    }
  }
  for (const span of indentedLines(tables)) {
    reader.report(
      "core/frontmatter-indented-line",
      `This ledgerlib line is indented, so ledger reads it as part of the entry above it, under a transaction as a posting. Move it to the top of the ${reader.noun} and start it at the first column.`,
      span,
    );
  }
  return reader.result();
}

import type { Span } from "../diagnostics/span.js";
import { defineService } from "../plugin/keys.js";
import type { RuleSetting } from "../plugin/types.js";
import type { FrontmatterCode } from "./frontmatter-rules.js";

/** A journal's validated own config, read from its ledgerlib lines. Plugin options are passed through uninterpreted. */
export type Frontmatter = {
  readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly rules: Readonly<Record<string, RuleSetting>>;
};

export type FrontmatterSpanIssue = {
  readonly code: FrontmatterCode;
  readonly message: string;
  readonly span: Span;
};

/** Where each setting of the frontmatter was written: one ledgerlib line's span per plugin, option and rule. */
export type FrontmatterPlaces = {
  /** The first line that names each plugin the journal uses, a `plugin uses` line or an `option` line. */
  readonly plugins: ReadonlyMap<string, Span>;
  /** Per plugin, the line that sets each of its options. */
  readonly options: ReadonlyMap<string, ReadonlyMap<string, Span>>;
  /** The line that sets each rule's severity. */
  readonly rules: ReadonlyMap<string, Span>;
  /**
   * The first rejected line that names each plugin, such as an option line whose value is not
   * JSON. It sets nothing and the journal does not use the plugin through it, but a plugin's
   * options hook reports on it when the plugin has no accepted line.
   */
  readonly rejected: ReadonlyMap<string, Span>;
  /** The first `plugin uses` line for each plugin, apart from the option lines that also use it. */
  readonly uses: ReadonlyMap<string, Span>;
};

/** One word of a ledgerlib line, its offsets in the line's text. */
export type LineWord = { readonly text: string; readonly start: number; readonly end: number };

/** A ledgerlib line offered to the caller: its words after the prefix, the line's text and its span in the source. */
export type ClaimedLine = {
  /** The first word after the prefix, or "" when there is none. */
  readonly keyword: string;
  readonly words: readonly LineWord[];
  /** The line without its line ending, and without a byte order mark before a first line. */
  readonly text: string;
  readonly span: Span;
  /**
   * True when the reader only tries the line, mended from a near miss, to learn whether it would
   * read without an issue: the caller then records nothing, and returns true only for a line it
   * reads and finds no issue in.
   */
  readonly trial: boolean;
};

/**
 * How a caller reads ledgerlib lines: `noun` names the text in messages, "journal" by default,
 * `claim` is offered each line whose keyword or `plugin` verb a journal does not read, returning
 * true when it took the line, so the reader reports nothing for it, and `formOf` gives the form of
 * the caller's lines for near misses.
 */
export type FrontmatterReading = {
  readonly noun?: string;
  readonly claim?: (line: ClaimedLine) => boolean;
  /** The form of a line the caller reads, by its keyword and `plugin` verb, shown for a near miss the mended prefix alone does not make valid. */
  readonly formOf?: (keyword: string, verb: string | undefined) => string | undefined;
};

export type FrontmatterRead = {
  readonly frontmatter: Frontmatter;
  readonly places: FrontmatterPlaces;
  readonly issues: readonly FrontmatterSpanIssue[];
};

/** Provided by the host for every journal of a run, before the first load hook. */
export const frontmatterKey = defineService<Frontmatter>("core/frontmatter");

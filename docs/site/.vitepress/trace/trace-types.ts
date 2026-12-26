/*
 * The data the landing page's trace is drawn from. The loader builds it at build time by running
 * the library on an invented journal; the page only reads it, so nothing here is typed by hand.
 */

/** A row reference that points at no row, as the core's columns hold it. */
export const NO_ROW = -1;

/** Plain text, or code where the source wrote it in backticks. */
export type TextPiece = { readonly text: string; readonly code: boolean };

export type TreeRow = {
  readonly kind: string;
  readonly branch: boolean;
  readonly start: number;
  readonly end: number;
  readonly next: number;
  readonly depth: number;
};

/** A token row of the journal as it is shown, one line at a time. */
export type SourceToken = { readonly row: number; readonly text: string; readonly quiet: boolean };

export type TransactionRow = {
  readonly row: number;
  readonly date: number;
  readonly dateText: string;
  readonly status: number;
  readonly statusText: string;
  readonly payee: string;
  readonly postings: readonly number[];
};

export type PostingRow = {
  readonly row: number;
  readonly transaction: number;
  readonly account: number;
  readonly amount: number;
  readonly lotPrice: number;
  readonly cost: number;
};

export type AmountRow = {
  readonly row: number;
  readonly quantity: string;
  readonly scale: number;
  readonly commodity: number;
  readonly text: string;
};

export type DirectiveRow = {
  readonly row: number;
  readonly keyword: number;
  readonly price: number;
};

/** The tables the core reads a journal into, decoded where a number stands for a word. */
export type CoreTables = {
  readonly tree: readonly TreeRow[];
  readonly names: readonly string[];
  readonly transactions: readonly TransactionRow[];
  readonly postings: readonly PostingRow[];
  readonly amounts: readonly AmountRow[];
  readonly directives: readonly DirectiveRow[];
};

/** A value one plugin wrote in a column of its own, at one row of a core table. */
export type ColumnValue = {
  readonly plugin: string;
  readonly column: string;
  readonly table: string;
  readonly row: number;
  /** The value as text, when it is amounts or a string. */
  readonly text: string | null;
};

export type KindCount = { readonly kind: string; readonly count: number };

/** What one plugin is, and what it did with the journal, as the run recorded it. */
export type PluginFacts = {
  readonly name: string;
  readonly kind: string;
  readonly does: readonly TextPiece[];
  /** One hand-written sentence on what it did with this journal, from the sentences page. */
  readonly here: readonly TextPiece[];
  readonly requires: readonly string[];
  readonly rules: number;
  /** Each directive keyword it claims, with the directive rows of the journal that have it. */
  readonly claims: readonly { readonly keyword: string; readonly directives: readonly number[] }[];
  readonly columns: readonly ColumnValue[];
  /** The plugin services it provided to the plugins after it, by name. */
  readonly services: readonly string[];
  /** Each report it provides, with the rows the orchestrator answered for this journal. */
  readonly reports: readonly {
    readonly name: string;
    readonly rows: number;
    readonly kinds: readonly KindCount[];
  }[];
};

export type ReportAmount = { readonly commodity: string; readonly quantity: string };

/** A row of a balance or register report, with the fields the page shows. */
export type ReportRow = {
  readonly kind: string;
  readonly account?: string;
  readonly depth?: number;
  readonly date?: string;
  readonly payee?: string;
  readonly amounts: readonly ReportAmount[];
  readonly total?: readonly ReportAmount[];
  /** The row as the orchestrator answers it, for the JSON view. */
  readonly json: string;
};

export type ReportAnswer = { readonly output: string; readonly rows: readonly ReportRow[] };

export type ReportId = "balance" | "register" | "market";

export type TraceData = {
  readonly file: string;
  readonly source: string;
  readonly lines: readonly (readonly SourceToken[])[];
  readonly tables: CoreTables;
  /** Plugins in the order they run. */
  readonly plugins: readonly PluginFacts[];
  readonly reports: Readonly<Record<ReportId, ReportAnswer>>;
  /** The posting the page opens on, and the plugin its panel opens on. */
  readonly opening: { readonly posting: number; readonly plugin: string };
};

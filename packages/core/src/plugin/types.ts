import type { DecimalMark } from "../amount/commodity-style.js";
import type { SpanIssue, Severity } from "../diagnostics/diagnostic.js";
import type { Span } from "../diagnostics/span.js";
import type { JournalTables } from "../tables/journal-tables.js";
import type { DirectiveView, PostingView, TransactionView } from "../tables/views.js";

export type Phase = "parse" | "load" | "annotate" | "validate" | "report";

export type RuleSetting = Severity | "off";

/** The lowest severity a config may give a rule whose loosening would let ledgerlib read a journal otherwise than ledger. */
export type RuleFloor = Exclude<RuleSetting, "off">;

export type RuleDefinition = {
  readonly description: string;
  readonly severity: RuleSetting;
  /**
   * The lowest severity a config may set, for a rule that keeps ledger's reading of a journal:
   * `"error"` when ledgerlib would read the postings otherwise than ledger, `"warning"` when the
   * postings read the same and only a report it cannot compute as ledger does would differ. Absent,
   * the rule may be set to `"off"`.
   */
  readonly floor?: RuleFloor;
};

// A function type makes the phantom invariant, so a key cannot be widened to another value type.
declare const valueType: unique symbol;

/**
 * Typed handle for a plugin service one plugin provides and others consume. A plugin service value never
 * holds a bare row number: a row says nothing about which journal it belongs to, so a value
 * that names an entry holds its view, which carries its tables. A map keyed by an entry keys
 * by row, never by view object, because every read of a view makes a new one.
 */
export type ServiceKey<T> = {
  readonly kind: "service";
  readonly name: string;
  readonly [valueType]?: (value: T) => T;
};

/**
 * The annotated tables: the tables a plugin may add columns to, each with the view of
 * its rows. Every other column type derives from this registry, so a new annotated table is one
 * line here and one in the run-time list beside `defineColumn`, which the compiler checks
 * against it.
 */
export type AnnotatedTables = {
  readonly transaction: TransactionView;
  readonly posting: PostingView;
  readonly directive: DirectiveView;
};

/** The name of an annotated table. A view's own `table` may also be `"tree"` or `"amount"`, which take no plugin columns. */
export type AnnotatedTable = keyof AnnotatedTables;

// A function type makes the phantom invariant, so a key of one table cannot be widened to a key of every table.
declare const tableType: unique symbol;

/**
 * Typed handle for a plugin column: one value per row of `table`, for derived meaning a plugin
 * attaches to an entry. The key object is the column's identity, so only code that imports it
 * reaches the column; `name` is its label for messages, `<plugin>/<column>`, and a run refuses
 * two different keys with one label. The key is invariant in its value type and in its table,
 * so using it on a view of another table fails to compile; from JavaScript, or past a cast, it
 * throws.
 */
export type ColumnKey<T, Table extends AnnotatedTable> = {
  readonly kind: "column";
  readonly name: string;
  readonly table: Table;
  readonly [valueType]?: (value: T) => T;
  readonly [tableType]?: (table: Table) => Table;
};

/**
 * What an annotation is attached to: a view of a row of `Table`, by default of any annotated
 * table. The value is stored at the view's row, so every view of one row reaches the same value.
 */
export type AnnotationTarget<Table extends AnnotatedTable = AnnotatedTable> =
  AnnotatedTables[Table];

/**
 * Reports a plugin-local rule as `<plugin>/<rule>` with its configured severity.
 * `location` may be a view or a standalone span; the host snapshots only its offsets.
 */
export type RuleReporter = {
  readonly diagnose: (rule: string, location: Span, message: string) => void;
};

/** Reads the value of the key's column at the target's row; `undefined` when none was written. */
export type AnnotationReader = {
  readonly annotation: <T, Table extends AnnotatedTable>(
    target: AnnotationTarget<Table>,
    key: ColumnKey<T, Table>,
  ) => T | undefined;
};

/** Writes the value of the key's column at the target's row. */
export type AnnotationWriter = {
  readonly annotate: <T, Table extends AnnotatedTable>(
    target: AnnotationTarget<Table>,
    key: ColumnKey<T, Table>,
    value: T,
  ) => void;
};

export type ServiceReader = {
  readonly use: <T>(key: ServiceKey<T>) => T;
  /** Reads a plugin service provided for another journal of the set; throws when the journal is not in the set or the plugin service was not provided for it. */
  readonly useIn: <T>(journalName: string, key: ServiceKey<T>) => T;
};

/**
 * The journals one run visits, as the tables `parse()` read for each, keyed by name and visited
 * in map order. The focus journal is the one reports and the run result read.
 */
export type JournalSet = {
  readonly focus: string;
  readonly journals: ReadonlyMap<string, JournalTables>;
  /** Diagnostics the embedder found before the run, each of a rule it declared in `hostRules`; the host gives them the config's and the frontmatter's severity. */
  readonly raised?: readonly RaisedSpanIssue[];
  /**
   * The decimal mark the journals that declare no number format were parsed with, and whether
   * the config or a command-line flag gave it; absent when neither did.
   */
  readonly defaultDecimalMark?: {
    readonly mark: DecimalMark;
    readonly from: "config" | "flag";
  };
};

/** A diagnostic an embedder found in a journal of the set, at a span of that journal's source, of a rule it declared in `hostRules`. */
export type RaisedSpanIssue = {
  readonly journal: string;
  readonly code: string;
  readonly span: Span;
  readonly message: string;
};

/**
 * Rules an embedder declares and raises itself, by owner then rule id, given to `createHost`
 * beside the config and never inside it, since a config file declares no rules. An
 * owner is a reserved name the core does not use itself, such as `include`. A config and a
 * journal's frontmatter set them as any rule; "off" and "warning" change what is reported, never
 * what the embedder does.
 */
export type HostRules = Readonly<Record<string, Readonly<Record<string, RuleDefinition>>>>;

export type HostOptions = {
  readonly hostRules?: HostRules;
};

/** A rule a plugin or the embedder declared, with its declared default; the config may set it otherwise. */
export type DeclaredRule = {
  readonly code: string;
  readonly owner: string;
  readonly description: string;
  readonly severity: RuleSetting;
};

export type JournalSpanIssue = SpanIssue & { readonly journal: string };

/** `tables` is the journal being visited; `journalNames` names every journal of the set, in set order, this one included. Another journal's tables are its `journalTablesKey` plugin service, read with `useIn`. */
export type JournalScope = {
  readonly journalName: string;
  readonly journalNames: ReadonlySet<string>;
  readonly tables: JournalTables;
};

/** A directive parser reports and annotates; the directive itself is its first argument. */
export type DirectiveContext = RuleReporter & AnnotationWriter;

/** Receives the view of one directive it claims, whose columns it may write. Runs synchronously; the host throws if it returns a promise. The context is sealed once the hook returns, so a later diagnose or annotate throws. */
export type DirectiveParser = (directive: DirectiveView, context: DirectiveContext) => void;

/** The annotate context minus `annotate`: a load hook reads what the directive parsers wrote but cannot add annotations. */
export type LoadContext = RuleReporter &
  AnnotationReader &
  ServiceReader &
  JournalScope & {
    readonly provide: <T>(key: ServiceKey<T>, value: T) => void;
  };

export type AnnotateContext = RuleReporter &
  AnnotationReader &
  AnnotationWriter &
  ServiceReader &
  JournalScope & {
    readonly provide: <T>(key: ServiceKey<T>, value: T) => void;
  };

/** Where `diagnose` reports depends on where the options came from. Options from the journal's frontmatter are reported as `<plugin>/<rule>` on the plugin's first option line, or its `plugin uses` line when it has no option line. When the plugin has no accepted line, they are reported on the first rejected line that names it, such as an option line whose value is not JSON: that line sets nothing and does not make the journal use the plugin, so the options arrive empty, but it still counts as written. Only four rejected shapes count: an option line whose value is not JSON, an option line missing words that names its plugin, a bare `plugin <name>` line, and a `plugin uses <name>` line with words left over; a late line, a line with a carriage return inside, and a near miss do not. A journal with no line naming the plugin has nothing written that could be wrong, so `diagnose` throws there: defaults must be valid. Options from the config are collected as an issue of the config, and the run then rejects with `ConfigOptionsError`; configured severities do not apply. Either way `diagnose` throws once the hook has returned. */
export type OptionsContext = {
  readonly journalName: string;
  /** The names of every journal of the run, in set order, this one included. */
  readonly journalNames: ReadonlySet<string>;
  readonly diagnose: (rule: string, message: string) => void;
};

/** Writes a plugin service of the journal being read; it throws once the options hook has returned. */
export type ServiceWriter = <T>(key: ServiceKey<T>, value: T) => void;

/** What one options read produced: `value` is checked by the host, and `store` receives the writer for the one plugin service that holds it. */
export type OptionsReading = {
  readonly value: unknown;
  readonly store: (write: ServiceWriter) => void;
};

/**
 * Reads a plugin's options for one journal and stores the typed result as a plugin service of that journal.
 * Built with `defineOptions`, which keeps the options type with its plugin service key.
 * `names` lists the option keys the plugin reads, `journalOnly` keeps them out of the config, and `configOnly` keeps them out of each journal's frontmatter. The host passes `apply` only those keys, in a new frozen object whose array and object values are frozen one level deep, and reports every other key itself as `core/unknown-option`.
 * The host checks that `apply` and `value` are not promises, and hands `store` a writer that works only until the hook returns.
 */
export type OptionsDefinition = {
  readonly names: readonly string[];
  /** Only a journal's frontmatter may set these options; the host refuses a config that sets any for the plugin. */
  readonly journalOnly?: boolean;
  /** Only the config may set these options; the host refuses each of a journal's option lines for the plugin with a warning, and reads none. */
  readonly configOnly?: boolean;
  readonly apply: (
    options: Readonly<Record<string, unknown>>,
    context: OptionsContext,
  ) => OptionsReading;
};

export type ValidateContext = RuleReporter & AnnotationReader & ServiceReader & JournalScope;

export type ReportContext = AnnotationReader &
  ServiceReader &
  JournalScope & {
    /** Passed through uninterpreted; each report parses its own arguments. */
    readonly args: readonly string[];
    /**
     * Reads a plugin service of the focus journal, or answers undefined when no loaded plugin provided it, so a report can use what an optional plugin offers without requiring it.
     * Reports alone have it: every plugin's annotate has run by then, so the answer does not depend on load order.
     */
    readonly useIfProvided: <T>(key: ServiceKey<T>) => T | undefined;
    /** The most decimal places a report row's amount may carry, from the config's `decimalsMax`, 5 when it sets none; a row never carries fewer than its text shows. */
    readonly decimalsMax: number;
    /** The page of its rows the caller asks for, passed through as given, or undefined for the whole report. A report that pages reads it; one that does not ignores it. */
    readonly page: ReportPage | undefined;
  };

/**
 * A page of a report's rows, for a report that gives its rows a page at a time: skip `offset` rows, counted from the end when
 * negative, then give at most `limit` rows, every row to the end without a limit. A negative offset that reaches past the start
 * starts at the first row, an offset at or past the end gives no rows, a limit past the end stops there, and a limit of 0 gives
 * only the row count. Both are whole numbers and the limit is not negative. Without either, the answer is the whole report.
 * The report reads it and checks it; the core passes it through.
 */
export type ReportPage = {
  readonly offset?: number;
  readonly limit?: number;
};

/** A value JSON can carry, so a report row crosses a thread boundary and serialises unchanged. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** One part of a report as plain data; its `kind` and fields are the reporting plugin's to define. */
export type ReportRow = { readonly kind: string; readonly [key: string]: JsonValue };

/** A report's printed text, and the rows it was rendered from, so a program reads them without parsing the text. */
export type ReportOutput = {
  readonly text: string;
  readonly rows: readonly ReportRow[];
  /** How many rows the whole report has, given when `rows` hold one page of it; the page's text is the part of the whole report's text its rows were rendered into. */
  readonly rowCount?: number;
};

/** Runs synchronously; the host throws if it returns a promise. */
export type Report = (context: ReportContext) => ReportOutput;

export type Plugin = {
  readonly name: string;
  readonly requires: readonly string[];
  readonly directives: Readonly<Record<string, DirectiveParser>>;
  readonly rules: Readonly<Record<string, RuleDefinition>>;
  readonly reports: Readonly<Record<string, Report>>;
  /** Runs synchronously for every journal of the set, after the frontmatter is read and before the parse phase, with the declared keys of the options under the plugin's name in the config's `options`, else in the journal's frontmatter, else an empty object. */
  readonly options?: OptionsDefinition;
  /** The only hook that may be asynchronous; the host awaits it once per plugin and journal, plugin by plugin and, for each plugin, journal by journal in set order, one visit at a time, before annotate runs. The context is sealed once the returned promise settles, so work the hook did not await cannot provide a plugin service or add a diagnostic afterwards; a later diagnose or provide throws. */
  readonly load?: (context: LoadContext) => void | Promise<void>;
  /** Runs synchronously; the host throws if it returns a promise. The context is sealed once the hook returns, so a later diagnose, annotate or provide throws. */
  readonly annotate?: (context: AnnotateContext) => void;
  /** Runs synchronously; the host throws if it returns a promise. The context is sealed once the hook returns, so a later diagnose throws. */
  readonly validate?: (context: ValidateContext) => void;
};

/** What `definePlugin` accepts: everything but `name` may be omitted. */
export type PluginDefinition = Pick<Plugin, "name"> & Partial<Omit<Plugin, "name">>;

/** A config request issue before the orchestrator gives it its kind and subject: what a plugin found wrong in options that came from the config, not from a journal. */
export type ConfigOptionsRequestIssue = {
  readonly journal: string;
  readonly code: string;
  readonly message: string;
};

/** Options for each plugin, keyed by plugin name, in the shape a journal's frontmatter writes under `plugins`. */
export type PluginOptionsByName = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export type Config = {
  readonly plugins: readonly Plugin[];
  readonly rules?: Readonly<Record<string, RuleSetting>>;
  /** Options for every journal of a run, An entry replaces the journal's frontmatter options for the same plugin. */
  readonly options?: PluginOptionsByName;
  /** The most decimal places a report row's amount may carry, a whole number from 0 to 18; 5 when left out. A report reads it as `decimalsMax`. */
  readonly decimalsMax?: number;
};

export type RunResult = AnnotationReader &
  ServiceReader & {
    readonly diagnostics: readonly JournalSpanIssue[];
    /** Runs a report; with `page`, a report that pages gives that page of its rows and its `rowCount`. */
    readonly report: (name: string, args: readonly string[], page?: ReportPage) => ReportOutput;
  };

export type Host = {
  /** Plugins in the order their phases run. */
  readonly plugins: readonly Plugin[];
  /** Every rule the plugins and the embedder declared, plugins' first in the order their phases run; the core's own rules are not listed. */
  readonly rules: readonly DeclaredRule[];
  readonly run: (set: JournalSet) => Promise<RunResult>;
};

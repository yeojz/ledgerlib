import { decimalCommaKeyword } from "../tables/row-lexer.js";
import { copiesLoadedCode, copiesLoadedMessage, refuseOtherCopy, thisCopy } from "../one-copy.js";
import type { SpanIssue } from "../diagnostics/diagnostic.js";
import { frontmatterRules } from "../frontmatter/frontmatter-rules.js";
import {
  frontmatterKey,
  type FrontmatterPlaces,
  type FrontmatterSpanIssue,
} from "../frontmatter/frontmatter.js";
import { readFrontmatter } from "../frontmatter/read-frontmatter.js";
import type { Span } from "../diagnostics/span.js";
import { resolveOptions, type ResolvedOptions } from "../resolve/resolve-options.js";
import { JournalTables, columnsOf, journalTablesKey, partsOf } from "../tables/journal-tables.js";
import { includeLineCodeOf, type IncludeLineCode } from "../parser/include-lines.js";
import { DirectiveView, PostingView, TransactionView, isView } from "../tables/views.js";
import { resolveRules } from "../resolve/resolve-rules.js";
import { kebabCase, reservedNames } from "./plugin-names.js";
import type {
  AnnotatedTable,
  AnnotationReader,
  AnnotationTarget,
  ColumnKey,
  AnnotationWriter,
  AnnotateContext,
  Config,
  ConfigOptionsRequestIssue,
  DeclaredRule,
  Host,
  HostOptions,
  HostRules,
  JournalSpanIssue,
  JournalScope,
  JournalSet,
  LoadContext,
  OptionsContext,
  Plugin,
  RaisedSpanIssue,
  ReportContext,
  RuleFloor,
  RuleSetting,
  RunResult,
  ServiceKey,
  ServiceReader,
  ValidateContext,
} from "./types.js";
import { isRecord } from "../config/is-record.js";
import { compareStrictness } from "./severity.js";

const unclaimedDirectiveCode = "core/unclaimed-directive";
const numberFormatFromDefaultCode = "core/number-format-from-default";
const numberFormatFlagCode = "core/number-format-flag-not-applied";
const unknownOptionCode = "core/unknown-option";
const journalOnlyOptionsCode = "core/journal-only-options";
const includeOtherSpellingCode = "core/include-other-spelling";

/** The shapes of an include line the core refuses, each an error by default, with its message. */
const includeLineRules: Readonly<Record<IncludeLineCode, string>> = {
  "core/include-other-spelling":
    'ledgerlib reads an include line only when it starts with "include". Write "include" in place of this spelling.',
  "core/include-without-path":
    'This include line names no part. Write the path of the part to read after "include".',
  "core/include-indented-line":
    "An include line takes no indented lines. Remove this line's indentation, or move it under an entry.",
};

/** The keywords a journal parsed with `parseParts` reads as its include lines. */
const includeKeywords: ReadonlySet<string> = new Set(["include", "!include", "@include"]);
const coreOwner = "core";

type RuleEntry = {
  readonly code: string;
  readonly owner: string;
  readonly severity: RuleSetting;
  /** The lowest severity a config may set; absent for a rule that may be off. */
  readonly floor?: RuleFloor;
  /** Present for a rule a plugin or the embedder declared; absent for the core's own. */
  readonly description?: string;
};
type RuleIndex = ReadonlyMap<string, RuleEntry>;

export class HostConfigError extends Error {
  readonly issues: readonly string[];
  /** The issues, each also in `issues`, that set a rule below its floor, so a caller can tell them apart. */
  readonly lowered: readonly string[];

  constructor(issues: readonly string[], lowered: readonly string[] = []) {
    super(`Cannot create the host:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "HostConfigError";
    this.issues = issues;
    this.lowered = lowered;
  }
}

export class ConfigOptionsError extends Error {
  readonly issues: readonly ConfigOptionsRequestIssue[];

  constructor(issues: readonly ConfigOptionsRequestIssue[]) {
    super(
      `Cannot run with the config's plugin options:\n${issues
        .map(({ journal, code, message }) => `  - journal "${journal}": ${code}: ${message}`)
        .join("\n")}`,
    );
    this.name = "ConfigOptionsError";
    this.issues = issues;
  }
}

function findDuplicateNames(plugins: readonly Plugin[]): string[] {
  const seen = new Set<string>();
  const issues: string[] = [];
  for (const plugin of plugins) {
    if (seen.has(plugin.name)) {
      issues.push(`plugin "${plugin.name}" is loaded more than once`);
    }
    seen.add(plugin.name);
  }
  return issues;
}

function findReservedNames(plugins: readonly Plugin[]): string[] {
  return plugins
    .filter((plugin) => reservedNames.includes(plugin.name))
    .map((plugin) => `plugin name "${plugin.name}" is reserved for diagnostic prefixes`);
}

// A plugin built without defineOptions could mark both, which leaves no source for its options.
function findConflictingOptionScopes(plugins: readonly Plugin[]): string[] {
  return plugins
    .filter((plugin) => plugin.options?.journalOnly === true && plugin.options.configOnly === true)
    .map((plugin) => `plugin "${plugin.name}" marks its options both journal-only and config-only`);
}

function findInvalidNames(plugins: readonly Plugin[]): string[] {
  const issues: string[] = [];
  for (const plugin of plugins) {
    if (!kebabCase.test(plugin.name)) {
      issues.push(
        `plugin name "${plugin.name}" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "accounts"`,
      );
    }
    for (const rule of Object.keys(plugin.rules)) {
      if (!kebabCase.test(rule)) {
        issues.push(
          `rule id "${rule}" of plugin "${plugin.name}" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "unknown-account"`,
        );
      }
    }
  }
  return issues;
}

function findClaimConflicts(
  plugins: readonly Plugin[],
  label: string,
  claimsOf: (plugin: Plugin) => readonly string[],
): string[] {
  const owners = new Map<string, string>();
  const issues: string[] = [];
  for (const plugin of plugins) {
    for (const claim of claimsOf(plugin)) {
      const owner = owners.get(claim);
      if (owner === undefined) {
        owners.set(claim, plugin.name);
      } else {
        issues.push(`${label} "${claim}" is claimed by both "${owner}" and "${plugin.name}"`);
      }
    }
  }
  return issues;
}

function findMissingRequirements(plugins: readonly Plugin[]): string[] {
  const loaded = new Set(plugins.map((plugin) => plugin.name));
  return plugins.flatMap((plugin) =>
    plugin.requires
      .filter((required) => !loaded.has(required))
      .map((required) => `plugin "${plugin.name}" requires "${required}", which is not loaded`),
  );
}

function findRequirementCycles(plugins: readonly Plugin[]): string[] {
  const requiresOf = new Map<string, readonly string[]>();
  for (const plugin of plugins) {
    if (!requiresOf.has(plugin.name)) {
      requiresOf.set(plugin.name, plugin.requires);
    }
  }
  const finished = new Set<string>();
  const path: string[] = [];
  const issues: string[] = [];

  const visit = (name: string): void => {
    const position = path.indexOf(name);
    if (position !== -1) {
      issues.push(
        `plugins require each other in a cycle: ${[...path.slice(position), name].join(" -> ")}`,
      );
      return;
    }
    if (finished.has(name)) {
      return;
    }
    path.push(name);
    for (const required of requiresOf.get(name) ?? []) {
      if (requiresOf.has(required)) {
        visit(required);
      }
    }
    path.pop();
    finished.add(name);
  };

  for (const name of requiresOf.keys()) {
    visit(name);
  }
  return issues;
}

function buildRuleIndex(plugins: readonly Plugin[], hostRules: HostRules = {}): RuleIndex {
  const index = new Map<string, RuleEntry>([
    // Ledger applies a directive no plugin claims, such as D or alias, to the postings after it.
    [
      unclaimedDirectiveCode,
      { code: unclaimedDirectiveCode, owner: coreOwner, severity: "error", floor: "error" },
    ],
    // A journal read with a decimal comma only by the run's default is read with a full stop by
    // ledger alone; the warning keeps that in view.
    [
      numberFormatFromDefaultCode,
      {
        code: numberFormatFromDefaultCode,
        owner: coreOwner,
        severity: "warning",
        floor: "warning",
      },
    ],
    [
      numberFormatFlagCode,
      { code: numberFormatFlagCode, owner: coreOwner, severity: "warning", floor: "warning" },
    ],
    // Two copies of the core loaded is not about ledger's reading, so a config may turn it off.
    [copiesLoadedCode, { code: copiesLoadedCode, owner: coreOwner, severity: "warning" }],
    [unknownOptionCode, { code: unknownOptionCode, owner: coreOwner, severity: "error" }],
    ...Object.keys(includeLineRules).map((code): [string, RuleEntry] => [
      code,
      {
        code,
        owner: coreOwner,
        severity: "error",
        // Ledger reads a part through !include and @include, which ledgerlib does not.
        ...(code === includeOtherSpellingCode && { floor: "error" }),
      },
    ]),
    ...Object.entries(frontmatterRules).map(([code, severity]): [string, RuleEntry] => [
      code,
      { code, owner: coreOwner, severity },
    ]),
  ]);
  for (const plugin of plugins) {
    for (const [rule, definition] of Object.entries(plugin.rules)) {
      const code = `${plugin.name}/${rule}`;
      index.set(code, {
        code,
        owner: plugin.name,
        severity: definition.severity,
        description: definition.description,
        ...(definition.floor !== undefined && { floor: definition.floor }),
      });
    }
  }
  for (const [owner, rules] of Object.entries(hostRules)) {
    for (const [rule, definition] of Object.entries(rules)) {
      const code = `${owner}/${rule}`;
      index.set(code, {
        code,
        owner,
        severity: definition.severity,
        description: definition.description,
        ...(definition.floor !== undefined && { floor: definition.floor }),
      });
    }
  }
  return index;
}

/** The owners the core reports under itself, which an embedder cannot declare rules under. */
const coreOwners: ReadonlySet<string> = new Set([coreOwner, "syntax"]);

/** An embedder's rules are code, not configuration, so a mistake in them throws rather than being a config issue. */
function assertHostRules(hostRules: HostRules): void {
  for (const [owner, rules] of Object.entries(hostRules)) {
    if (!reservedNames.includes(owner) || coreOwners.has(owner)) {
      throw new Error(
        `An embedder cannot declare rules under "${owner}": the owner must be a reserved name the core does not report under itself, such as "include"`,
      );
    }
    for (const rule of Object.keys(rules)) {
      if (!kebabCase.test(rule)) {
        throw new Error(
          `rule id "${rule}" of "${owner}" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "missing"`,
        );
      }
    }
  }
}

/** The rules the plugins and the embedder declared, plugins' first in run order. */
function declaredRulesOf(
  plugins: readonly Plugin[],
  hostRules: HostRules,
  index: RuleIndex,
): readonly DeclaredRule[] {
  const owners = [...plugins.map(({ name }) => name), ...Object.keys(hostRules)];
  return Object.freeze(
    owners.flatMap((owner) =>
      [...index.values()]
        .filter((entry) => entry.owner === owner)
        .map(({ code, severity, description }) =>
          Object.freeze({ code, owner, description: description ?? "", severity }),
        ),
    ),
  );
}

/** Reports the diagnostics the embedder raised, after the frontmatter phase has read each journal's settings. */
function reportRaised(
  raised: readonly RaisedSpanIssue[],
  hostRules: HostRules,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journals: ReadonlyMap<string, unknown>,
): void {
  for (const { journal, code, span, message } of raised) {
    const entry = index.get(code);
    if (entry === undefined || !Object.hasOwn(hostRules, entry.owner)) {
      throw new Error(`The undeclared rule "${code}" was raised; declare it in hostRules`);
    }
    if (!journals.has(journal)) {
      throw new Error(`A diagnostic was raised in "${journal}", which is not in the journal set`);
    }
    pushDiagnostic(
      state,
      journal,
      { code, message, span: { start: span.start, end: span.end } },
      effectiveSetting(state, journal, code, ruleSetting(config, entry)),
    );
  }
}

function findInvalidRuleKeys(
  index: RuleIndex,
  rules: Readonly<Record<string, RuleSetting>>,
): string[] {
  return Object.keys(rules)
    .filter((key) => !index.has(key))
    .map(
      (key) =>
        `rule setting "${key}" is neither "<plugin>/<rule>" for a loaded plugin's declared rule, a rule the host declares, nor a core rule such as "${unclaimedDirectiveCode}"`,
    );
}

/** A config setting below a rule's floor: ledgerlib would then read the journal otherwise than ledger without saying so. */
function findLoweredRules(
  index: RuleIndex,
  rules: Readonly<Record<string, RuleSetting>>,
): string[] {
  return Object.entries(rules).flatMap(([code, setting]) => {
    const floor = index.get(code)?.floor;
    return floor !== undefined && compareStrictness(setting, floor) === "looser"
      ? [
          `rule setting "${code}" is "${setting}", below the floor "${floor}" its owner declares, because ledgerlib would then read the journal otherwise than ledger without saying so; set it to "${floor}" or remove it`,
        ]
      : [];
  });
}

/** A declared floor that is not a severity, or that is above the rule's own severity, which no config could then keep. */
function findInvalidFloors(index: RuleIndex): string[] {
  return [...index.values()].flatMap(({ code, severity, floor }) => {
    if (floor === undefined) {
      return [];
    }
    if (floor !== "warning" && floor !== "error") {
      return [
        `rule "${code}" declares the floor ${JSON.stringify(floor)}, which is neither "warning" nor "error"`,
      ];
    }
    return compareStrictness(severity, floor) === "looser"
      ? [`rule "${code}" declares the floor "${floor}" above its severity "${severity}"`]
      : [];
  });
}

// Kahn's algorithm, always taking the earliest ready plugin in config order.
function orderByRequirements(plugins: readonly Plugin[]): Plugin[] {
  const remaining = [...plugins];
  const ordered: Plugin[] = [];
  const placed = new Set<string>();
  while (remaining.length > 0) {
    const index = remaining.findIndex((plugin) =>
      plugin.requires.every((required) => placed.has(required)),
    );
    if (index === -1) {
      throw new Error("No loaded plugin has all its requirements placed");
    }
    const [next] = remaining.splice(index, 1);
    if (next === undefined) {
      throw new Error("Ordering selected a plugin that is not in the remaining list");
    }
    ordered.push(next);
    placed.add(next.name);
  }
  return ordered;
}

function indexClaims<V>(
  plugins: readonly Plugin[],
  claimsOf: (plugin: Plugin) => Readonly<Record<string, V>>,
) {
  const index = new Map<string, { readonly plugin: Plugin; readonly value: V }>();
  for (const plugin of plugins) {
    for (const [claim, value] of Object.entries(claimsOf(plugin))) {
      index.set(claim, { plugin, value });
    }
  }
  return index;
}

function isThenable(value: unknown): boolean {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) {
    return false;
  }
  // Reflect.get matches how await detects a thenable, and cannot be hidden by a Proxy has trap.
  return typeof Reflect.get(value, "then") === "function";
}

// An async function satisfies a void-returning hook type, so the check has to happen at run time.
function assertSynchronous(returned: unknown, plugin: Plugin, hook: string): void {
  if (isThenable(returned)) {
    throw new Error(
      `plugin "${plugin.name}" returned a promise from ${hook}; plugin hooks must be synchronous`,
    );
  }
}

type ContextWriter = "diagnose" | "annotate" | "provide";

type Seal = {
  readonly assertOpen: (writer: ContextWriter) => void;
  readonly close: () => void;
};

// A hook that keeps its context could otherwise write into a run that has moved on.
// The hint differs because only load may await: telling a synchronous hook to await would mislead.
const settledHint = "await every asynchronous step inside the hook";
const returnedHint = "a hook may write to its context only while it runs";

// `ending` names the hook and how it ended, such as "its load hook settled".
function createSeal(plugin: Plugin, ending: string, hint: string): Seal {
  let closed = false;
  return {
    assertOpen: (writer) => {
      if (closed) {
        throw new Error(`plugin "${plugin.name}" called ${writer} after ${ending}; ${hint}`);
      }
    },
    close: () => {
      closed = true;
    },
  };
}

type ServiceScope = Map<object, unknown>;

type RunState = {
  readonly diagnostics: JournalSpanIssue[];
  readonly servicesByJournal: ReadonlyMap<string, ServiceScope>;
  /** Per journal, the rule settings its frontmatter made stricter than the config. */
  readonly overridesByJournal: Map<string, ReadonlyMap<string, RuleSetting>>;
  /** Per journal, where its frontmatter's ledgerlib lines set each plugin, option and rule. */
  readonly frontmatterPlacesByJournal: Map<string, FrontmatterPlaces>;
  readonly columns: ColumnState;
  readonly configOptionsIssues: ConfigOptionsRequestIssue[];
};

// Keys are invariant in their value type, so the store holds them by what every key has.
type AnyColumnKey = { readonly name: string; readonly table: AnnotatedTable };

/** Plugin columns of every journal of a run, one array of values per key and journal. */
type ColumnState = {
  readonly valuesByTables: Map<JournalTables, Map<AnyColumnKey, unknown[]>>;
  readonly keysByLabel: Map<string, AnyColumnKey>;
};

function createRunState(set: JournalSet): RunState {
  const servicesByJournal = new Map<string, ServiceScope>();
  for (const name of set.journals.keys()) {
    servicesByJournal.set(name, new Map());
  }
  return {
    diagnostics: [],
    servicesByJournal,
    overridesByJournal: new Map(),
    frontmatterPlacesByJournal: new Map(),
    columns: createColumnState(set),
    configOptionsIssues: [],
  };
}

/** The state of one journal's options read outside a run: its tables alone, with no journal set and no columns written. */
function createOptionsRunState(journalName: string, tables: JournalTables): RunState {
  return {
    diagnostics: [],
    servicesByJournal: new Map([[journalName, new Map()]]),
    overridesByJournal: new Map(),
    frontmatterPlacesByJournal: new Map(),
    columns: {
      valuesByTables: new Map([[tables, new Map()]]),
      keysByLabel: new Map(),
    },
    configOptionsIssues: [],
  };
}

/** Every visit of a run, in set order, sharing one set of the journals' names in that order. */
function visitsOf(set: JournalSet): readonly JournalScope[] {
  const journalNames: ReadonlySet<string> = new Set(set.journals.keys());
  return [...set.journals].map(([journalName, tables]) => ({ journalName, journalNames, tables }));
}

/**
 * Refuses a set whose values are not tables of this copy of the core, or that holds one tables
 * object under two names: plugin columns are kept per tables, so two names would share them and
 * report twice.
 */
function assertJournalTables(set: JournalSet): void {
  const namesByTables = new Map<JournalTables, string>();
  for (const [name, tables] of set.journals) {
    if (!(tables instanceof JournalTables)) {
      refuseOtherCopy(tables, `the tables of journal "${name}"`);
      throw new TypeError(
        `The journal set's value for "${name}" is not the tables of a parsed journal; pass parse(text).tables, from the same copy of @ledgerlib/core as the host`,
      );
    }
    const firstName = namesByTables.get(tables);
    if (firstName !== undefined) {
      throw new Error(
        `The journal set holds one journal under two names, "${firstName}" and "${name}"; give each name its own journal`,
      );
    }
    namesByTables.set(tables, name);
  }
}

function createColumnState(set: JournalSet): ColumnState {
  return {
    valuesByTables: new Map([...set.journals.values()].map((tables) => [tables, new Map()])),
    keysByLabel: new Map(),
  };
}

function rowCountOf(tables: JournalTables, table: AnnotatedTable): number {
  const columns = columnsOf(tables);
  if (table === "transaction") {
    return columns.transactions.count;
  }
  return table === "posting" ? columns.postings.count : columns.directives.count;
}

/** The view a target is, checked to be a transaction, posting or directive view of this run. */
function locateTarget(columns: ColumnState, given: AnnotationTarget): AnnotationTarget {
  // Plugins written in JavaScript, or cast past the types, can pass anything.
  const target: unknown = given;
  if (
    target instanceof TransactionView ||
    target instanceof PostingView ||
    target instanceof DirectiveView
  ) {
    if (!columns.valuesByTables.has(target.tables)) {
      throw new Error(
        `The ${target.table} view at ${String(target.start)}-${String(target.end)} belongs to tables that are not a journal of this run`,
      );
    }
    return target;
  }
  refuseOtherCopy(target, "a view");
  if (isView(target)) {
    throw new TypeError(
      `annotate takes a transaction, posting or directive view, not this ${target.kind} view`,
    );
  }
  if (isRecord(target) && "tables" in target && "row" in target) {
    throw new Error(
      "This looks like a view from another copy of @ledgerlib/core; install one copy, so the plugins and the host share it",
    );
  }
  throw new TypeError(
    `annotate and annotation take a transaction, posting or directive view, not ${describeValue(target)}`,
  );
}

/** A word with "a" or "an" before it, as a vowel sound starts it. */
function withArticle(word: string): string {
  return `${/^[aeiou]/iu.test(word) ? "an" : "a"} ${word}`;
}

function describeValue(value: unknown): string {
  if (value === null || value === undefined) {
    return String(value);
  }
  if (Array.isArray(value)) {
    return "an array";
  }
  if (isRecord(value)) {
    return typeof value["kind"] === "string" ? withArticle(`${value["kind"]} object`) : "an object";
  }
  return withArticle(typeof value);
}

function assertKnownKey(columns: ColumnState, key: AnyColumnKey): void {
  const known = columns.keysByLabel.get(key.name);
  if (known !== key) {
    refuseOtherCopy(key, `the column key "${key.name}"`);
  }
  if (known === undefined) {
    columns.keysByLabel.set(key.name, key);
  } else if (known !== key) {
    throw new Error(
      `Two different columns are labelled "${key.name}" in this run; a column's key is its identity, so define each column once and import its key`,
    );
  }
}

/** The values of the key's column for the target's journal, checked against the target's table. */
function columnAt(
  columns: ColumnState,
  target: AnnotationTarget,
  key: AnyColumnKey,
): {
  readonly tables: JournalTables;
  readonly values: Map<AnyColumnKey, unknown[]>;
  readonly row: number;
} {
  assertKnownKey(columns, key);
  const { tables, table, row } = locateTarget(columns, target);
  if (table !== key.table) {
    throw new TypeError(`Column "${key.name}" belongs to ${key.table} rows, not ${table} rows`);
  }
  const values = columns.valuesByTables.get(tables);
  if (values === undefined) {
    throw new Error("The run keeps no columns for this journal");
  }
  return { tables, values, row };
}

function readAnnotation<T, Table extends AnnotatedTable>(
  state: RunState,
  target: AnnotationTarget<Table>,
  key: ColumnKey<T, Table>,
): T | undefined {
  const { values, row } = columnAt(state.columns, target, key);
  // The store is keyed by key identity, so a stored value always has the key's type.
  return values.get(key)?.[row] as T | undefined;
}

function writeAnnotation<T, Table extends AnnotatedTable>(
  state: RunState,
  target: AnnotationTarget<Table>,
  key: ColumnKey<T, Table>,
  value: T,
): void {
  const { tables, values, row } = columnAt(state.columns, target, key);
  let column = values.get(key);
  if (column === undefined) {
    // A column is allocated the first time it is written.
    column = Array.from({ length: rowCountOf(tables, key.table) }, () => undefined);
    values.set(key, column);
  }
  column[row] = value;
}

function servicesOf(state: RunState, journalName: string, serviceName: string): ServiceScope {
  const scope = state.servicesByJournal.get(journalName);
  if (scope === undefined) {
    throw new Error(
      `In journal "${journalName}": service "${serviceName}" cannot be read because the journal is not in the set`,
    );
  }
  return scope;
}

function readPluginService<T>(state: RunState, journalName: string, key: ServiceKey<T>): T {
  const scope = servicesOf(state, journalName, key.name);
  if (!scope.has(key)) {
    refuseOtherCopy(key, `the service key "${key.name}"`);
    throw new Error(
      `In journal "${journalName}": service "${key.name}" has not been provided for this journal; list the plugin that provides it in requires, before this one`,
    );
  }
  // The store is keyed by key identity, so a stored value always has the key's type.
  return scope.get(key) as T;
}

function writePluginService<T>(
  state: RunState,
  journalName: string,
  key: ServiceKey<T>,
  value: T,
): void {
  refuseOtherCopy(key, `the service key "${key.name}"`);
  const scope = servicesOf(state, journalName, key.name);
  if (scope.has(key)) {
    throw new Error(`In journal "${journalName}": service "${key.name}" is already provided`);
  }
  scope.set(key, value);
}

function readRuleSetting(config: Config, code: string): RuleSetting | undefined {
  if (config.rules === undefined || !Object.hasOwn(config.rules, code)) {
    return undefined;
  }
  return config.rules[code];
}

function ruleSetting(config: Config, entry: RuleEntry): RuleSetting {
  return readRuleSetting(config, entry.code) ?? entry.severity;
}

function configuredSetting(
  index: RuleIndex,
  config: Config,
  code: string,
): RuleSetting | undefined {
  const entry = index.get(code);
  if (entry === undefined) {
    return undefined;
  }
  return ruleSetting(config, entry);
}

function effectiveSetting(
  state: RunState,
  journalName: string,
  code: string,
  configured: RuleSetting,
): RuleSetting {
  return state.overridesByJournal.get(journalName)?.get(code) ?? configured;
}

function createDiagnose(
  plugin: Plugin,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
  seal: Seal,
) {
  return (rule: string, location: Span, message: string): void => {
    seal.assertOpen("diagnose");
    const entry = assertDeclaredRule(plugin, index, rule);
    const { code } = entry;
    const configured = ruleSetting(config, entry);
    pushDiagnostic(
      state,
      journalName,
      { code, message, span: { start: location.start, end: location.end } },
      effectiveSetting(state, journalName, code, configured),
    );
  };
}

function createAnnotate(state: RunState, seal: Seal): AnnotationWriter["annotate"] {
  return (target, key, value) => {
    seal.assertOpen("annotate");
    writeAnnotation(state, target, key, value);
  };
}

function createProvide(
  state: RunState,
  journalName: string,
  seal: Seal,
): AnnotateContext["provide"] {
  return (key, value) => {
    seal.assertOpen("provide");
    writePluginService(state, journalName, key, value);
  };
}

/** The warning, on the focus journal's first line, that more than one copy of the core is loaded. */
function reportCopiesLoaded(
  message: string,
  focus: string,
  index: RuleIndex,
  config: Config,
  state: RunState,
): void {
  const configured = requireConfiguredSetting(index, config, copiesLoadedCode);
  pushDiagnostic(
    state,
    focus,
    { code: copiesLoadedCode, message, span: { start: 0, end: 0 } },
    effectiveSetting(state, focus, copiesLoadedCode, configured),
  );
}

function pushDiagnostic(
  state: RunState,
  journalName: string,
  found: { readonly code: string; readonly message: string; readonly span: Span },
  setting: RuleSetting,
): void {
  if (setting === "off") {
    return;
  }
  state.diagnostics.push({ ...found, severity: setting, journal: journalName });
}

function requireConfiguredSetting(index: RuleIndex, config: Config, code: string): RuleSetting {
  const configured = configuredSetting(index, config, code);
  if (configured === undefined) {
    throw new Error(`The rule index lacks "${code}"`);
  }
  return configured;
}

/** Reports a directive no plugin claims, at its span, with no view made for it. */
function reportUnclaimedDirective(
  keyword: string,
  span: Span,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  const configured = requireConfiguredSetting(index, config, unclaimedDirectiveCode);
  pushDiagnostic(
    state,
    journalName,
    {
      code: unclaimedDirectiveCode,
      message: `No plugin claims the directive "${keyword}"`,
      span,
    },
    effectiveSetting(state, journalName, unclaimedDirectiveCode, configured),
  );
}

/**
 * Warns on a journal read with a decimal comma it does not declare, which only the caller's
 * default gave it: ledger reading the file alone would read its amounts with a full stop.
 */
function reportNumberFormatFromDefault(
  tables: JournalTables,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  const { declaredBy, decimalMark } = tables.numberFormat;
  if (declaredBy !== "default" || decimalMark !== ",") {
    return;
  }
  const configured = requireConfiguredSetting(index, config, numberFormatFromDefaultCode);
  pushDiagnostic(
    state,
    journalName,
    {
      code: numberFormatFromDefaultCode,
      message:
        "This journal is read with a decimal comma only because the run's default says so, and ledger reading it alone would read its amounts with a full stop. Write --decimal-comma on a line of its own at the top of the journal.",
      span: { start: 0, end: 0 },
    },
    effectiveSetting(state, journalName, numberFormatFromDefaultCode, configured),
  );
}

/**
 * Warns on a journal whose own declaration kept it from the decimal comma a command-line flag gave
 * the run: one that states the full stop. A full-stop line under the config's comma is what the
 * line is for, and is not warned.
 */
function reportNumberFormatFlag(
  tables: JournalTables,
  defaultDecimalMark: JournalSet["defaultDecimalMark"],
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  if (
    defaultDecimalMark?.from !== "flag" ||
    defaultDecimalMark.mark !== "," ||
    tables.numberFormat.declaredBy !== "tag"
  ) {
    return;
  }
  const configured = requireConfiguredSetting(index, config, numberFormatFlagCode);
  pushDiagnostic(
    state,
    journalName,
    {
      code: numberFormatFlagCode,
      message:
        "This journal states the full stop with #ledgerlib config decimal-mark full-stop, so --decimal-comma does not apply to it and its amounts are read with a full stop.",
      span: { start: 0, end: 0 },
    },
    effectiveSetting(state, journalName, numberFormatFlagCode, configured),
  );
}

/**
 * Reports an include line of a journal parsed with `parseParts` whose shape the core refuses: at
 * the line, or at its first indented line. An include line the core accepts is reported nothing.
 */
function reportIncludeLine(
  tables: JournalTables,
  keyword: string,
  path: string,
  span: Span,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  const { source } = tables;
  const lineEnding = source.indexOf("\n", span.start);
  const firstLineEnd = lineEnding === -1 ? span.end : lineEnding + 1;
  const contentEnd = (from: number, to: number): number => {
    let end = to;
    while (end > from && (source[end - 1] === "\n" || source[end - 1] === "\r")) {
      end -= 1;
    }
    while (end > from && (source[end - 1] === " " || source[end - 1] === "\t")) {
      end -= 1;
    }
    return end;
  };
  const hasIndentedLine = span.end > firstLineEnd;
  const code = includeLineCodeOf({ keyword, path, hasIndentedLine });
  if (code === undefined) {
    return;
  }
  let at: Span = { start: span.start, end: contentEnd(span.start, firstLineEnd) };
  if (code === "core/include-indented-line") {
    const nextEnding = source.indexOf("\n", firstLineEnd);
    const nextLineEnd = nextEnding === -1 ? span.end : nextEnding + 1;
    let start = firstLineEnd;
    while (source[start] === " " || source[start] === "\t") {
      start += 1;
    }
    at = { start, end: contentEnd(start, nextLineEnd) };
  }
  const configured = requireConfiguredSetting(index, config, code);
  pushDiagnostic(
    state,
    journalName,
    { code, message: includeLineRules[code], span: at },
    effectiveSetting(state, journalName, code, configured),
  );
}

// A frontmatter diagnostic is never adjusted by frontmatter, because the frontmatter it describes may be invalid.
function reportFrontmatterSpanIssue(
  issue: FrontmatterSpanIssue,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  pushDiagnostic(state, journalName, issue, requireConfiguredSetting(index, config, issue.code));
}

/** What a journal's ledgerlib lines say about plugins and rules a run did not load is reported only in a run; a read outside one reports the lines' own issues, and any rule they try to loosen that the read knows, the loaded plugin's or the core's own, as a run does. */
type ResolutionIssues = "report" | "ignore";

function runFrontmatterPhase(
  journalName: string,
  loadedPlugins: ReadonlySet<string>,
  index: RuleIndex,
  config: Config,
  state: RunState,
  resolutionIssues: ResolutionIssues,
): void {
  const read = readFrontmatter(readPluginService(state, journalName, journalTablesKey));
  const resolution = resolveRules(read, loadedPlugins, (code) =>
    configuredSetting(index, config, code),
  );
  const issues =
    resolutionIssues === "report"
      ? [...read.issues, ...resolution.issues]
      : [
          ...read.issues,
          ...resolution.issues.filter(({ code }) => code === "core/frontmatter-loosened-rule"),
        ];
  for (const issue of issues) {
    reportFrontmatterSpanIssue(issue, index, config, state, journalName);
  }
  state.overridesByJournal.set(journalName, resolution.overrides);
  state.frontmatterPlacesByJournal.set(journalName, read.places);
  writePluginService(state, journalName, frontmatterKey, read.frontmatter);
}

function assertDeclaredRule(plugin: Plugin, index: RuleIndex, rule: string): RuleEntry {
  const code = `${plugin.name}/${rule}`;
  const entry = index.get(code);
  if (entry?.owner !== plugin.name) {
    throw new Error(`Plugin "${plugin.name}" diagnosed the undeclared rule "${rule}"`);
  }
  return entry;
}

/** The line a plugin's own option issues are reported on: its first option line, or else the line that says the journal uses it. */
function pluginLineOf(state: RunState, journalName: string, pluginName: string): Span | undefined {
  const places = state.frontmatterPlacesByJournal.get(journalName);
  const [first] = places?.options.get(pluginName)?.values() ?? [];
  // A rejected line that names the plugin still counts as written for reporting.
  return first ?? places?.plugins.get(pluginName) ?? places?.rejected.get(pluginName);
}

function createOptionsDiagnose(
  plugin: Plugin,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
  seal: Seal,
  source: ResolvedOptions["source"],
): OptionsContext["diagnose"] {
  if (source === "config") {
    return (rule, message) => {
      seal.assertOpen("diagnose");
      const { code } = assertDeclaredRule(plugin, index, rule);
      state.configOptionsIssues.push({ journal: journalName, code, message });
    };
  }
  const diagnose = createDiagnose(plugin, index, config, state, journalName, seal);
  return (rule, message) => {
    const span = pluginLineOf(state, journalName, plugin.name);
    if (span === undefined) {
      seal.assertOpen("diagnose");
      throw new Error(
        `Plugin "${plugin.name}" diagnosed "${rule}" in journal "${journalName}", which has no ledgerlib line for it to report on; options defaults must be valid`,
      );
    }
    diagnose(rule, span, message);
  };
}

function unknownOptionMessage(pluginName: string, key: string, names: readonly string[]): string {
  const remedy =
    names.length === 0
      ? "it takes no options"
      : `its options are: ${names.map((name) => JSON.stringify(name)).join(", ")}`;
  return `The plugin ${JSON.stringify(pluginName)} has no option ${JSON.stringify(key)}. Remove it; ${remedy}.`;
}

function freezeOneLevel(value: unknown): unknown {
  if (typeof value === "object" && value !== null) {
    return Object.freeze(value);
  }
  return value;
}

// The plugin sees a new object of declared keys only, so nothing it keeps can reach the caller's or the journal's.
function declaredOptions(
  names: readonly string[],
  options: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(options)
        .filter(([key]) => names.includes(key))
        .map(([key, value]) => [key, freezeOneLevel(value)]),
    ),
  );
}

function reportUnknownOption(
  pluginName: string,
  key: string,
  message: string,
  source: ResolvedOptions["source"],
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  if (source === "config") {
    state.configOptionsIssues.push({ journal: journalName, code: unknownOptionCode, message });
    return;
  }
  const span = state.frontmatterPlacesByJournal.get(journalName)?.options.get(pluginName)?.get(key);
  if (span === undefined) {
    throw new Error(
      `Journal "${journalName}" sets the option "${key}" of plugin "${pluginName}" but has no ledgerlib line for it to report on`,
    );
  }
  const configured = requireConfiguredSetting(index, config, unknownOptionCode);
  pushDiagnostic(
    state,
    journalName,
    { code: unknownOptionCode, message, span },
    effectiveSetting(state, journalName, unknownOptionCode, configured),
  );
}

const replacedOptionCode = "core/frontmatter-replaced-option";
const configOnlyOptionCode = "core/frontmatter-config-only-option";

/** Warns on each of a journal's option lines for a plugin whose options the config sets for the run, since the config's replace them whole. */
function reportReplacedOptionLines(
  pluginName: string,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  const lines = state.frontmatterPlacesByJournal.get(journalName)?.options.get(pluginName);
  if (lines === undefined) {
    return;
  }
  const setting = effectiveSetting(
    state,
    journalName,
    replacedOptionCode,
    requireConfiguredSetting(index, config, replacedOptionCode),
  );
  const message = `The config sets the options of the plugin ${JSON.stringify(pluginName)} for every journal, so this line sets nothing. Remove it, or remove the plugin's options from the config.`;
  for (const span of lines.values()) {
    pushDiagnostic(state, journalName, { code: replacedOptionCode, message, span }, setting);
  }
}

/** Warns on each of a journal's option lines for a plugin whose options only the config sets. */
function reportConfigOnlyOptionLines(
  pluginName: string,
  index: RuleIndex,
  config: Config,
  state: RunState,
  journalName: string,
): void {
  const lines = state.frontmatterPlacesByJournal.get(journalName)?.options.get(pluginName);
  if (lines === undefined) {
    return;
  }
  const setting = effectiveSetting(
    state,
    journalName,
    configOnlyOptionCode,
    requireConfiguredSetting(index, config, configOnlyOptionCode),
  );
  const message = `The plugin ${JSON.stringify(pluginName)} reads its options only from the config, so a journal cannot set them and this line sets nothing. Move the option to the config file.`;
  for (const span of lines.values()) {
    pushDiagnostic(state, journalName, { code: configOnlyOptionCode, message, span }, setting);
  }
}

/** The journal an options hook reads for, and the names of the run's journals. */
type OptionsScope = Pick<OptionsContext, "journalName" | "journalNames">;

function runOptionsHook(
  plugin: Plugin,
  scope: OptionsScope,
  index: RuleIndex,
  config: Config,
  state: RunState,
): void {
  if (plugin.options === undefined) {
    return;
  }
  const { names } = plugin.options;
  const frontmatter = readPluginService(state, scope.journalName, frontmatterKey);
  const configOnly = plugin.options.configOnly === true;
  const found = resolveOptions(plugin.name, config.options, frontmatter);
  // A journal's lines never set config-only options, so they are read as if absent.
  const resolved =
    configOnly && found.source === "frontmatter"
      ? { source: "none" as const, options: Object.freeze({}) }
      : found;
  if (resolved.source === "config" && plugin.options.journalOnly === true) {
    state.configOptionsIssues.push({
      journal: scope.journalName,
      code: journalOnlyOptionsCode,
      message: `The config sets options for the plugin ${JSON.stringify(plugin.name)}, which reads them only from each journal's frontmatter. Remove ${JSON.stringify(plugin.name)} from the config's options and set them with option lines at the top of each journal.`,
    });
    return;
  }
  if (configOnly) {
    reportConfigOnlyOptionLines(plugin.name, index, config, state, scope.journalName);
  } else if (resolved.source === "config") {
    reportReplacedOptionLines(plugin.name, index, config, state, scope.journalName);
  }
  for (const key of Object.keys(resolved.options)) {
    if (!names.includes(key)) {
      reportUnknownOption(
        plugin.name,
        key,
        unknownOptionMessage(plugin.name, key, names),
        resolved.source,
        index,
        config,
        state,
        scope.journalName,
      );
    }
  }
  const seal = createSeal(plugin, "its options hook returned", returnedHint);
  const context: OptionsContext = {
    journalName: scope.journalName,
    journalNames: scope.journalNames,
    diagnose: createOptionsDiagnose(
      plugin,
      index,
      config,
      state,
      scope.journalName,
      seal,
      resolved.source,
    ),
  };
  try {
    const reading = plugin.options.apply(declaredOptions(names, resolved.options), context);
    assertSynchronous(reading, plugin, "options");
    assertSynchronous(reading.value, plugin, "options");
    reading.store((key, value) => {
      seal.assertOpen("provide");
      writePluginService(state, scope.journalName, key, value);
    });
  } finally {
    seal.close();
  }
}

function provideCoreServices(state: RunState, visit: JournalScope): void {
  writePluginService(state, visit.journalName, journalTablesKey, visit.tables);
}

/**
 * Visits every directive of the journal once, by its row, from the first to the last, which is
 * file order. A claimed directive goes to its parser as a new view; an unclaimed one is reported
 * from its tree row's offsets, with no view made.
 */
function runParsePhase(
  visit: JournalScope,
  claims: ReturnType<typeof indexClaims<Plugin["directives"][string]>>,
  index: RuleIndex,
  config: Config,
  state: RunState,
): void {
  const { tables, journalName } = visit;
  reportNumberFormatFromDefault(tables, index, config, state, journalName);
  const columns = columnsOf(tables);
  const { directives, tree, names } = columns;
  const followsIncludeLines = partsOf(tables).followsIncludeLines;
  for (let row = 0; row < directives.count; row += 1) {
    const keyword = names[directives.keyword[row] ?? 0] ?? "";
    if (followsIncludeLines && includeKeywords.has(keyword)) {
      const treeRow = directives.row[row] ?? 0;
      const span = { start: tree.start[treeRow] ?? 0, end: tree.end[treeRow] ?? 0 };
      const path = new DirectiveView(tables, columns, row).argument;
      reportIncludeLine(tables, keyword, path, span, index, config, state, journalName);
      continue;
    }
    // The core reads a journal's number format from this line as it parses.
    if (keyword === decimalCommaKeyword) {
      continue;
    }
    const claim = claims.get(keyword);
    if (claim === undefined) {
      const treeRow = directives.row[row] ?? 0;
      const span = { start: tree.start[treeRow] ?? 0, end: tree.end[treeRow] ?? 0 };
      reportUnclaimedDirective(keyword, span, index, config, state, journalName);
      continue;
    }
    const hook = `the ${keyword} directive parser`;
    const seal = createSeal(claim.plugin, `${hook} returned`, returnedHint);
    try {
      const returned: unknown = claim.value(new DirectiveView(tables, columns, row), {
        diagnose: createDiagnose(claim.plugin, index, config, state, journalName, seal),
        annotate: createAnnotate(state, seal),
      });
      assertSynchronous(returned, claim.plugin, hook);
    } finally {
      seal.close();
    }
  }
}

function createReader(state: RunState, journalName: string): AnnotationReader & ServiceReader {
  return {
    annotation: <T, Table extends AnnotatedTable>(
      target: AnnotationTarget<Table>,
      key: ColumnKey<T, Table>,
    ) => readAnnotation(state, target, key),
    use: <T>(key: ServiceKey<T>) => readPluginService(state, journalName, key),
    useIn: <T>(otherName: string, key: ServiceKey<T>) => readPluginService(state, otherName, key),
  };
}

// Sequential on purpose: a later load plugin may `use` what an earlier one provided.
async function runLoadHook(
  plugin: Plugin,
  visit: JournalScope,
  index: RuleIndex,
  config: Config,
  state: RunState,
): Promise<void> {
  if (plugin.load === undefined) {
    return;
  }
  const seal = createSeal(plugin, "its load hook settled", settledHint);
  const context: LoadContext = {
    ...visit,
    ...createReader(state, visit.journalName),
    diagnose: createDiagnose(plugin, index, config, state, visit.journalName, seal),
    provide: createProvide(state, visit.journalName, seal),
  };
  try {
    await plugin.load(context);
  } finally {
    seal.close();
  }
}

function runAnnotateHook(
  plugin: Plugin,
  visit: JournalScope,
  index: RuleIndex,
  config: Config,
  state: RunState,
): void {
  if (plugin.annotate === undefined) {
    return;
  }
  const seal = createSeal(plugin, "its annotate hook returned", returnedHint);
  const context: AnnotateContext = {
    ...visit,
    ...createReader(state, visit.journalName),
    diagnose: createDiagnose(plugin, index, config, state, visit.journalName, seal),
    annotate: createAnnotate(state, seal),
    provide: createProvide(state, visit.journalName, seal),
  };
  try {
    const returned: unknown = plugin.annotate(context);
    assertSynchronous(returned, plugin, "annotate");
  } finally {
    seal.close();
  }
}

function runValidateHook(
  plugin: Plugin,
  visit: JournalScope,
  index: RuleIndex,
  config: Config,
  state: RunState,
): void {
  if (plugin.validate === undefined) {
    return;
  }
  const seal = createSeal(plugin, "its validate hook returned", returnedHint);
  const context: ValidateContext = {
    ...visit,
    ...createReader(state, visit.journalName),
    diagnose: createDiagnose(plugin, index, config, state, visit.journalName, seal),
  };
  try {
    const returned: unknown = plugin.validate(context);
    assertSynchronous(returned, plugin, "validate");
  } finally {
    seal.close();
  }
}

/** `options.hostRules` declares the rules the embedder raises itself, through `JournalSet.raised`. */
/** The most decimal places a report row carries when the config sets none. */
const defaultDecimalsMax = 5;
const largestDecimalsMax = 18;

function findInvalidDecimalsMax(decimalsMax: number | undefined): readonly string[] {
  if (
    decimalsMax === undefined ||
    (Number.isInteger(decimalsMax) && decimalsMax >= 0 && decimalsMax <= largestDecimalsMax)
  ) {
    return [];
  }
  return [
    `decimalsMax must be a whole number from 0 to ${largestDecimalsMax}, but is ${String(decimalsMax)}`,
  ];
}

function readServiceIfProvided<T>(
  state: RunState,
  journalName: string,
  key: ServiceKey<T>,
): T | undefined {
  const scope = servicesOf(state, journalName, key.name);
  if (!scope.has(key)) {
    refuseOtherCopy(key, `the service key "${key.name}"`);
    return undefined;
  }
  // The store is keyed by key identity, so a stored value always has the key's type.
  return scope.get(key) as T;
}

export function createHost(config: Config, options: HostOptions = {}): Host {
  refusePluginsOfOtherCopies(config.plugins);
  // Whether more than one copy of the core was loaded when the host was made, for every run.
  const copiesWarning = copiesLoadedMessage();
  const hostRules = options.hostRules ?? {};
  assertHostRules(hostRules);
  const ruleIndex = buildRuleIndex(config.plugins, hostRules);
  const lowered = findLoweredRules(ruleIndex, config.rules ?? {});
  const issues = [
    ...findDuplicateNames(config.plugins),
    ...findInvalidNames(config.plugins),
    ...findReservedNames(config.plugins),
    ...findConflictingOptionScopes(config.plugins),
    ...findClaimConflicts(config.plugins, "directive keyword", (plugin) =>
      Object.keys(plugin.directives),
    ),
    ...findClaimConflicts(config.plugins, "report", (plugin) => Object.keys(plugin.reports)),
    ...findMissingRequirements(config.plugins),
    ...findRequirementCycles(config.plugins),
    ...findInvalidRuleKeys(ruleIndex, config.rules ?? {}),
    ...findInvalidFloors(ruleIndex),
    ...lowered,
    ...findInvalidDecimalsMax(config.decimalsMax),
  ];
  if (issues.length > 0) {
    throw new HostConfigError(issues, lowered);
  }

  const plugins = orderByRequirements(config.plugins);
  const loadedPlugins = new Set(plugins.map((plugin) => plugin.name));
  const directiveClaims = indexClaims(plugins, (plugin) => plugin.directives);
  const reportClaims = indexClaims(plugins, (plugin) => plugin.reports);

  const run = async (set: JournalSet): Promise<RunResult> => {
    assertJournalTables(set);
    const visits = visitsOf(set);
    const focusVisit = visits.find(({ journalName }) => journalName === set.focus);
    if (focusVisit === undefined) {
      throw new Error(
        `The focus journal "${set.focus}" is not in the journal set; the set holds: ${[...set.journals.keys()].join(", ")}`,
      );
    }
    const state = createRunState(set);
    for (const visit of visits) {
      provideCoreServices(state, visit);
    }
    for (const visit of visits) {
      runFrontmatterPhase(visit.journalName, loadedPlugins, ruleIndex, config, state, "report");
    }
    if (copiesWarning !== undefined) {
      reportCopiesLoaded(copiesWarning, set.focus, ruleIndex, config, state);
    }
    reportRaised(set.raised ?? [], hostRules, ruleIndex, config, state, set.journals);
    for (const plugin of plugins) {
      for (const { journalName, journalNames } of visits) {
        runOptionsHook(plugin, { journalName, journalNames }, ruleIndex, config, state);
      }
    }
    if (state.configOptionsIssues.length > 0) {
      throw new ConfigOptionsError(state.configOptionsIssues);
    }
    for (const visit of visits) {
      reportNumberFormatFlag(
        visit.tables,
        set.defaultDecimalMark,
        ruleIndex,
        config,
        state,
        visit.journalName,
      );
      runParsePhase(visit, directiveClaims, ruleIndex, config, state);
    }
    // Plugin-major so a later plugin sees what an earlier one did in every journal.
    for (const plugin of plugins) {
      for (const visit of visits) {
        await runLoadHook(plugin, visit, ruleIndex, config, state);
      }
    }
    for (const plugin of plugins) {
      for (const visit of visits) {
        runAnnotateHook(plugin, visit, ruleIndex, config, state);
      }
    }
    for (const plugin of plugins) {
      for (const visit of visits) {
        runValidateHook(plugin, visit, ruleIndex, config, state);
      }
    }

    const reader = createReader(state, set.focus);
    return {
      ...reader,
      diagnostics: state.diagnostics,
      report: (name, args, page) => {
        const claim = reportClaims.get(name);
        if (claim === undefined) {
          throw new Error(`No plugin provides the report "${name}"`);
        }
        const reportContext: ReportContext = {
          ...focusVisit,
          ...reader,
          args,
          useIfProvided: <T>(key: ServiceKey<T>) => readServiceIfProvided(state, set.focus, key),
          decimalsMax: config.decimalsMax ?? defaultDecimalsMax,
          page,
        };
        const output = claim.value(reportContext);
        assertSynchronous(output, claim.plugin, `the ${name} report`);
        return output;
      },
    };
  };

  return { plugins, rules: declaredRulesOf(plugins, hostRules, ruleIndex), run };
}

/** What `readJournalOptions` found: whether the journal's frontmatter uses the plugin, the typed options its options hook read, and the diagnostics, each located on its ledgerlib line. */
export type JournalOptionsRead<T> = {
  readonly listed: boolean;
  readonly value: T | undefined;
  readonly diagnostics: readonly SpanIssue[];
};

/**
 * Reads one plugin's options from one journal outside a run, as the host's options hook does with no config: the diagnostics of the journal's ledgerlib lines, unknown keys as `core/unknown-option` and the plugin's diagnoses, at each rule's declared severity as the frontmatter tightens it. Other plugins and rules the lines name belong to a run that loads them, so they are not reported. `value` is undefined when the plugin has no options hook or stores its options under another key.
 */
/** Refuses a plugin another copy of the core defined. */
function refusePluginsOfOtherCopies(plugins: readonly Plugin[]): void {
  for (const plugin of plugins) {
    // A plugin written in JavaScript, or cast past the types, can be anything; the checks after say so.
    if (typeof plugin === "object" && plugin !== null && !(thisCopy.brand in plugin)) {
      refuseOtherCopy(plugin, `the plugin "${String(plugin.name)}"`);
    }
  }
}

/** The value the options hook stored under `key`, or undefined; a key of another copy is refused. */
function optionsValueOf<T>(services: ServiceScope, key: ServiceKey<T>): T | undefined {
  if (!services.has(key)) {
    refuseOtherCopy(key, `the service key "${key.name}"`);
    return undefined;
  }
  // The store is keyed by key identity, so a stored value always has the key's type.
  return services.get(key) as T;
}

export function readJournalOptions<T>(
  scope: { readonly journalName: string; readonly tables: JournalTables },
  plugin: Plugin,
  key: ServiceKey<T>,
): JournalOptionsRead<T> {
  const { journalName, tables } = scope;
  refusePluginsOfOtherCopies([plugin]);
  if (!(tables instanceof JournalTables)) {
    refuseOtherCopy(tables, `the tables of journal "${journalName}"`);
  }
  const config: Config = { plugins: [plugin] };
  const ruleIndex = buildRuleIndex([plugin]);
  const state = createOptionsRunState(journalName, tables);
  writePluginService(state, journalName, journalTablesKey, tables);
  runFrontmatterPhase(journalName, new Set([plugin.name]), ruleIndex, config, state, "ignore");
  runOptionsHook(
    plugin,
    { journalName, journalNames: new Set([journalName]) },
    ruleIndex,
    config,
    state,
  );
  const services = servicesOf(state, journalName, key.name);
  return {
    listed: Object.hasOwn(
      readPluginService(state, journalName, frontmatterKey).plugins,
      plugin.name,
    ),
    value: optionsValueOf(services, key),
    diagnostics: state.diagnostics.map(({ severity, code, message, span }) => ({
      severity,
      code,
      message,
      span,
    })),
  };
}

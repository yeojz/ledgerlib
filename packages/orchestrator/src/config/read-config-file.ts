import {
  locate,
  parse,
  readFrontmatter,
  type ClaimedLine,
  type DecimalMark,
  type EntryView,
  type JournalTables,
  type PluginOptionsByName,
  type RuleSetting,
} from "@ledgerlib/core";
import { checkBeforeImports, type RefusedConfigLine } from "./check-config-lines.js";

/** One `#ledgerlib plugin import <specifier>` line of a config file. */
export type ConfigImport = { readonly specifier: string; readonly line: number };

/** One `#ledgerlib plugin disable <name>` line of a config file. */
export type ConfigDisable = { readonly name: string; readonly line: number };

/** How every surface reads journals: the plugins it imports and disables, their options and the rule severities, each with the line that set it. */
export type JournalsLines = {
  readonly imports: readonly ConfigImport[];
  readonly disables: readonly ConfigDisable[];
  readonly plugins: PluginOptionsByName;
  readonly rules: Readonly<Record<string, RuleSetting>>;
  /** The line of each option the config sets, by plugin and option name, in line order. */
  readonly optionLines: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** The line of each rule the config sets. */
  readonly ruleLines: ReadonlyMap<string, number>;
  /** The decimals cap a `#ledgerlib config decimals-max` line sets; absent when no line sets it. */
  readonly decimalsMax?: number;
  /** The decimal mark of journals that declare none, from `#ledgerlib config decimal-mark`; absent when no line sets it. */
  readonly decimalMark?: DecimalMark;
};

/** The MCP server's settings as the file gives them; the server fills in what the file leaves out. */
export type McpSettings = {
  readonly timeout?: number;
  readonly extensions?: readonly string[];
};

export type ConfigFile = {
  readonly journals: JournalsLines;
  readonly mcp: McpSettings;
};

/** The code an answer gives a config issue: `config/guarded-rule` for a rule line below the rule's floor or a disable line that would leave one unraised, `config/invalid` for any other. */
export type ConfigRequestIssueCode = "config/invalid" | "config/guarded-rule";

/** An issue of a config file, as its message, `Line N: ...` when it is on a line, and its code. */
export type ConfigRequestIssue = {
  readonly code: ConfigRequestIssueCode;
  readonly message: string;
};

/**
 * A config file as read: its lines, and when it has issues, every one found without importing
 * a plugin. The file is given even then, read as far as it could be, so a caller can check what
 * its import lines name before refusing it whole.
 */
export type ConfigRead =
  | { readonly ok: true; readonly file: ConfigFile }
  | {
      readonly ok: false;
      readonly issues: readonly ConfigRequestIssue[];
      readonly file: ConfigFile;
    };

const configReads =
  "A config reads #ledgerlib plugin import <specifier>, #ledgerlib plugin disable <name>, #ledgerlib option <plugin> <name> <value>, #ledgerlib rule <code> <severity>, #ledgerlib set <surface> <name> <value> and #ledgerlib config <name> <value>.";

/** The largest decimals cap, as the host accepts it. */
const largestDecimalsMax = 18;

// setTimeout takes at most 2^31 - 1 milliseconds.
const longestTimeoutSeconds = 2_147_483;
const shortestTimeoutSeconds = 1;

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((member) => typeof member === "string");
}

function findRepeated(names: readonly string[]): readonly string[] {
  return names.filter((name, position) => names.indexOf(name) !== position);
}

// npm's rules for a new package name, so "#" aliases, capitals and dot-led names never pass.
const packageNamePart = /^[a-z0-9~-][a-z0-9._~-]*$/;

// A subpath segment of "." or ".." would let the specifier leave the package's own directory.
function isInstalledPackageSpecifier(specifier: string): boolean {
  const segments = specifier.split("/");
  const nameLength = specifier.startsWith("@") ? 2 : 1;
  const [scopeOrName = "", ...rest] = segments;
  const nameParts = nameLength === 2 ? [scopeOrName.slice(1), rest[0] ?? ""] : [scopeOrName];
  const subpath = segments.slice(nameLength);
  return (
    nameParts.every((part) => packageNamePart.test(part)) &&
    subpath.every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

/** The extensions of a file an import line may name: those Node.js loads as JavaScript. */
const fileExtensions = /\.(?:js|mjs|cjs)$/u;

/**
 * Whether `specifier` is a path this config may load: `./`, then segments none of which is empty,
 * `.` or `..`, with no backslash, `%` or `:`, ending in a JavaScript extension. The store that
 * loads it still checks that its real path stays inside the config file's folder.
 */
export function isConfinedFileSpecifier(specifier: string): boolean {
  if (!specifier.startsWith("./") || /[\\%:]/u.test(specifier)) {
    return false;
  }
  const segments = specifier.slice(2).split("/");
  return (
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..") &&
    fileExtensions.test(specifier)
  );
}

function importIssue(
  specifier: string,
  isBuiltinModule: (specifier: string) => boolean,
): string | undefined {
  const quoted = JSON.stringify(specifier);
  if (specifier.startsWith("./")) {
    return isConfinedFileSpecifier(specifier)
      ? undefined
      : `The import ${quoted} is not a file this config may load. Write ./ and then a path inside the config file's folder, with no empty, "." or ".." part and no backslash, "%" or ":", ending in .js, .mjs or .cjs.`;
  }
  if (isBuiltinModule(specifier)) {
    return `The import ${quoted} is a module that comes with Node.js, not a plugin. Name an installed package, such as @example.com/ledgerlib-tax, or a file such as ./tax.js.`;
  }
  if (/^[./]|[:\\]/u.test(specifier)) {
    return `The import ${quoted} is neither a path that starts with ./ nor an installed package's name. Write ./ and then a path inside the config file's folder, or name a package such as @example.com/ledgerlib-tax.`;
  }
  if (!isInstalledPackageSpecifier(specifier)) {
    return `The import ${quoted} is not an installed package's name. Name a package such as @example.com/ledgerlib-tax, optionally followed by a subpath such as /plugin, with no "#" alias and no empty, "." or ".." segment.`;
  }
  return undefined;
}

const timeoutAdvice = `The MCP server's setting "timeout" must be a number of seconds above 0 and at most ${longestTimeoutSeconds}, such as 60.`;

function timeoutIssue(value: unknown): string | undefined {
  if (
    typeof value === "number" &&
    value >= shortestTimeoutSeconds &&
    value <= longestTimeoutSeconds
  ) {
    return undefined;
  }
  if (typeof value === "number" && value > 0 && value < shortestTimeoutSeconds) {
    return `The MCP server's setting "timeout" must be at least ${shortestTimeoutSeconds} second, such as ${shortestTimeoutSeconds}.`;
  }
  return timeoutAdvice;
}

function isExtension(value: string): boolean {
  return value.length > 1 && value.startsWith(".");
}

// The file store compares an extension with each file's own name, so a slash or an ending of only dots matches nothing.
function isFileEnding(value: string): boolean {
  return !/[/\\]/u.test(value) && /[^.]/u.test(value);
}

function extensionsIssues(value: unknown): readonly string[] {
  if (!isStringList(value) || value.length === 0) {
    return [
      'The MCP server\'s setting "extensions" must be a list of one or more file extensions, such as [".journal", ".ledger"].',
    ];
  }
  const issues: string[] = [];
  for (const extension of value) {
    const quoted = JSON.stringify(extension);
    if (!isExtension(extension)) {
      issues.push(
        `The extension ${quoted} must start with a dot and have a name after it, such as ".journal".`,
      );
    } else if (!isFileEnding(extension)) {
      issues.push(
        `The extension ${quoted} must be a file ending such as ".journal", without a slash or backslash and not made only of dots.`,
      );
    }
  }
  for (const extension of new Set(findRepeated(value))) {
    issues.push(`The extension ${JSON.stringify(extension)} is listed twice. Remove one.`);
  }
  return issues;
}

const mcpSettings: Readonly<Record<string, (value: unknown) => readonly string[]>> = {
  timeout: (value) => {
    const issue = timeoutIssue(value);
    return issue === undefined ? [] : [issue];
  },
  extensions: extensionsIssues,
};

/** What an entry other than a comment is called when a config refuses it. */
function entryName(entry: EntryView): string {
  switch (entry.kind) {
    case "transaction":
      return "a transaction";
    case "periodic-transaction":
      return "a periodic transaction";
    case "directive":
      return entry.keyword === "include"
        ? "an include line"
        : `an ${JSON.stringify(entry.keyword)} directive`.replace(/^an "(?=[^aeiou])/u, 'a "');
    default:
      return "a line that is neither a ledgerlib line nor a comment";
  }
}

class ConfigReader {
  readonly issues: RefusedConfigLine[] = [];
  readonly imports: ConfigImport[] = [];
  readonly disables: ConfigDisable[] = [];
  readonly #settings = new Map<string, { readonly value: unknown; readonly line: number }>();
  #decimalsMax: { readonly value: number; readonly line: number } | undefined;
  #decimalMark: { readonly value: DecimalMark; readonly line: number } | undefined;
  readonly #source: string;
  readonly #isBuiltinModule: (specifier: string) => boolean;

  constructor(source: string, isBuiltinModule: (specifier: string) => boolean) {
    this.#source = source;
    this.#isBuiltinModule = isBuiltinModule;
  }

  lineOf(offset: number): number {
    return locate(this.#source, offset).line;
  }

  report(offset: number, message: string): void {
    this.issues.push({ line: this.lineOf(offset), message });
  }

  /**
   * Takes every line a journal does not read; each one this reader does not know is an issue. A
   * trial, a near miss mended, is read by a reader of its own, so it records nothing here.
   */
  claim(line: ClaimedLine): boolean {
    if (line.trial) {
      const probe = new ConfigReader(line.text, this.#isBuiltinModule);
      probe.claim({ ...line, span: { start: 0, end: line.text.length }, trial: false });
      return probe.issues.length === 0;
    }
    const words = line.words.map((word) => word.text);
    const [keyword, verb] = words;
    const at = line.span.start;
    if (keyword === undefined) {
      this.report(at, `This line has no keyword. ${configReads}`);
    } else if (keyword === "set") {
      this.#readSet(line, at);
    } else if (keyword === "config") {
      this.#readConfigSetting(line, at);
    } else if (keyword !== "plugin") {
      this.report(at, `A config has no ledgerlib line ${JSON.stringify(keyword)}. ${configReads}`);
    } else if (verb === "import") {
      this.#readImport(words, at);
    } else if (verb === "disable") {
      this.#readDisable(words, at);
    } else {
      this.report(
        at,
        "A plugin line in a config is #ledgerlib plugin import <specifier> or #ledgerlib plugin disable <name>.",
      );
    }
    return true;
  }

  #readImport(words: readonly string[], at: number): void {
    const [, , specifier, ...rest] = words;
    if (specifier === undefined || rest.length > 0) {
      this.report(
        at,
        "An import line names one plugin to load. Write it as #ledgerlib plugin import <specifier>, such as #ledgerlib plugin import @example.com/ledgerlib-tax or #ledgerlib plugin import ./tax.js.",
      );
      return;
    }
    const issue = importIssue(specifier, this.#isBuiltinModule);
    if (issue !== undefined) {
      this.report(at, issue);
      return;
    }
    const earlier = this.imports.find((each) => each.specifier === specifier);
    if (earlier !== undefined) {
      this.report(
        at,
        `This config already imports ${JSON.stringify(specifier)} on line ${earlier.line}. Remove this line.`,
      );
      return;
    }
    this.imports.push(Object.freeze({ specifier, line: this.lineOf(at) }));
  }

  #readDisable(words: readonly string[], at: number): void {
    const [, , name, ...rest] = words;
    if (name === undefined || rest.length > 0) {
      this.report(
        at,
        "A disable line names one built-in plugin. Write it as #ledgerlib plugin disable <name>, such as #ledgerlib plugin disable lots.",
      );
      return;
    }
    const earlier = this.disables.find((each) => each.name === name);
    if (earlier !== undefined) {
      this.report(
        at,
        `This config already disables the plugin ${JSON.stringify(name)} on line ${earlier.line}. Remove this line.`,
      );
      return;
    }
    this.disables.push(Object.freeze({ name, line: this.lineOf(at) }));
  }

  #readSet(line: ClaimedLine, at: number): void {
    const [, surface, name, first] = line.words;
    if (surface === undefined || name === undefined || first === undefined) {
      this.report(
        at,
        "A set line names a surface, a setting and its value. Write it as #ledgerlib set <surface> <name> <value>, such as #ledgerlib set mcp timeout 60.",
      );
      return;
    }
    if (surface.text !== "mcp") {
      this.report(
        at,
        `There is no surface ${JSON.stringify(surface.text)} to set. The only surface with settings is "mcp".`,
      );
      return;
    }
    const check = Object.hasOwn(mcpSettings, name.text) ? mcpSettings[name.text] : undefined;
    if (check === undefined) {
      this.report(
        at,
        `The MCP server has no setting ${JSON.stringify(name.text)}. Its settings are "timeout" and "extensions".`,
      );
      return;
    }
    const setting = JSON.stringify(name.text);
    const earlier = this.#settings.get(name.text);
    if (earlier !== undefined) {
      this.report(
        at,
        `This config already sets the MCP server's setting ${setting} on line ${earlier.line}. Remove this line.`,
      );
      return;
    }
    const valueText = line.text.slice(first.start).replace(/[ \t]+$/u, "");
    let value: unknown;
    try {
      value = JSON.parse(valueText);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
      const remedy = /[ \t]/u.test(valueText)
        ? "Write it as one JSON value, with no note after it."
        : `Write it as ${JSON.stringify(valueText)} if it is text.`;
      this.report(at, `The value of the MCP server's setting ${setting} is not JSON. ${remedy}`);
      return;
    }
    const issues = check(value);
    for (const issue of issues) {
      this.report(at, issue);
    }
    if (issues.length === 0) {
      this.#settings.set(name.text, { value, line: this.lineOf(at) });
    }
  }

  #readConfigSetting(line: ClaimedLine, at: number): void {
    const [, name, first] = line.words;
    if (name === undefined || first === undefined) {
      this.report(
        at,
        "A config line names a setting and its value. Write it as #ledgerlib config <name> <value>, such as #ledgerlib config decimals-max 5.",
      );
      return;
    }
    if (name.text === "decimal-mark") {
      this.#readDecimalMark(line, at);
      return;
    }
    if (name.text !== "decimals-max") {
      this.report(
        at,
        `The config has no setting ${JSON.stringify(name.text)}. Its settings are "decimals-max" and "decimal-mark".`,
      );
      return;
    }
    const setting = JSON.stringify(name.text);
    if (this.#decimalsMax !== undefined) {
      this.report(
        at,
        `This config already sets ${setting} on line ${this.#decimalsMax.line}. Remove this line.`,
      );
      return;
    }
    const valueText = line.text.slice(first.start).replace(/[ \t]+$/u, "");
    let value: unknown;
    try {
      value = JSON.parse(valueText);
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
      const remedy = /[ \t]/u.test(valueText)
        ? "Write it as one JSON value, with no note after it."
        : `Write it as ${JSON.stringify(valueText)} if it is text.`;
      this.report(at, `The value of the config's setting ${setting} is not JSON. ${remedy}`);
      return;
    }
    if (
      !Number.isInteger(value) ||
      (value as number) < 0 ||
      (value as number) > largestDecimalsMax
    ) {
      this.report(
        at,
        `The config's setting ${setting} must be a whole number from 0 to ${largestDecimalsMax}, the most decimal places a report row's amount carries, such as 5.`,
      );
      return;
    }
    this.#decimalsMax = { value: value as number, line: this.lineOf(at) };
  }

  /** Reads `#ledgerlib config decimal-mark full-stop` or `comma`, the mark of journals that declare none. */
  #readDecimalMark(line: ClaimedLine, at: number): void {
    const [, , value, ...rest] = line.words;
    if (this.#decimalMark !== undefined) {
      this.report(
        at,
        `This config already sets "decimal-mark" on line ${this.#decimalMark.line}. Remove this line.`,
      );
      return;
    }
    const mark = value === undefined || rest.length > 0 ? undefined : decimalMarks.get(value.text);
    if (mark === undefined) {
      this.report(
        at,
        'The config\'s setting "decimal-mark" is full-stop or comma, the decimal mark of every journal that declares none, such as #ledgerlib config decimal-mark comma.',
      );
      return;
    }
    this.#decimalMark = { value: mark, line: this.lineOf(at) };
  }

  decimalsMax(): number | undefined {
    return this.#decimalsMax?.value;
  }

  decimalMark(): DecimalMark | undefined {
    return this.#decimalMark?.value;
  }

  mcp(): McpSettings {
    // fromEntries defines own properties, and the names are only those the reader knows.
    return Object.freeze(
      Object.fromEntries([...this.#settings].map(([name, { value }]) => [name, value])),
    ) as McpSettings;
  }
}

const configForms: Readonly<Record<string, string>> = {
  import: "#ledgerlib plugin import <specifier>",
  disable: "#ledgerlib plugin disable <name>",
  set: "#ledgerlib set <surface> <name> <value>",
  config: "#ledgerlib config <name> <value>",
};

/**
 * The form of a line a config reads, for a near miss: of every shape of `plugin` line, a config's
 * own forms, and for `plugin uses`, that it belongs in a journal; nothing for `option` and `rule`,
 * which a config reads as a journal does.
 */
function configFormOf(keyword: string, verb: string | undefined): string | undefined {
  if (keyword === "set" || keyword === "config") {
    return configForms[keyword];
  }
  if (keyword !== "plugin") {
    return undefined;
  }
  if (verb === "import" || verb === "disable") {
    return configForms[verb];
  }
  if (verb === "uses") {
    return "#ledgerlib plugin uses <name> at the top of the journal that needs the plugin, not in the config";
  }
  return `${configForms["import"] ?? ""} or ${configForms["disable"] ?? ""}`;
}

/** Whether `entry` is an indented ledgerlib line, which ledger reads as a posting and the frontmatter reader reports. */
function isIndentedLedgerlibLine(entry: EntryView, source: string): boolean {
  const newline = source.indexOf("\n", entry.start);
  const firstLine = source.slice(entry.start, newline === -1 ? source.length : newline);
  return entry.kind === "invalid" && /^[ \t]+#ledgerlib(?:[ \t\r]|$)/u.test(firstLine);
}

/** The values of `#ledgerlib config decimal-mark`, and the mark each names. */
const decimalMarks: ReadonlyMap<string, DecimalMark> = new Map([
  ["full-stop", "."],
  ["comma", ","],
]);

function decimalsMaxOf(decimalsMax: number | undefined): { readonly decimalsMax?: number } {
  return decimalsMax === undefined ? {} : { decimalsMax };
}

function decimalMarkOf(decimalMark: DecimalMark | undefined): {
  readonly decimalMark?: DecimalMark;
} {
  return decimalMark === undefined ? {} : { decimalMark };
}

function readTables(
  tables: JournalTables,
  isBuiltinModule: (specifier: string) => boolean,
): ConfigRead {
  const reader = new ConfigReader(tables.source, isBuiltinModule);
  for (const entry of tables.entries) {
    if (
      entry.kind !== "comment" &&
      entry.kind !== "comment-block" &&
      !isIndentedLedgerlibLine(entry, tables.source)
    ) {
      reader.report(
        entry.start,
        `A config holds only ledgerlib lines, comments, comment blocks and blank lines, so ${entryName(entry)} is refused here. Move it to a journal.`,
      );
    }
  }
  const read = readFrontmatter(tables, {
    noun: "config",
    claim: (line) => reader.claim(line),
    formOf: configFormOf,
  });
  for (const issue of read.issues) {
    reader.report(issue.span.start, issue.message);
  }
  for (const [name, span] of read.places.uses) {
    reader.report(
      span.start,
      `A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses ${name}" means nothing here. Write it at the top of a journal that needs ${JSON.stringify(name)}, and remove it from the config.`,
    );
  }
  const optionLines = new Map(
    [...read.places.options].map(
      ([plugin, places]) =>
        [
          plugin,
          new Map([...places].map(([key, span]) => [key, reader.lineOf(span.start)] as const)),
        ] as const,
    ),
  );
  const ruleLines = new Map(
    [...read.places.rules].map(([code, span]) => [code, reader.lineOf(span.start)] as const),
  );
  const file: ConfigFile = Object.freeze({
    journals: Object.freeze({
      imports: Object.freeze([...reader.imports]),
      disables: Object.freeze([...reader.disables]),
      plugins: read.frontmatter.plugins,
      rules: read.frontmatter.rules,
      optionLines,
      ruleLines,
      ...decimalsMaxOf(reader.decimalsMax()),
      ...decimalMarkOf(reader.decimalMark()),
    }),
    mcp: reader.mcp(),
  });
  const issues = [...reader.issues, ...checkBeforeImports(file.journals)];
  if (issues.length > 0) {
    return { ok: false, issues: inLineOrder(issues), file };
  }
  return { ok: true, file };
}

/** Each issue as `Line N: <message>` with its code, in line order and, on one line, in the order found. */
export function inLineOrder(issues: readonly RefusedConfigLine[]): readonly ConfigRequestIssue[] {
  return issues
    .map((issue, order) => ({ ...issue, order }))
    .toSorted((a, b) => a.line - b.line || a.order - b.order)
    .map(({ line, message, code }) => ({
      code: code ?? "config/invalid",
      message: `Line ${line}: ${message}`,
    }));
}

/**
 * Reads a config file: ledgerlib lines, comments, comment blocks and blank lines, read by the
 * core's reader of a journal's frontmatter, which hands this reader the import, disable and set
 * lines a journal does not read. Any issue refuses the whole file, each named by its line.
 */
export function readConfigFile(
  text: string,
  isBuiltinModule: (specifier: string) => boolean,
): ConfigRead {
  return readTables(parse(text).tables, isBuiltinModule);
}

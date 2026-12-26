import { createHost, HostConfigError, type Config, type Plugin } from "@ledgerlib/core";
import { ledgerlib } from "@ledgerlib/plugins";
import { includeRules } from "../include/include-rules.js";
import {
  ruleLineIssue,
  settingOf,
  composable,
  loadedOptionIssues,
  mayNameAPlugin,
  notLoadedMessage,
  otherCopyRefusal,
  requiredDisableIssues,
  guardedDisableIssues,
  type RefusedConfigLine,
} from "./check-config-lines.js";
import { isRecord, isRuleSetting } from "./is-record.js";
import { builtinPlugins } from "./builtin-plugins.js";
import {
  inLineOrder,
  type ConfigImport,
  type ConfigRequestIssue,
  type JournalsLines,
} from "./read-config-file.js";

export type ConfigBuild =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly issues: readonly ConfigRequestIssue[] };

/** The code an importer gives an error whose message says, in the store's own words, why it refused to load a specifier. */
export const importRefusedCode = "LEDGERLIB_IMPORT_REFUSED";

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((member) => typeof member === "string");
}

function allValues(value: unknown, test: (member: unknown) => boolean): boolean {
  return isRecord(value) && Object.values(value).every(test);
}

function isFunction(value: unknown): boolean {
  return typeof value === "function";
}

function isAbsentOrFunction(value: unknown): boolean {
  return value === undefined || isFunction(value);
}

function isAbsentOrOptions(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) && isStringList(value["names"]) && isFunction(value["apply"]))
  );
}

// The host trusts a rule's severity, so a misspelt one would be reported under a severity the CLI never fails on.
function isRuleDefinition(value: unknown): boolean {
  return (
    isRecord(value) && typeof value["description"] === "string" && isRuleSetting(value["severity"])
  );
}

function isPlugin(value: unknown): value is Plugin {
  return (
    isRecord(value) &&
    typeof value["name"] === "string" &&
    isStringList(value["requires"]) &&
    allValues(value["directives"], isFunction) &&
    allValues(value["rules"], isRuleDefinition) &&
    allValues(value["reports"], isFunction) &&
    isAbsentOrOptions(value["options"]) &&
    isAbsentOrFunction(value["load"]) &&
    isAbsentOrFunction(value["annotate"]) &&
    isAbsentOrFunction(value["validate"])
  );
}

function errorField(error: unknown, field: string): unknown {
  return isRecord(error) || error instanceof Error
    ? (error as unknown as Record<string, unknown>)[field]
    : undefined;
}

function importFailureMessage(error: unknown, quoted: string, configPath: string): string {
  const code = errorField(error, "code");
  const message = errorField(error, "message");
  if (code === importRefusedCode && typeof message === "string") {
    return message;
  }
  if (code === "MODULE_NOT_FOUND") {
    return `Cannot find the package ${quoted}. Install it in the project that holds ${configPath}, or remove this import line.`;
  }
  if (code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
    return `The package ${quoted} has no entry point that can be loaded. The package must export one under the "default" or "require" condition.`;
  }
  return `The import ${quoted} failed while loading. Check that it is a ledgerlib plugin built for this version.`;
}

/** `value[key]`, or undefined for a value that has no properties. Reading may run a getter, so it may throw. */
function propertyOf(value: unknown, key: string): unknown {
  return (typeof value === "object" || typeof value === "function") && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

const ignore = (): undefined => undefined;

// The custom thenables a refused value may hand back, one from another's `then`, before the walk
// stops: it ends where a thenable would hand back thenables without end, and a `then` it never
// calls creates nothing to handle.
const customThenables = 3;

/**
 * Gives `value` handlers that ignore both outcomes through the native `then`, and says whether it
 * could: the native `then` first checks that its receiver is a native promise, running nothing of
 * the value's, so a value that is not one is refused there, and a promise is handled before its own
 * `then` is read. A promise whose constructor or species throws runs the plugin's code here, so
 * this runs only inside the guard in `pluginFrom`, and is then treated as any other thenable.
 */
function handledNatively(value: unknown): boolean {
  try {
    Reflect.apply(Promise.prototype.then, value, [ignore, ignore]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Gives a refused thenable, and whatever its `then` returns, a callable handler for each outcome
 * that ignores it, so no rejection is left to surface as an unhandled one, which would print the
 * plugin's own error and end the process. A native promise gets its handlers through the native
 * `then`, before its own `then` is read, which ends the walk. Every step here may run the plugin's
 * code and throw, so it runs only inside the guard in `pluginFrom`.
 */
function settleQuietly(thenable: unknown, then: unknown): void {
  let current = thenable;
  let currentThen = then;
  for (let count = 0; count < customThenables && typeof currentThen === "function"; count += 1) {
    current = Reflect.apply(currentThen, current, [ignore, ignore]);
    if (handledNatively(current)) {
      return;
    }
    currentThen = propertyOf(current, "then");
  }
}

/** `value`'s own enumerable entries, each read once, as a plain object; any other value is kept. */
function entriesOnce(value: unknown): unknown {
  return isRecord(value)
    ? Object.fromEntries(Object.keys(value).map((key) => [key, Reflect.get(value, key)]))
    : value;
}

const pluginFields = [
  "name",
  "requires",
  "directives",
  "rules",
  "reports",
  "options",
  "load",
  "annotate",
  "validate",
] as const;

/**
 * Defines `key` on `target` as a data property. Never an assignment, which would run a setter on
 * the way, such as the `__proto__` one every object inherits, and could hand the copy a prototype
 * the plugin chose.
 */
function defineMember(target: object, key: PropertyKey, value: unknown, enumerable: boolean): void {
  Object.defineProperty(target, key, { value, enumerable, writable: true, configurable: true });
}

/**
 * The plugin's own enumerable members and the fields a host reads of it, each read once into a
 * plain object whose prototype is the one every object has, so no getter of the factory's value
 * runs again once the guard in `pluginFrom` has checked it. Rules and options are copied a level
 * deeper, as the plugin check reads their fields. The core tells which copy made a plugin by a
 * symbol-keyed brand, so every symbol-keyed property is carried over as it is. Every member is
 * defined, never assigned, here and in the deeper copies, which `Object.fromEntries` also defines.
 */
function pluginCopyOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  // A plugin may keep members of its own, which its hooks read through `this` when the host calls
  // them as methods of the copy, so every own enumerable member is copied, then the fields a host
  // reads, which may be inherited.
  const copy: Record<string, unknown> = Object.fromEntries(
    Object.keys(value).map((key) => [key, Reflect.get(value, key)]),
  );
  for (const field of pluginFields) {
    if (!Object.hasOwn(copy, field)) {
      const read: unknown = Reflect.get(value, field);
      if (read !== undefined) {
        defineMember(copy, field, read, true);
      }
    }
  }
  const requires = copy["requires"];
  if (Array.isArray(requires)) {
    defineMember(copy, "requires", [...requires], true);
  }
  for (const field of ["directives", "reports", "options"] as const) {
    if (Object.hasOwn(copy, field)) {
      defineMember(copy, field, entriesOnce(copy[field]), true);
    }
  }
  if (Object.hasOwn(copy, "rules")) {
    const rules = entriesOnce(copy["rules"]);
    defineMember(
      copy,
      "rules",
      isRecord(rules)
        ? Object.fromEntries(Object.entries(rules).map(([id, rule]) => [id, entriesOnce(rule)]))
        : rules,
      true,
    );
  }
  const options = copy["options"];
  if (isRecord(options) && Array.isArray(options["names"])) {
    defineMember(options, "names", [...options["names"]], true);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === "symbol") {
      defineMember(copy, key, Reflect.get(value, key), false);
    }
  }
  return copy;
}

const factoryForm =
  'Its default export must be a function that takes the ledgerlib API and returns the plugin, as in: export default (ledgerlib) => ledgerlib.definePlugin({ name: "my-plugin" }).';

/**
 * The plugin an imported module makes: its default export is a factory, called once with the
 * ledgerlib API, which returns the plugin. So the plugin takes the core and the built-in plugins'
 * keys from the host that loads it and needs no copy of its own.
 */
type Made =
  | { readonly made: true; readonly plugin: Plugin }
  | { readonly made: false; readonly issue: string };

function pluginFrom(namespace: unknown, quoted: string): Made {
  let factory: unknown;
  try {
    factory = propertyOf(namespace, "default");
  } catch {
    return {
      made: false,
      issue: `The import ${quoted} failed while loading. Check that it is a ledgerlib plugin built for this version.`,
    };
  }
  if (typeof factory !== "function") {
    return {
      made: false,
      issue: `The import ${quoted} does not export a plugin factory as its default. ${factoryForm}`,
    };
  }
  let made: unknown;
  try {
    made = Reflect.apply(factory, undefined, [ledgerlib]);
  } catch {
    return {
      made: false,
      issue: `The plugin factory that the import ${quoted} exports threw while making its plugin. Check that it is a ledgerlib plugin built for this version.`,
    };
  }
  const unreadable: Made = {
    made: false,
    issue: `The plugin factory that the import ${quoted} exports returned a value that fails when it is read. It must return what ledgerlib.definePlugin gives.`,
  };
  const promised: Made = {
    made: false,
    issue: `The plugin factory that the import ${quoted} exports returned a promise. A factory returns the plugin itself, at once, so it cannot be async.`,
  };
  // Every operation on the factory's value may run the plugin's code and throw: reading a property
  // runs a getter, listing keys or testing a prototype runs a proxy's trap, and a `then` call,
  // native or custom, may read a constructor or make a species. So each of them stays inside this
  // one guard, which turns any throw into the refusal of the import line; a read added outside it
  // would let the plugin's error end the process. A value found to be a thenable is refused as a
  // promise whatever settling it throws. What leaves the guard is a copy read once, so nothing
  // later in the build or the host runs a getter of the factory's value again.
  let thenable = false;
  try {
    if (handledNatively(made)) {
      return promised;
    }
    const then = propertyOf(made, "then");
    if (typeof then === "function") {
      thenable = true;
      settleQuietly(made, then);
      return promised;
    }
    const plugin = pluginCopyOf(made);
    if (isPlugin(plugin)) {
      return { made: true, plugin };
    }
  } catch {
    return thenable ? promised : unreadable;
  }
  return {
    made: false,
    issue: `The plugin factory that the import ${quoted} exports did not return a plugin. It must return what ledgerlib.definePlugin gives.`,
  };
}

type Imported = { readonly plugin: Plugin; readonly from: ConfigImport };

async function importPlugins(
  imports: readonly ConfigImport[],
  disabled: ReadonlySet<string>,
  importPlugin: (specifier: string) => Promise<unknown>,
  configPath: string,
  issues: RefusedConfigLine[],
): Promise<readonly Imported[]> {
  const imported: Imported[] = [];
  for (const each of imports) {
    const quoted = JSON.stringify(each.specifier);
    let namespace: unknown;
    try {
      namespace = await importPlugin(each.specifier);
    } catch (error) {
      issues.push({
        line: each.line,
        message: importFailureMessage(error, quoted, configPath),
      });
      continue;
    }
    const made = pluginFrom(namespace, quoted);
    if (!made.made) {
      issues.push({ line: each.line, message: made.issue });
      continue;
    }
    const { plugin } = made;
    const refusal = otherCopyRefusal(plugin);
    if (refusal !== undefined) {
      issues.push({ line: each.line, message: refusal });
      continue;
    }
    const name = JSON.stringify(plugin.name);
    if (!mayNameAPlugin(plugin.name)) {
      issues.push({
        line: each.line,
        message: `The import ${quoted} provides a plugin named ${name}, a name no plugin may have: it is reserved, or not lowercase letters, digits and single hyphens. Rename the plugin, or remove this line.`,
      });
      continue;
    }
    const earlier = imported.find((other) => other.plugin.name === plugin.name);
    if (earlier !== undefined) {
      issues.push({
        line: each.line,
        message: `The import ${quoted} provides a plugin named ${name}, which the import ${JSON.stringify(earlier.from.specifier)} on line ${earlier.from.line} already provides. Remove one of the two lines.`,
      });
    } else if (builtinPlugins.has(plugin.name) && !disabled.has(plugin.name)) {
      issues.push({
        line: each.line,
        message: `The import ${quoted} provides a plugin named ${name}, which is a built-in plugin. To load it in place of the built-in, add #ledgerlib plugin disable ${plugin.name}; otherwise remove this line.`,
      });
    } else {
      imported.push({ plugin, from: each });
    }
  }
  return imported;
}

/** What an imported plugin requires that nothing loaded provides, on its import line. */
function requiresIssues(
  imported: readonly Imported[],
  plugins: readonly Plugin[],
  disabled: ReadonlySet<string>,
): RefusedConfigLine[] {
  const loaded = new Set(plugins.map((plugin) => plugin.name));
  // A disabled built-in an import requires is reported once, on its disable line.
  return imported.flatMap(({ plugin, from }) =>
    plugin.requires
      .filter((name) => !loaded.has(name) && !(disabled.has(name) && builtinPlugins.has(name)))
      .map((name) => ({
        line: from.line,
        message: `The import ${JSON.stringify(from.specifier)} provides the plugin ${JSON.stringify(plugin.name)}, which requires the plugin ${JSON.stringify(name)}, and nothing loads it. Import a plugin named ${JSON.stringify(name)}, remove its disable line, or remove this import line.`,
      })),
  );
}

/** The checks the reader left until the imports, since an import may declare what they name. */
function checkAfterImports(
  journals: JournalsLines,
  imported: readonly Imported[],
  plugins: readonly Plugin[],
): RefusedConfigLine[] {
  const disabled = new Set(journals.disables.map(({ name }) => name));
  const issues: RefusedConfigLine[] = [
    ...requiredDisableIssues(journals.disables, plugins),
    ...guardedDisableIssues(journals.disables, plugins),
  ];
  issues.push(...requiresIssues(imported, plugins, disabled));
  const loaded = new Map(plugins.map((plugin) => [plugin.name, plugin]));
  for (const [name, keyLines] of journals.optionLines) {
    const builtin = builtinPlugins.get(name);
    // The reader checked the options of a journal-only plugin and of a built-in left loaded.
    if (builtin?.options?.journalOnly === true || (builtin !== undefined && !disabled.has(name))) {
      continue;
    }
    const plugin = loaded.get(name);
    const [line = 0] = keyLines.values();
    issues.push(
      ...(plugin === undefined
        ? [{ line, message: notLoadedMessage(name) }]
        : loadedOptionIssues(plugin, keyLines)),
    );
  }
  const composed = composable(plugins);
  for (const [code, line] of journals.ruleLines) {
    const issue = ruleLineIssue(composed, code, settingOf(journals, code));
    if (issue !== undefined) {
      issues.push({ line, ...issue });
    }
  }
  return issues;
}

/**
 * After an import failed, only what concerns the imports that did load can be judged: their own
 * option names and the rules under their own names. Whatever else a line names, the failed import
 * may provide, so it waits until that import loads.
 */
function checkLoadedImports(
  journals: JournalsLines,
  imported: readonly Imported[],
  plugins: readonly Plugin[],
): RefusedConfigLine[] {
  const issues: RefusedConfigLine[] = [];
  const own = new Map(imported.map(({ plugin }) => [plugin.name, plugin]));
  for (const [name, keyLines] of journals.optionLines) {
    const plugin = own.get(name);
    if (plugin !== undefined) {
      issues.push(...loadedOptionIssues(plugin, keyLines));
    }
  }
  // A loaded import that requires a plugin the failed one may provide cannot be composed yet.
  const composed = composable(plugins);
  const judged = new Set(composed.map((plugin) => plugin.name).filter((name) => own.has(name)));
  for (const [code, line] of journals.ruleLines) {
    const issue = judged.has(code.slice(0, code.indexOf("/")))
      ? ruleLineIssue(composed, code, settingOf(journals, code))
      : undefined;
    if (issue !== undefined) {
      issues.push({ line, ...issue });
    }
  }
  return issues;
}

/** Any other refusal of the host, which names no line of the config. */
function hostIssues(config: Config): readonly ConfigRequestIssue[] {
  try {
    createHost(config, { hostRules: includeRules });
    return [];
  } catch (error) {
    if (error instanceof HostConfigError) {
      // Every rule line is checked against its floor first, so none should reach the host below
      // one; the branch stays as a defence, so such a refusal never answers config/invalid.
      const lowered = new Set(error.lowered);
      return error.issues.map((message) => ({
        code: lowered.has(message) ? "config/guarded-rule" : "config/invalid",
        message,
      }));
    }
    throw error;
  }
}

/**
 * Builds the config a host runs from a config file's lines, which the reader has checked as far as
 * it can without an import: every built-in plugin but those its disable lines name, then each
 * plugin it imports, with its options and rule severities. Only the checks that need an imported
 * plugin come here, and every issue is named by its line, in line order; a refusal of the host
 * that names no line comes last, alone.
 */
export async function buildConfig(
  journals: JournalsLines,
  importPlugin: (specifier: string) => Promise<unknown>,
  configPath: string,
): Promise<ConfigBuild> {
  const issues: RefusedConfigLine[] = [];
  const disabled = new Set(journals.disables.map(({ name }) => name));
  const builtins = [...builtinPlugins.values()].filter((plugin) => !disabled.has(plugin.name));
  const imported = await importPlugins(
    journals.imports,
    disabled,
    importPlugin,
    configPath,
    issues,
  );
  const plugins = [...builtins, ...imported.map(({ plugin }) => plugin)];
  if (journals.imports.length > 0) {
    issues.push(
      ...(issues.length === 0
        ? checkAfterImports(journals, imported, plugins)
        : checkLoadedImports(journals, imported, plugins)),
    );
  }
  if (issues.length > 0) {
    return { ok: false, issues: inLineOrder(issues) };
  }
  const config: Config = {
    plugins,
    rules: journals.rules,
    options: journals.plugins,
    ...(journals.decimalsMax === undefined ? {} : { decimalsMax: journals.decimalsMax }),
  };
  const refused = hostIssues(config);
  return refused.length > 0 ? { ok: false, issues: refused } : { ok: true, config };
}

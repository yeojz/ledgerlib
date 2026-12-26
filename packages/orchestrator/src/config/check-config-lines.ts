import {
  createHost,
  definePlugin,
  HostConfigError,
  type Plugin,
  type RuleFloor,
  type RuleSetting,
} from "@ledgerlib/core";
import { copiesRefusalOf } from "../core-copies.js";
import { includeRules } from "../include/include-rules.js";
import { builtinPlugins } from "./builtin-plugins.js";
import type { ConfigDisable, JournalsLines } from "./read-config-file.js";

/** A config issue and the line it is on, coded `config/guarded-rule` for a rule line below the rule's floor. */
export type RefusedConfigLine = {
  readonly line: number;
  readonly message: string;
  readonly code?: "config/guarded-rule";
};

function quotedList(names: readonly string[]): string {
  const quoted = names.map((name) => JSON.stringify(name));
  return quoted.length < 2
    ? quoted.join("")
    : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1) ?? ""}`;
}

/** Whether a host composed of `plugins` accepts `setting` for the rule `code`: a loaded plugin's rule, an include rule or the core's, at or above its floor. */
function acceptsSetting(plugins: readonly Plugin[], code: string, setting: RuleSetting): boolean {
  try {
    // fromEntries defines an own property, so "__proto__" is tried as the code it is.
    createHost(
      { plugins, rules: Object.fromEntries([[code, setting]]) },
      { hostRules: includeRules },
    );
    return true;
  } catch (error) {
    if (error instanceof HostConfigError) {
      return false;
    }
    throw error;
  }
}

/**
 * Why a host refuses `plugin` as another copy of the core's, in the core's words, or undefined: a
 * plugin defined by a copy of the core that the import brought with it reaches this copy's host.
 */
export function otherCopyRefusal(plugin: Plugin): string | undefined {
  try {
    createHost({ plugins: [plugin] });
    return undefined;
  } catch (error) {
    return copiesRefusalOf(error);
  }
}

/** The severity a config's rule line gives `code`. */
export function settingOf(journals: JournalsLines, code: string): RuleSetting {
  const setting = journals.rules[code];
  if (setting === undefined) {
    throw new Error(`The config's rule line for ${JSON.stringify(code)} has no setting`);
  }
  return setting;
}

/** Whether a plugin could be named `name`, and so an import could declare it: the host refuses reserved and malformed names. */
export function mayNameAPlugin(name: string): boolean {
  try {
    createHost({ plugins: [definePlugin({ name })] });
    return true;
  } catch (error) {
    if (error instanceof HostConfigError) {
      return false;
    }
    throw error;
  }
}

/**
 * Why a host composed of `plugins` refuses a config's line setting the rule `code` to `setting`: no
 * loaded plugin, include rule or core rule has that code, or the setting is below the rule's floor,
 * coded `config/guarded-rule`. Undefined when the host accepts the line.
 */
export function ruleLineIssue(
  plugins: readonly Plugin[],
  code: string,
  setting: RuleSetting,
): Omit<RefusedConfigLine, "line"> | undefined {
  if (acceptsSetting(plugins, code, setting)) {
    return undefined;
  }
  if (!acceptsSetting(plugins, code, "error")) {
    return { message: noRuleMessage(code) };
  }
  const floor: RuleFloor = acceptsSetting(plugins, code, "warning") ? "warning" : "error";
  return { message: guardedRuleMessage(code, setting, floor), code: "config/guarded-rule" };
}

function guardedRuleMessage(code: string, setting: RuleSetting, floor: RuleFloor): string {
  return `The rule ${JSON.stringify(code)} cannot be set to ${JSON.stringify(setting)}, below its floor ${JSON.stringify(floor)}: ledgerlib would then read a journal otherwise than ledger without saying so. Set it to ${JSON.stringify(floor)}, or remove the line.`;
}

export function noRuleMessage(code: string): string {
  return `There is no rule ${JSON.stringify(code)} for a loaded plugin or the core. Fix the code, or load the plugin that declares it.`;
}

export function journalOnlyMessage(name: string): string {
  return `The plugin ${JSON.stringify(name)} reads its options only from each journal's frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.`;
}

export function notLoadedMessage(name: string): string {
  const remedy = builtinPlugins.has(name)
    ? "Remove its #ledgerlib plugin disable line"
    : `Import a plugin named ${JSON.stringify(name)}`;
  return `The config sets options for the plugin ${JSON.stringify(name)}, which is not loaded. ${remedy}, or remove its option lines.`;
}

export function noOptionsMessage(name: string): string {
  return `The plugin ${JSON.stringify(name)} takes no options. Remove its option lines.`;
}

export function unknownOptionMessage(name: string, key: string, names: readonly string[]): string {
  const remedy =
    names.length === 0
      ? "it takes no options"
      : `its options are ${names.map((each) => JSON.stringify(each)).join(", ")}`;
  return `The plugin ${JSON.stringify(name)} has no option ${JSON.stringify(key)}. Remove the line; ${remedy}.`;
}

/** A disable line whose built-in a loaded plugin still requires, after any import of the same name. */
export function requiredDisableIssues(
  disables: readonly ConfigDisable[],
  plugins: readonly Plugin[],
): readonly RefusedConfigLine[] {
  const loaded = new Set(plugins.map((plugin) => plugin.name));
  return disables.flatMap(({ name, line }) => {
    if (!builtinPlugins.has(name) || loaded.has(name)) {
      return [];
    }
    const dependants = plugins
      .filter((plugin) => plugin.requires.includes(name))
      .map((plugin) => plugin.name);
    if (dependants.length === 0) {
      return [];
    }
    // Disabling the dependants too cannot help when one of them a floor keeps on.
    const keeper = dependants.find((dependant) => isKeptOn(dependant, plugins));
    const kept = keeper === undefined ? undefined : keptByFloor.get(keeper);
    if (keeper !== undefined && kept !== undefined) {
      return [
        {
          line,
          code: "config/guarded-rule" as const,
          message: `The plugin ${JSON.stringify(name)} cannot be disabled, because the loaded plugin ${JSON.stringify(keeper)} requires it and cannot be disabled itself: its rule ${JSON.stringify(kept.rule)} has a floor of "error". Remove this line, or import a plugin named ${JSON.stringify(keeper)} in its place.`,
        },
      ];
    }
    const one = dependants.length === 1;
    return [
      {
        line,
        message: `The plugin ${JSON.stringify(name)} cannot be disabled alone, because the loaded ${one ? "plugin" : "plugins"} ${quotedList(dependants)} ${one ? "requires" : "require"} it. Disable ${one ? "it" : "them"} too, or remove this line.`,
      },
    ];
  });
}

/**
 * The built-ins a config may not turn off, by the floored rule each keeps raised. Only
 * the uuid plugin needs this: with it off, a uuid tag is an ordinary comment and nothing says that
 * ledger reads two transactions of one uuid as one. Turning off the other owners of floored rules
 * leaves their directives unclaimed, so `core/unclaimed-directive` is raised, or removes the only
 * reports that could differ.
 */
const keptByFloor: ReadonlyMap<string, { readonly rule: string; readonly why: string }> = new Map([
  [
    "uuid",
    {
      rule: "uuid/duplicate-uuid",
      why: "ledger reads two transactions of one uuid as one, and with the plugin off nothing would say so",
    },
  ],
]);

/** Whether `name` names a built-in a floored rule keeps on, loaded as itself rather than replaced by an import. */
function isKeptOn(name: string, plugins: readonly Plugin[]): boolean {
  const builtin = builtinPlugins.get(name);
  return keptByFloor.has(name) && builtin !== undefined && plugins.includes(builtin);
}

/** A disable line for a built-in a floored rule keeps on, which no loaded plugin of that name replaces. */
export function guardedDisableIssues(
  disables: readonly ConfigDisable[],
  plugins: readonly Plugin[],
): readonly RefusedConfigLine[] {
  const loaded = new Set(plugins.map((plugin) => plugin.name));
  return disables.flatMap(({ name, line }) => {
    const kept = keptByFloor.get(name);
    return kept === undefined || loaded.has(name)
      ? []
      : [
          {
            line,
            code: "config/guarded-rule" as const,
            message: `The plugin ${JSON.stringify(name)} cannot be disabled: its rule ${JSON.stringify(kept.rule)} has a floor of "error", because ${kept.why}. Import a plugin named ${JSON.stringify(name)} in its place, or remove this line.`,
          },
        ];
  });
}

/** The issues of the options a config sets for `plugin`, loaded: none, or keys it does not read. */
export function loadedOptionIssues(
  plugin: Plugin,
  keyLines: ReadonlyMap<string, number>,
): readonly RefusedConfigLine[] {
  const [first = 0] = keyLines.values();
  if (plugin.options === undefined) {
    return [{ line: first, message: noOptionsMessage(plugin.name) }];
  }
  const { names } = plugin.options;
  return [...keyLines]
    .filter(([key]) => !names.includes(key))
    .map(([key, line]) => ({ line, message: unknownOptionMessage(plugin.name, key, names) }));
}

/** The plugins of `plugins` whose requirements the others meet, so a host can be composed of them to try a rule. */
export function composable(plugins: readonly Plugin[]): readonly Plugin[] {
  let kept = [...plugins];
  for (;;) {
    const names = new Set(kept.map((plugin) => plugin.name));
    const next = kept.filter((plugin) => plugin.requires.every((name) => names.has(name)));
    if (next.length === kept.length) {
      return next;
    }
    kept = next;
  }
}

/**
 * Every issue of a config's lines that can be found without importing a plugin: disable lines
 * that name no built-in, options and rules of built-in plugins and the core, and, when the config
 * imports nothing, every option and rule and every disabled built-in another requires. What an
 * import may change is left to the builder, after the imports.
 */
export function checkBeforeImports(journals: JournalsLines): readonly RefusedConfigLine[] {
  const issues: RefusedConfigLine[] = [];
  const imports = journals.imports.length > 0;
  const disabled = new Set(journals.disables.map(({ name }) => name));
  const builtins = [...builtinPlugins.values()].filter((plugin) => !disabled.has(plugin.name));
  for (const { name, line } of journals.disables) {
    if (!builtinPlugins.has(name)) {
      issues.push({
        line,
        message: `There is no built-in plugin ${JSON.stringify(name)} to disable. The built-in plugins are ${[...builtinPlugins.keys()].join(", ")}; to turn off a plugin you import, remove its import line.`,
      });
    }
  }
  if (!imports) {
    issues.push(
      ...requiredDisableIssues(journals.disables, builtins),
      ...guardedDisableIssues(journals.disables, builtins),
    );
  }
  for (const [name, keyLines] of journals.optionLines) {
    const [line = 0] = keyLines.values();
    const builtin = builtinPlugins.get(name);
    if (builtin?.options?.journalOnly === true) {
      issues.push({ line, message: journalOnlyMessage(name) });
    } else if (builtin !== undefined && !disabled.has(name)) {
      issues.push(...loadedOptionIssues(builtin, keyLines));
    } else if (!imports) {
      issues.push({ line, message: notLoadedMessage(name) });
    }
  }
  for (const [code, line] of journals.ruleLines) {
    const owner = code.includes("/") ? code.slice(0, code.indexOf("/")) : "";
    // An import may declare a rule under its own name, or under a built-in's it replaces.
    const importMayOwn =
      imports &&
      owner !== "" &&
      mayNameAPlugin(owner) &&
      (!builtinPlugins.has(owner) || disabled.has(owner));
    const issue = importMayOwn
      ? undefined
      : ruleLineIssue(composable(builtins), code, settingOf(journals, code));
    if (issue !== undefined) {
      issues.push({ line, ...issue });
    }
  }
  return issues;
}

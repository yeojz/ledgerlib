import type { FrontmatterSpanIssue, FrontmatterRead } from "../frontmatter/frontmatter.js";
import { frontmatterRules } from "../frontmatter/frontmatter-rules.js";
import { kebabCase, reservedNames } from "../plugin/plugin-names.js";
import { compareStrictness } from "../plugin/severity.js";
import type { RuleSetting } from "../plugin/types.js";

export type RuleResolution = {
  /** Settings stricter than the configured severity, by rule code. */
  readonly overrides: ReadonlyMap<string, RuleSetting>;
  readonly issues: readonly FrontmatterSpanIssue[];
};

function missingPluginMessage(name: string): string {
  const base = `This journal uses the plugin ${JSON.stringify(name)}, which the config did not load.`;
  if (reservedNames.includes(name) || !kebabCase.test(name)) {
    return `${base} ${JSON.stringify(name)} cannot name a plugin because it is reserved or not a valid plugin name; remove the lines that name it from this journal's frontmatter.`;
  }
  return `${base} Load ${JSON.stringify(name)} in the config, or remove the lines that name it from this journal's frontmatter.`;
}

/** `configuredSetting` returns the severity the config gives a rule, or undefined for a code no loaded plugin declares. */
export function resolveRules(
  read: FrontmatterRead,
  loadedPlugins: ReadonlySet<string>,
  configuredSetting: (code: string) => RuleSetting | undefined,
): RuleResolution {
  const overrides = new Map<string, RuleSetting>();
  const issues: FrontmatterSpanIssue[] = [];
  const { places } = read;
  for (const name of Object.keys(read.frontmatter.plugins)) {
    const span = places.plugins.get(name);
    if (!loadedPlugins.has(name) && span !== undefined) {
      issues.push({
        code: "core/frontmatter-missing-plugin",
        message: missingPluginMessage(name),
        span,
      });
    }
  }
  for (const [code, requested] of Object.entries(read.frontmatter.rules)) {
    const blockSpan = places.rules.get(code);
    if (blockSpan === undefined) {
      continue;
    }
    if (Object.hasOwn(frontmatterRules, code)) {
      issues.push({
        code: "core/frontmatter-unknown-rule",
        message: `This journal sets the rule ${JSON.stringify(code)}, but a journal cannot set the severity of the diagnostics about its own ledgerlib lines. Remove the line; the config can set it.`,
        span: blockSpan,
      });
      continue;
    }
    const configured = configuredSetting(code);
    if (configured === undefined) {
      const owner = code.split("/")[0] ?? "";
      if (Object.hasOwn(read.frontmatter.plugins, owner) && !loadedPlugins.has(owner)) {
        continue;
      }
      issues.push({
        code: "core/frontmatter-unknown-rule",
        message: `This journal sets the rule ${JSON.stringify(code)}, but no loaded plugin declares it. Check the spelling of the code, or load the plugin that declares it.`,
        span: blockSpan,
      });
      continue;
    }
    const comparison = compareStrictness(requested, configured);
    if (comparison === "stricter") {
      overrides.set(code, requested);
    } else if (comparison === "looser") {
      issues.push({
        code: "core/frontmatter-loosened-rule",
        message: `This journal sets the rule ${JSON.stringify(code)} to "${requested}", which is looser than the "${configured}" the config sets, so "${configured}" stays. Remove the line, or ask whoever chooses the config to relax the rule.`,
        span: blockSpan,
      });
    }
  }
  return { overrides, issues };
}

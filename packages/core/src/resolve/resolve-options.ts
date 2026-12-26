import type { Frontmatter } from "../frontmatter/frontmatter.js";
import type { PluginOptionsByName } from "../plugin/types.js";

export type OptionsSource = "config" | "frontmatter" | "none";

export type ResolvedOptions = {
  readonly source: OptionsSource;
  readonly options: Readonly<Record<string, unknown>>;
};

function ownEntry<V>(record: Readonly<Record<string, V>> | undefined, key: string): V | undefined {
  if (record === undefined || !Object.hasOwn(record, key)) {
    return undefined;
  }
  return record[key];
}

// The caller outranks the journal, and its entry for a plugin wins whole: keys are never merged.
export function resolveOptions(
  pluginName: string,
  configured: PluginOptionsByName | undefined,
  frontmatter: Frontmatter,
): ResolvedOptions {
  const fromConfig = ownEntry(configured, pluginName);
  if (fromConfig !== undefined) {
    return { source: "config", options: fromConfig };
  }
  const fromFrontmatter = ownEntry(frontmatter.plugins, pluginName);
  if (fromFrontmatter !== undefined) {
    return { source: "frontmatter", options: fromFrontmatter };
  }
  return { source: "none", options: Object.freeze({}) };
}

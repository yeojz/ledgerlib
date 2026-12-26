import { brand } from "../one-copy.js";
import type { Plugin, PluginDefinition } from "./types.js";

/** The plugin a definition describes, with this copy's brand, so another copy's host can refuse it. */
export function definePlugin(definition: PluginDefinition): Plugin {
  return brand({
    ...definition,
    requires: definition.requires ?? [],
    directives: definition.directives ?? {},
    rules: definition.rules ?? {},
    reports: definition.reports ?? {},
  });
}

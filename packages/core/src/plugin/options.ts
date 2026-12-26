import type { OptionsContext, OptionsDefinition, ServiceKey } from "./types.js";

/**
 * Where a plugin's options may be set. `journalOnly` options describe one journal, so only its
 * frontmatter sets them and the host refuses a config that does. `configOnly` options loosen a
 * journal's own rules, which a journal may not do itself, so only the config sets them
 * and the host refuses a journal's option line for the plugin with a warning.
 */
export type OptionsScope = {
  readonly journalOnly?: boolean;
  readonly configOnly?: boolean;
};

/** `names` lists the option keys the plugin reads; the host hands `read` only those and reports every other key itself. `read` validates the declared options, reporting issues through `context.diagnose`, and returns them typed; the host provides the result under `key` for the journal. */
export function defineOptions<T>(
  key: ServiceKey<T>,
  names: readonly string[],
  read: (options: Readonly<Record<string, unknown>>, context: OptionsContext) => T,
  scope?: OptionsScope,
): OptionsDefinition {
  if (scope?.journalOnly === true && scope.configOnly === true) {
    throw new Error("Options cannot be both journal-only and config-only");
  }
  return {
    names,
    ...(scope?.journalOnly === true ? { journalOnly: true } : {}),
    ...(scope?.configOnly === true ? { configOnly: true } : {}),
    apply: (options, context) => {
      const value = read(options, context);
      return { value, store: (write) => write(key, value) };
    },
  };
}

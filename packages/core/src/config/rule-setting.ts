import type { RuleSetting } from "../plugin/types.js";

/** Whether `value` is a rule severity a config or a journal may set: `error`, `warning` or `off`. */
export function isRuleSetting(value: unknown): value is RuleSetting {
  return value === "error" || value === "warning" || value === "off";
}

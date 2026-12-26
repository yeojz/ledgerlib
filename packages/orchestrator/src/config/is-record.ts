import type { RuleSetting } from "@ledgerlib/core";

/** Whether `value` is a JSON object, as a config file's sections and entries must be. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether `value` is a rule severity a config may set, or `off`. */
export function isRuleSetting(value: unknown): value is RuleSetting {
  return value === "error" || value === "warning" || value === "off";
}

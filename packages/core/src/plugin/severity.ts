import type { RuleSetting } from "./types.js";

const strictness: Readonly<Record<RuleSetting, number>> = { off: 0, warning: 1, error: 2 };

/** Compares the requested setting with the configured one: off < warning < error. */
export function compareStrictness(
  requested: RuleSetting,
  configured: RuleSetting,
): "stricter" | "equal" | "looser" {
  const difference = strictness[requested] - strictness[configured];
  if (difference === 0) {
    return "equal";
  }
  return difference > 0 ? "stricter" : "looser";
}

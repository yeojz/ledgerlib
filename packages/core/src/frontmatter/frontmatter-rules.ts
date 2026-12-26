import type { RuleSetting } from "../plugin/types.js";

/** The code of each diagnostic the host emits about frontmatter. */
export type FrontmatterCode =
  | "core/frontmatter-unknown-keyword"
  | "core/frontmatter-invalid-line"
  | "core/frontmatter-invalid-value"
  | "core/frontmatter-late-line"
  | "core/frontmatter-indented-line"
  | "core/frontmatter-conflict"
  | "core/frontmatter-repeated"
  | "core/frontmatter-near-miss"
  | "core/frontmatter-missing-plugin"
  | "core/frontmatter-unknown-rule"
  | "core/frontmatter-loosened-rule"
  | "core/frontmatter-replaced-option"
  | "core/frontmatter-config-only-option";

/** Default severity of each diagnostic the host emits about frontmatter. */
export const frontmatterRules = {
  "core/frontmatter-unknown-keyword": "error",
  "core/frontmatter-invalid-line": "error",
  "core/frontmatter-invalid-value": "error",
  "core/frontmatter-late-line": "error",
  "core/frontmatter-indented-line": "error",
  "core/frontmatter-conflict": "error",
  "core/frontmatter-repeated": "warning",
  "core/frontmatter-near-miss": "warning",
  "core/frontmatter-missing-plugin": "error",
  "core/frontmatter-unknown-rule": "error",
  "core/frontmatter-loosened-rule": "warning",
  "core/frontmatter-replaced-option": "warning",
  "core/frontmatter-config-only-option": "warning",
} as const satisfies Readonly<Record<FrontmatterCode, RuleSetting>>;

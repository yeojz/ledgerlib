import { createHost, HostConfigError, type Host } from "@ledgerlib/core";
import { copiesRefusalOf } from "./core-copies.js";
import { includeRules } from "./include/include-rules.js";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { requestIssue, type RequestIssue } from "./issues.js";
import type { ConfigSource, LoadedConfig } from "./types.js";

/** What a config issue is about: the config file, or the built-in config. */
export function configSubjectOf(source: ConfigSource): string {
  return source.kind === "file" ? source.path : "the built-in config";
}

export function configRequestIssues(
  source: ConfigSource,
  messages: readonly string[],
  code: "config/invalid" | "config/guarded-rule" | "config/missing-plugin" = "config/invalid",
): readonly RequestIssue[] {
  return messages.map((message) =>
    requestIssue({ code, subject: configSubjectOf(source), message }),
  );
}

export function createConfiguredHost(loaded: LoadedConfig): Attempt<Host> {
  try {
    return succeeded(createHost(loaded.config, { hostRules: includeRules }));
  } catch (error) {
    if (error instanceof HostConfigError) {
      const lowered = new Set(error.lowered);
      return failed(
        error.issues.flatMap((message) =>
          configRequestIssues(
            loaded.source,
            [message],
            lowered.has(message) ? "config/guarded-rule" : "config/invalid",
          ),
        ),
      );
    }
    const refusal = copiesRefusalOf(error);
    if (refusal !== undefined) {
      return failed(configRequestIssues(loaded.source, [refusal]));
    }
    throw error;
  }
}

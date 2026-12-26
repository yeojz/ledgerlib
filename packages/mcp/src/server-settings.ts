import type { McpSettings } from "@ledgerlib/orchestrator/internal";

export type ServerSettings = {
  readonly timeoutSeconds: number;
  readonly extensions: readonly string[];
};

const defaultTimeoutSeconds = 30;
const defaultExtensions: readonly string[] = [".journal", ".ledger"];

/** The server's settings: what the config file's `set mcp` lines set, and the defaults for the rest. */
export function serverSettings(mcp: McpSettings): ServerSettings {
  return {
    timeoutSeconds: mcp.timeout ?? defaultTimeoutSeconds,
    extensions: mcp.extensions ?? defaultExtensions,
  };
}

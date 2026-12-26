import type { Host } from "@ledgerlib/core";
import { isJournalStoreError, type JournalSource } from "@ledgerlib/store";
import type { Attempt } from "./outcome.js";
import { requestIssue, type RequestIssue } from "./issues.js";
import type {
  ConfigRow,
  ConfigSource,
  Response,
  JournalAddressRow,
  ListingCommand,
  LoadedConfig,
  PluginRow,
  RuleRow,
} from "./types.js";

const unlistableMessage =
  "The journals cannot be listed. Check that the journal store can be read, then try again.";

/** A listing answers as a response with rows and no text; `ok` only when nothing stopped it. */
function listing(
  command: ListingCommand,
  rows: NonNullable<Response["rows"]>,
  issues: readonly RequestIssue[],
): Response {
  return { ok: issues.length === 0, command, rows, diagnostics: issues, journals: [] };
}

export async function listJournalAddresses(store: JournalSource): Promise<Response> {
  try {
    const addresses = await store.list();
    const rows = addresses.map((address): JournalAddressRow => ({
      kind: "journal-address",
      address,
    }));
    return listing("journal_addresses", rows, []);
  } catch (error) {
    // Listing names no journal, so whatever the store says, the store failed.
    const message = isJournalStoreError(error) ? error.message : unlistableMessage;
    return listing(
      "journal_addresses",
      [],
      [requestIssue({ code: "store/failed", subject: "the journal store", message })],
    );
  }
}

/** Every rule the plugins and the orchestrator declared, as the host indexes them, plugins' first; `plugin` is the owner, which is `include` for the orchestrator's include rules. */
function ruleRowsOf(host: Host, loaded: LoadedConfig): readonly RuleRow[] {
  const configured = loaded.config.rules ?? {};
  return host.rules.map(({ code, owner, description, severity }): RuleRow => {
    const setting = Object.hasOwn(configured, code) ? configured[code] : undefined;
    return { kind: "rule", code, plugin: owner, description, severity: setting ?? severity };
  });
}

export function listRules(hosted: Attempt<Host>, loaded: LoadedConfig): Response {
  return hosted.ok
    ? listing("rules", ruleRowsOf(hosted.value, loaded), [])
    : listing("rules", [], hosted.failure);
}

export function configRowOf(source: ConfigSource): ConfigRow {
  return source.kind === "file"
    ? { kind: "config", origin: "file", path: source.path }
    : { kind: "config", origin: "built-in" };
}

export function listPlugins(hosted: Attempt<Host>, loaded: LoadedConfig): Response {
  const config = configRowOf(loaded.source);
  if (!hosted.ok) {
    return listing("plugins", [config], hosted.failure);
  }
  const plugins = hosted.value.plugins.map((plugin): PluginRow => ({
    kind: "plugin",
    name: plugin.name,
    reports: Object.keys(plugin.reports),
  }));
  return listing("plugins", [config, ...plugins], []);
}

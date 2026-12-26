import {
  createOrchestrator,
  type RequestIssue,
  type ReadOrchestrator,
} from "@ledgerlib/orchestrator";
import { requestIssue } from "@ledgerlib/orchestrator/internal";
import { ConfigError, loadConfig } from "@ledgerlib/fs-node/internal";
import type { CliIo } from "./cli-io.js";
import { createCliStore } from "./cli-store.js";
import { readingOnce } from "./read-once.js";

export { journalVersionOf } from "./cli-store.js";

export type LoadedOrchestrator =
  | { readonly ok: true; readonly orchestrator: ReadOrchestrator }
  | { readonly ok: false; readonly issues: readonly RequestIssue[] };

/** A config that cannot be loaded comes back as issues, as the orchestrator would report them. `named` are the addresses of the journals named on the command line, which bound the store's space. */
export async function loadOrchestrator({
  configPath,
  io,
  named,
}: {
  configPath: string | undefined;
  io: CliIo;
  named: readonly string[];
}): Promise<LoadedOrchestrator> {
  try {
    const config = await loadConfig(configPath, io.cwd(), io);
    // One command reads its journals once, however many requests it makes, as a register printed
    // a page at a time makes one a page.
    const orchestrator = createOrchestrator({
      store: readingOnce(createCliStore({ io, named })),
      config,
      now: io.now,
    });
    return { ok: true, orchestrator };
  } catch (error) {
    if (error instanceof ConfigError) {
      return {
        ok: false,
        issues: error.issues.map(({ code, message }) =>
          requestIssue({ code, subject: error.path, message }),
        ),
      };
    }
    throw error;
  }
}

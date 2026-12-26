import { randomUUID } from "node:crypto";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createFileStore } from "@ledgerlib/fs-node";
import { ConfigError, createNodeConfigIo, loadNamedConfig } from "@ledgerlib/fs-node/internal";
import { serveCalls } from "./serve-calls.js";
import type { WorkerData, WorkerStartMessage } from "./worker-messages.js";

if (isMainThread || parentPort === null) {
  throw new Error("orchestrator-thread.js runs only as a worker thread started by ledgerlib-mcp.");
}
const port = parentPort;
const { folder, configPath, extensions }: WorkerData = workerData;

function post(message: WorkerStartMessage): void {
  port.postMessage(message);
}

try {
  // The server reads only a file it was given, so a file near the folder never applies unseen.
  const config =
    configPath === null
      ? builtinConfig
      : await loadNamedConfig(configPath, folder, createNodeConfigIo());
  const orchestrator = createOrchestrator({
    store: createFileStore(folder, extensions),
    config,
    now: () => new Date(),
    newUuid: () => randomUUID(),
  });
  post({ kind: "ready" });
  serveCalls(port, orchestrator);
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  post({ kind: "failed", path: error.path, issues: error.issues });
}

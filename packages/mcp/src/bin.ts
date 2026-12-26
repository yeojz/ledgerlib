#!/usr/bin/env node
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { ConfigError, createNodeConfigIo, loadNamedConfigFile } from "@ledgerlib/fs-node/internal";
import { fileStoreWordingOf } from "./file-store-wording.js";
import { parseArguments, usageText } from "./parse-arguments.js";
import { serverSettings, type ServerSettings } from "./server-settings.js";
import { startOrchestratorThread } from "./start-orchestrator-thread.js";
import { startServer } from "./start-server.js";
import { version, versionText } from "./version.js";
import { createWorkerOrchestrator } from "./worker-orchestrator.js";
import type { WorkerData } from "./worker-messages.js";

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function reportOnStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

function startTimer(run: () => void, milliseconds: number): () => void {
  const timer = setTimeout(run, milliseconds);
  return () => {
    clearTimeout(timer);
  };
}

// The worker reads the plugin, option and rule lines itself, so the server can start a new worker without this thread.
function readSettings(configPath: string | null): ServerSettings {
  if (configPath === null) {
    return serverSettings({});
  }
  return serverSettings(loadNamedConfigFile(configPath, process.cwd(), createNodeConfigIo()).mcp);
}

async function main(): Promise<number> {
  const parsed = parseArguments(process.argv.slice(2), { isDirectory });
  if (parsed.kind === "help") {
    process.stdout.write(usageText);
    return 0;
  }
  if (parsed.kind === "version") {
    process.stdout.write(versionText);
    return 0;
  }
  if (parsed.kind === "usage") {
    process.stderr.write(`${parsed.message}\n\n${usageText}`);
    return 2;
  }
  let settings: ServerSettings;
  try {
    settings = readSettings(parsed.configPath);
  } catch (error) {
    if (!(error instanceof ConfigError)) {
      throw error;
    }
    for (const issue of error.issues) {
      reportOnStderr(`${error.path}: error: ${issue.message}`);
    }
    return 1;
  }
  const workerData: WorkerData = {
    folder: resolve(parsed.folder),
    configPath: parsed.configPath === null ? null : resolve(parsed.configPath),
    extensions: settings.extensions,
  };
  const workerScript = new URL("./orchestrator-thread.js", import.meta.url);
  // The worker loads the orchestrator while this thread loads the server's code and the MCP SDK; the
  // worker's startup deadline is counted from its start.
  return startServer({
    createWorkerOrchestrator: () =>
      createWorkerOrchestrator(
        () => startOrchestratorThread(workerScript, workerData, process.stderr),
        reportOnStderr,
        { timeoutSeconds: settings.timeoutSeconds, startTimer },
      ),
    timeoutSeconds: settings.timeoutSeconds,
    startTimer,
    loadRunServer: async () => (await import("./run-server.js")).runServer,
    serve: {
      version,
      wording: fileStoreWordingOf(settings.extensions),
      stdin: process.stdin,
      stdout: process.stdout,
      report: reportOnStderr,
    },
  });
}

process.exitCode = await main();

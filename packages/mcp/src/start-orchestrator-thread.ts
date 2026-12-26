import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { Writable } from "node:stream";
import type { WorkerData } from "./worker-messages.js";

/** Plugin code runs in the worker and may print, so its standard output goes to `errors`, because the server's own standard output carries the protocol alone. */
export function startOrchestratorThread(
  script: URL,
  workerData: WorkerData,
  errors: Writable,
): Worker {
  const worker = new Worker(fileURLToPath(script), { workerData, stdout: true });
  worker.stdout.pipe(errors, { end: false });
  return worker;
}

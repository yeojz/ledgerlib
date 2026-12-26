import type { Readable, Writable } from "node:stream";
import type { StoreWording } from "./store-wording.js";
import type { StartOutcome, WorkerOrchestrator } from "./worker-orchestrator.js";

/** How the first worker's start ended: as the worker said, or at the deadline. */
export type FirstStart = StartOutcome | { readonly kind: "deadline" };

export type ServerRun = {
  readonly workerOrchestrator: WorkerOrchestrator;
  readonly timeoutSeconds: number;
  /** How the first worker's start ended, raced against its deadline from the turn it was started. */
  readonly firstStart: Promise<FirstStart>;
  readonly version: string;
  /** The attached store's own words for its addresses, told to an agent. */
  readonly wording: StoreWording;
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly report: (line: string) => void;
};

type StartTimer = (run: () => void, milliseconds: number) => () => void;

/**
 * Races the first worker's start against `timeoutSeconds`, counted from this call, so it is made in
 * the turn the worker is started. The deadline is not lengthened: a ready message that arrived
 * before it is read first, even when this thread could not run until after it.
 */
export function startWithinDeadline(
  workerOrchestrator: WorkerOrchestrator,
  timeoutSeconds: number,
  startTimer: StartTimer,
): Promise<FirstStart> {
  return new Promise((resolve) => {
    const stopTimer = startTimer(() => {
      // Decided after this turn's messages are read: when this thread was busy past the deadline,
      // a ready message the worker sent in time is already waiting, and it wins.
      setImmediate(() => {
        resolve({ kind: "deadline" });
      });
    }, timeoutSeconds * 1000);
    void workerOrchestrator.firstStart.then((outcome) => {
      stopTimer();
      resolve(outcome);
    });
  });
}

export type ServerStart = {
  /** Starts the first worker; its startup deadline begins in the same turn. */
  readonly createWorkerOrchestrator: () => WorkerOrchestrator;
  readonly timeoutSeconds: number;
  /** Runs `run` once after `milliseconds` unless the returned function is called first. */
  readonly startTimer: StartTimer;
  /** Loads the server's code, which brings the MCP SDK, after the worker has started, so the two load at once. */
  readonly loadRunServer: () => Promise<(run: ServerRun) => Promise<number>>;
  readonly serve: Omit<ServerRun, "workerOrchestrator" | "firstStart" | "timeoutSeconds">;
};

/**
 * Starts the worker and its startup deadline, then loads and runs the server. Resolves with the exit
 * code; a server whose code cannot be loaded ends the worker and rejects with why.
 */
export async function startServer(start: ServerStart): Promise<number> {
  const workerOrchestrator = start.createWorkerOrchestrator();
  const firstStart = startWithinDeadline(
    workerOrchestrator,
    start.timeoutSeconds,
    start.startTimer,
  );
  let runServer: (run: ServerRun) => Promise<number>;
  try {
    runServer = await start.loadRunServer();
  } catch (error) {
    await workerOrchestrator.close();
    throw error;
  }
  return runServer({
    ...start.serve,
    workerOrchestrator,
    firstStart,
    timeoutSeconds: start.timeoutSeconds,
  });
}

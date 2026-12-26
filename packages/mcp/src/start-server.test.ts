import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runServer } from "./run-server.js";
import { startServer } from "./start-server.js";
import { createWorkerOrchestrator, type OrchestratorThread } from "./worker-orchestrator.js";
import type { OrchestratorCallMessage } from "./worker-messages.js";

class FakeWorker extends EventEmitter implements OrchestratorThread {
  readonly posted: OrchestratorCallMessage[] = [];
  terminated = false;

  postMessage(message: OrchestratorCallMessage): void {
    this.posted.push(message);
  }

  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(0);
  }
}

type Loader = () => Promise<typeof runServer>;

function setup(loadRunServer: Loader) {
  const events: string[] = [];
  const workers: FakeWorker[] = [];
  const lines: string[] = [];
  const startupDeadlines: (() => void)[] = [];
  const stdin = new PassThrough();
  const exitCode = startServer({
    createWorkerOrchestrator: () => {
      const workerOrchestrator = createWorkerOrchestrator(
        () => {
          events.push("worker started");
          const worker = new FakeWorker();
          workers.push(worker);
          return worker;
        },
        (line) => {
          lines.push(line);
        },
        { timeoutSeconds: 30, startTimer: () => () => undefined },
      );
      return workerOrchestrator;
    },
    timeoutSeconds: 30,
    startTimer: (run) => {
      events.push("deadline started");
      startupDeadlines.push(run);
      return () => {
        events.push("deadline stopped");
      };
    },
    loadRunServer: () => {
      events.push("server code loading");
      return loadRunServer();
    },
    serve: {
      version: "0.0.0",
      wording: {
        address: "An address such as example.journal.",
        listing: "The example journals.",
        creates: "A write creates an example journal.",
      },
      stdin,
      stdout: new PassThrough(),
      report: (line) => {
        lines.push(line);
      },
    },
  });
  return { events, workers, lines, startupDeadlines, stdin, exitCode };
}

function later<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (e: Error) => void;
} {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  return { promise, resolve, reject };
}

describe("startServer", () => {
  it("starts the startup deadline in the turn the worker starts, before the server's code loads", async () => {
    const { events, workers, stdin, exitCode } = setup(() => Promise.resolve(runServer));
    expect(events).toEqual(["worker started", "deadline started", "server code loading"]);
    workers[0]?.emit("message", { kind: "ready" });
    stdin.end();
    await expect(exitCode).resolves.toBe(0);
    expect(events).toContain("deadline stopped");
  });

  it("stops at the deadline counted from the worker's start, while the server's code is still loading", async () => {
    const loading = later<typeof runServer>();
    const { workers, lines, startupDeadlines, exitCode } = setup(() => loading.promise);
    expect(startupDeadlines).toHaveLength(1);
    startupDeadlines[0]?.();
    loading.resolve(runServer);
    await expect(exitCode).resolves.toBe(1);
    expect(workers[0]?.terminated).toBe(true);
    expect(lines).toEqual([
      "ledgerlib-mcp: the worker did not start within 30 seconds. Check the plugins the import lines of the config file load.",
    ]);
  });

  it("lets a ready message already waiting win over a deadline that fires in the same turn", async () => {
    // After a stall of this thread, the deadline's timer and the worker's ready message are both
    // due: the timer runs first, and the message is read later in the same turn of the loop.
    const { workers, lines, startupDeadlines, stdin, exitCode } = setup(() =>
      Promise.resolve(runServer),
    );
    startupDeadlines[0]?.();
    workers[0]?.emit("message", { kind: "ready" });
    stdin.end();
    await expect(exitCode).resolves.toBe(0);
    expect(lines).toEqual([]);
  });

  it("serves once a worker that became ready while the server's code loaded is found ready", async () => {
    const loading = later<typeof runServer>();
    const { events, workers, stdin, exitCode } = setup(() => loading.promise);
    workers[0]?.emit("message", { kind: "ready" });
    await Promise.resolve();
    expect(events).toContain("deadline stopped");
    loading.resolve(runServer);
    stdin.end();
    await expect(exitCode).resolves.toBe(0);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("ends the worker and fails when the server's code cannot be loaded", async () => {
    const loading = later<typeof runServer>();
    const { workers, exitCode } = setup(() => loading.promise);
    loading.reject(new Error("Cannot find package '@modelcontextprotocol/server'"));
    await expect(exitCode).rejects.toThrow("Cannot find package '@modelcontextprotocol/server'");
    expect(workers[0]?.terminated).toBe(true);
  });
});

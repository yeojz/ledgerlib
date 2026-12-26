import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { Response } from "@ledgerlib/orchestrator";
import { runServer } from "./run-server.js";
import { startWithinDeadline } from "./start-server.js";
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

const balanceResponse: Response = {
  ok: true,
  command: "balance",
  output: "100 ACME Assets:Brokerage\n",
  diagnostics: [],
  journals: [],
};

function setup() {
  const workers: FakeWorker[] = [];
  const lines: string[] = [];
  const deadlines: (() => void)[] = [];
  const stoppedTimers: number[] = [];
  const workerOrchestrator = createWorkerOrchestrator(
    () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    (line) => {
      lines.push(line);
    },
    {
      timeoutSeconds: 30,
      startTimer: (run) => {
        deadlines.push(run);
        return () => undefined;
      },
    },
  );
  const startupDeadlines: (() => void)[] = [];
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let output = "";
  stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const exitCode = runServer({
    workerOrchestrator,
    timeoutSeconds: 30,
    wording: {
      address: "An address such as example.journal.",
      listing: "The example journals.",
      creates: "A write creates an example journal.",
    },
    firstStart: startWithinDeadline(workerOrchestrator, 30, (run) => {
      startupDeadlines.push(run);
      return () => {
        stoppedTimers.push(startupDeadlines.length);
      };
    }),
    version: "0.0.0",
    stdin,
    stdout,
    report: (line) => {
      lines.push(line);
    },
  });
  return {
    workers,
    lines,
    deadlines,
    startupDeadlines,
    stoppedTimers,
    stdin,
    exitCode,
    output: () => output,
  };
}

function messageLine(message: Record<string, unknown>): string {
  return `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`;
}

function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

describe("runServer", () => {
  it("does not start and exits 1 when the first worker cannot load the configuration", async () => {
    const { workers, lines, exitCode } = setup();
    workers[0]?.emit("message", {
      kind: "failed",
      path: "ledgerlib.json",
      issues: [{ code: "config/invalid", message: "Bad." }],
    });
    await expect(exitCode).resolves.toBe(1);
    expect(lines).toEqual([
      "ledgerlib.json: error: Bad.",
      "ledgerlib-mcp: not starting because the worker did not become ready.",
    ]);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("does not start and exits 1 when the first worker dies before it is ready", async () => {
    const { workers, lines, exitCode } = setup();
    workers[0]?.emit("exit", 3);
    await expect(exitCode).resolves.toBe(1);
    expect(lines.at(-1)).toBe(
      "ledgerlib-mcp: not starting because the worker did not become ready.",
    );
  });

  it("terminates a worker that never becomes ready once the startup deadline passes, and exits 1", async () => {
    const { workers, lines, startupDeadlines, exitCode } = setup();
    expect(startupDeadlines).toHaveLength(1);
    startupDeadlines[0]?.();
    await expect(exitCode).resolves.toBe(1);
    expect(workers[0]?.terminated).toBe(true);
    expect(lines).toEqual([
      "ledgerlib-mcp: the worker did not start within 30 seconds. Check the plugins the import lines of the config file load.",
    ]);
  });

  it("stops the startup timer when the worker becomes ready", async () => {
    const { workers, stoppedTimers, stdin, exitCode } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    await tick();
    expect(stoppedTimers).toEqual([1]);
    stdin.end();
    await expect(exitCode).resolves.toBe(0);
  });

  it("answers a call still in flight when standard input closes, then ends", async () => {
    const { workers, stdin, exitCode, output } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    await tick();
    stdin.write(
      messageLine({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test-client", version: "0.0.0" },
        },
      }),
    );
    stdin.write(messageLine({ method: "notifications/initialized" }));
    stdin.write(
      messageLine({
        id: 2,
        method: "tools/call",
        params: {
          name: "balance",
          arguments: { journals: [{ name: "main", address: "main.journal" }] },
        },
      }),
    );
    stdin.end();
    await tick();
    expect(workers[0]?.posted).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(false);
    workers[0]?.emit("message", { id: 1, answer: balanceResponse });
    await expect(exitCode).resolves.toBe(0);
    const replies = output()
      .split("\n")
      .filter((text) => text !== "")
      .map((text) => JSON.parse(text) as { id?: number; result?: { structuredContent?: unknown } });
    expect(replies.find((reply) => reply.id === 2)?.result?.structuredContent).toEqual(
      balanceResponse,
    );
    expect(workers[0]?.terminated).toBe(true);
  });

  it("logs on the server's log when it answers request/answer-too-long", async () => {
    const { workers, lines, stdin, exitCode, output } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    await tick();
    stdin.write(
      messageLine({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test-client", version: "0.0.0" },
        },
      }),
    );
    stdin.write(messageLine({ method: "notifications/initialized" }));
    stdin.write(
      messageLine({
        id: 2,
        method: "tools/call",
        params: {
          name: "register",
          arguments: { journals: [{ name: "main", address: "main.journal" }] },
        },
      }),
    );
    stdin.end();
    await tick();
    // An answer JSON cannot write because its text would be longer than the longest string.
    const tooLong = {
      toJSON(): never {
        throw new RangeError("Invalid string length");
      },
    };
    workers[0]?.emit("message", {
      id: 1,
      answer: { ...balanceResponse, command: "register", rows: [tooLong] },
    });
    await expect(exitCode).resolves.toBe(0);
    expect(output()).toContain("request/answer-too-long");
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to register was too long to send, so the server answered request/answer-too-long instead.",
    ]);
  });

  it("ends at once when standard input closes with nothing in flight", async () => {
    const { workers, stdin, exitCode } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    stdin.end();
    await expect(exitCode).resolves.toBe(0);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("ends within the deadline when standard input closes while a call is stuck", async () => {
    const { workers, lines, deadlines, stdin, exitCode, output } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    await tick();
    stdin.write(
      messageLine({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test-client", version: "0.0.0" },
        },
      }),
    );
    stdin.write(messageLine({ method: "notifications/initialized" }));
    stdin.write(
      messageLine({
        id: 2,
        method: "tools/call",
        params: {
          name: "register",
          arguments: { journals: [{ name: "main", address: "main.journal" }] },
        },
      }),
    );
    stdin.end();
    await tick();
    let ended = false;
    void exitCode.then(() => {
      ended = true;
    });
    await tick();
    expect(ended).toBe(false);
    expect(workers[0]?.terminated).toBe(false);
    deadlines[0]?.();
    await expect(exitCode).resolves.toBe(0);
    expect(workers[0]?.terminated).toBe(true);
    expect(lines).toContain(
      "ledgerlib-mcp: stopped the worker because a request took longer than 30 seconds. The next request starts a new one.",
    );
    const reply = output()
      .split("\n")
      .filter((text) => text !== "")
      .map((text) => JSON.parse(text) as { id?: number; result?: { content?: unknown } })
      .find((message) => message.id === 2);
    expect(JSON.stringify(reply?.result?.content)).toContain("took longer than 30 seconds");
  });
});

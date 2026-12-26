import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { type Orchestrator, type Response } from "@ledgerlib/orchestrator";
import { writeCommandOf } from "@ledgerlib/orchestrator/internal";
import type { WriteMethod } from "@ledgerlib/orchestrator";
import { createWorkerOrchestrator, type OrchestratorThread } from "./worker-orchestrator.js";
import type {
  OrchestratorAnswer,
  OrchestratorCallMessage,
  OrchestratorMethod,
} from "./worker-messages.js";
import { expectOkAsDiagnosticsSay } from "../../orchestrator/test-support/response-ok.js";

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

  answer(id: number, answer: Response): void {
    this.emit("message", { id, answer });
  }
}

function response(command: Response["command"], output: string): Response {
  return { ok: true, command, output, diagnostics: [], journals: [] };
}

/** A call the server answered without the worker's answer, as a response with one server issue holding `message`. */
function stoppedWith(code: string, message: string) {
  return {
    ok: false,
    diagnostics: [
      { on: "request", kind: "server", code, message: expect.stringContaining(message) },
    ],
    // Every request here names main.journal, which a stopped call lists unread.
    journals: [{ name: "main", address: "main.journal" }],
  };
}

function listing(command: Response["command"], rows: NonNullable<Response["rows"]>): Response {
  return { ok: true, command, rows, diagnostics: [], journals: [] };
}

const request = { journals: [{ name: "main", address: "main.journal" }] } as const;

const exampleTransaction = {
  date: "2026-01-05",
  payee: "Example Grocer",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "50.00", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
} as const;

const writeRequests = {
  appendTransaction: { ...request, transaction: exampleTransaction },
  replaceTransaction: {
    ...request,
    uuid: "00000000-0000-4000-8000-000000000001",
    transaction: exampleTransaction,
  },
  declareAccount: { ...request, account: "Assets:Bank:Checking" },
  declareCommodity: { ...request, commodity: "USD" },
  assignUuids: request,
} as const satisfies Record<WriteMethod, unknown>;

type ProxiedCase = {
  readonly invoke: (orchestrator: Orchestrator) => Promise<unknown>;
  readonly request: unknown;
  readonly answer: OrchestratorAnswer;
  /** An answer of another kind than the method's own. */
  readonly stray: OrchestratorAnswer;
};

const strayResponse = response("validate", "stray\n");

const proxied = {
  validate: {
    invoke: (orchestrator) => orchestrator.validate(request),
    request,
    answer: response("validate", "v\n"),
    stray: response("balance", "stray\n"),
  },
  balance: {
    invoke: (orchestrator) => orchestrator.balance(request),
    request,
    answer: response("balance", "b\n"),
    stray: strayResponse,
  },
  register: {
    invoke: (orchestrator) => orchestrator.register(request),
    request,
    answer: response("register", "r\n"),
    stray: strayResponse,
  },
  budget: {
    invoke: (orchestrator) => orchestrator.budget(request),
    request,
    answer: response("budget", "b\n"),
    stray: strayResponse,
  },
  lots: {
    invoke: (orchestrator) => orchestrator.lots(request),
    request,
    answer: response("lots", "l\n"),
    stray: strayResponse,
  },
  instruments: {
    invoke: (orchestrator) => orchestrator.instruments(request),
    request,
    answer: response("instruments", "i\n"),
    stray: strayResponse,
  },
  transactions: {
    invoke: (orchestrator) => orchestrator.transactions(request),
    request,
    answer: response("transactions", "[]"),
    stray: strayResponse,
  },
  print: {
    invoke: (orchestrator) => orchestrator.print(request),
    request,
    answer: response("print", "p\n"),
    stray: strayResponse,
  },
  rules: {
    invoke: (orchestrator) => orchestrator.rules(),
    request: null,
    answer: listing("rules", []),
    stray: strayResponse,
  },
  plugins: {
    invoke: (orchestrator) => orchestrator.plugins(),
    request: null,
    answer: listing("plugins", [{ kind: "config", origin: "built-in" }]),
    stray: strayResponse,
  },
  journalAddresses: {
    invoke: (orchestrator) => orchestrator.journalAddresses(),
    request: null,
    answer: listing("journal_addresses", [{ kind: "journal-address", address: "main.journal" }]),
    stray: strayResponse,
  },
  appendTransaction: {
    invoke: (orchestrator) => orchestrator.appendTransaction(writeRequests.appendTransaction),
    request: writeRequests.appendTransaction,
    answer: response("append_transaction", "a\n"),
    stray: strayResponse,
  },
  replaceTransaction: {
    invoke: (orchestrator) => orchestrator.replaceTransaction(writeRequests.replaceTransaction),
    request: writeRequests.replaceTransaction,
    answer: response("replace_transaction", "p\n"),
    stray: strayResponse,
  },
  declareAccount: {
    invoke: (orchestrator) => orchestrator.declareAccount(writeRequests.declareAccount),
    request: writeRequests.declareAccount,
    answer: response("declare_account", "d\n"),
    stray: strayResponse,
  },
  declareCommodity: {
    invoke: (orchestrator) => orchestrator.declareCommodity(writeRequests.declareCommodity),
    request: writeRequests.declareCommodity,
    answer: response("declare_commodity", "c\n"),
    stray: strayResponse,
  },
  assignUuids: {
    invoke: (orchestrator) => orchestrator.assignUuids(writeRequests.assignUuids),
    request: writeRequests.assignUuids,
    answer: response("assign_uuids", "u\n"),
    stray: strayResponse,
  },
} as const satisfies Record<OrchestratorMethod, ProxiedCase>;

const proxiedMethods = Object.keys(proxied) as OrchestratorMethod[];

type FakeTimer = { readonly run: () => void; readonly milliseconds: number; stopped: boolean };

function setup() {
  const workers: FakeWorker[] = [];
  const lines: string[] = [];
  const timers: FakeTimer[] = [];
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
      startTimer: (run, milliseconds) => {
        const timer: FakeTimer = { run, milliseconds, stopped: false };
        timers.push(timer);
        return () => {
          timer.stopped = true;
        };
      },
    },
  );
  const cancellation = new AbortController();
  return {
    workerOrchestrator,
    orchestrator: workerOrchestrator.orchestratorFor(cancellation.signal),
    cancellation,
    workers,
    lines,
    timers,
  };
}

const bystanderTimeoutMessage =
  "The server stopped working on this request because another request took too long. Send it again.";

const timeoutMessage =
  "The request took longer than 30 seconds, so the server stopped it. Ask a narrower question, or raise it with #ledgerlib set mcp timeout <seconds> in the config file.";

describe("createWorkerOrchestrator", () => {
  it("starts the first worker at once and reports when it is ready", async () => {
    const { workerOrchestrator, workers } = setup();
    expect(workers).toHaveLength(1);
    workers[0]?.emit("message", { kind: "ready" });
    await expect(workerOrchestrator.firstStart).resolves.toEqual({ kind: "ready" });
  });

  it("reports a first worker whose configuration failed to load", async () => {
    const { workerOrchestrator, workers, lines } = setup();
    workers[0]?.emit("message", {
      kind: "failed",
      path: "ledgerlib.json",
      issues: [{ code: "config/invalid", message: "The file is not valid JSON." }],
    });
    await expect(workerOrchestrator.firstStart).resolves.toEqual({
      kind: "failed",
      path: "ledgerlib.json",
      issues: [{ code: "config/invalid", message: "The file is not valid JSON." }],
    });
    expect(lines).toEqual(["ledgerlib.json: error: The file is not valid JSON."]);
  });

  it("reports a first worker that dies before it is ready", async () => {
    const { workerOrchestrator, workers, lines } = setup();
    workers[0]?.emit("error", new Error("plugin threw"));
    await expect(workerOrchestrator.firstStart).resolves.toEqual({
      kind: "stopped",
      reason: "plugin threw",
    });
    expect(lines).toEqual(["ledgerlib-mcp: the worker stopped before it was ready: plugin threw."]);
    expect(workers[0]?.terminated).toBe(true);
  });

  it("posts the method and request with an id and resolves with the answer", async () => {
    const { orchestrator, workers } = setup();
    const pending = orchestrator.balance(request);
    const worker = workers[0];
    expect(worker?.posted).toEqual([{ id: 1, method: "balance", request }]);
    worker?.answer(1, response("balance", "100 ACME\n"));
    await expect(pending).resolves.toEqual(response("balance", "100 ACME\n"));
  });

  it("posts a write method with its request and resolves with the answer", async () => {
    const { orchestrator, workers } = setup();
    const writeRequest = {
      ...request,
      transaction: {
        date: "2026-01-05",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "50.00", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    } as const;
    const pending = orchestrator.appendTransaction(writeRequest);
    expect(workers[0]?.posted).toEqual([
      { id: 1, method: "appendTransaction", request: writeRequest },
    ]);
    workers[0]?.answer(1, response("append_transaction", "2026-01-05 Example Grocer\n"));
    await expect(pending).resolves.toEqual(
      response("append_transaction", "2026-01-05 Example Grocer\n"),
    );
  });

  it.each(proxiedMethods)(
    "wires %s through to the worker and checks the answer",
    async (method) => {
      const { orchestrator, workers } = setup();
      const wired: ProxiedCase = proxied[method];
      const pending = wired.invoke(orchestrator);
      expect(workers[0]?.posted).toEqual([{ id: 1, method, request: wired.request }]);
      workers[0]?.emit("message", { id: 1, answer: wired.answer });
      await expect(pending).resolves.toEqual(wired.answer);

      const misled = wired.invoke(orchestrator);
      workers[0]?.emit("message", { id: 2, answer: wired.stray });
      await expect(misled).rejects.toThrow(
        `The worker answered ${method} with an answer of another kind.`,
      );
    },
  );

  it("posts a null request for journal addresses and resolves with the listing", async () => {
    const { orchestrator, workers } = setup();
    const pending = orchestrator.journalAddresses();
    expect(workers[0]?.posted).toEqual([{ id: 1, method: "journalAddresses", request: null }]);
    const answer = listing("journal_addresses", [
      { kind: "journal-address", address: "main.journal" },
      { kind: "journal-address", address: "2025/cash.ledger" },
    ]);
    workers[0]?.emit("message", { id: 1, answer });
    await expect(pending).resolves.toEqual(answer);
  });

  it("posts a null request for rules and plugins", async () => {
    const { orchestrator, workers } = setup();
    const pending = orchestrator.rules();
    expect(workers[0]?.posted).toEqual([{ id: 1, method: "rules", request: null }]);
    workers[0]?.emit("message", { id: 1, answer: listing("rules", []) });
    await expect(pending).resolves.toEqual(listing("rules", []));
  });

  it("matches answers to calls by id in any order", async () => {
    const { orchestrator, workers } = setup();
    const first = orchestrator.balance(request);
    const second = orchestrator.register(request);
    const worker = workers[0];
    expect(workers).toHaveLength(1);
    worker?.answer(2, response("register", "second\n"));
    worker?.answer(1, response("balance", "first\n"));
    await expect(first).resolves.toEqual(response("balance", "first\n"));
    await expect(second).resolves.toEqual(response("register", "second\n"));
  });

  it("answers server/failed only to the call the worker answered with an error", async () => {
    const { orchestrator, workers, lines } = setup();
    const broken = orchestrator.balance(request);
    const fine = orchestrator.register(request);
    workers[0]?.emit("message", { id: 1, error: "the plugin broke" });
    workers[0]?.answer(2, response("register", "still here\n"));
    expect(await broken).toMatchObject(
      stoppedWith(
        "server/failed",
        "A plugin failed while answering: the plugin broke. Send the request again; if it fails again, check the plugins in the config.",
      ),
    );
    await expect(fine).resolves.toEqual(response("register", "still here\n"));
    expectOkAsDiagnosticsSay(await broken);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated).toBe(false);
    expect(lines).toEqual([]);
  });

  it("answers every pending call server/lost and reports when the worker exits", async () => {
    const { orchestrator, workers, lines } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    const first = orchestrator.balance(request);
    const second = orchestrator.lots(request);
    workers[0]?.emit("exit", 1);
    expect(await first).toMatchObject(stoppedWith("server/lost", "The worker stopped"));
    expect(await second).toMatchObject(stoppedWith("server/lost", "The worker stopped"));
    expectOkAsDiagnosticsSay(await first);
    expect(lines).toEqual([
      "ledgerlib-mcp: the worker stopped: it exited with code 1. The next request starts a new one.",
    ]);
  });

  it("answers every pending call server/lost when the worker errors", async () => {
    const { orchestrator, workers } = setup();
    const pending = orchestrator.balance(request);
    workers[0]?.emit("error", new Error("out of memory"));
    expect(await pending).toMatchObject(stoppedWith("server/lost", "The worker stopped"));
    expect(await pending).toMatchObject(stoppedWith("server/lost", "out of memory"));
  });

  it("names Node's memory cap, without advice to send again, when the worker runs out of heap", async () => {
    const { orchestrator, workers, lines } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    const first = orchestrator.balance(request);
    const second = orchestrator.register(request);
    workers[0]?.emit("error", outOfMemory());
    for (const answer of [await first, await second]) {
      expect(answer).toMatchObject(stoppedWith("server/lost", outOfMemoryMessage));
      // No field of the answer may read as advice to send the request again.
      expect(JSON.stringify(answer)).not.toMatch(/again|retry/iu);
    }
    expect(lines).toEqual([
      "ledgerlib-mcp: the worker ran out of memory: Node's memory cap is too small for the journals it was asked about. Raise it with NODE_OPTIONS=--max-old-space-size=<MiB> where the client starts the server, then restart the server. The next request starts a new worker.",
    ]);
    expect(workers[0]?.terminated).toBe(true);
    const next = orchestrator.balance(request);
    expect(workers).toHaveLength(2);
    workers[1]?.answer(3, response("balance", "small\n"));
    await expect(next).resolves.toEqual(response("balance", "small\n"));
  });

  it("names the cap the same way when the worker runs out of heap before it is ready", async () => {
    const { orchestrator, workers, lines } = setup();
    const pending = orchestrator.balance(request);
    workers[0]?.emit("error", outOfMemory());
    expect(await pending).toMatchObject(stoppedWith("server/lost", outOfMemoryMessage));
    expect(lines).toEqual([
      "ledgerlib-mcp: the worker ran out of memory before it was ready: Node's memory cap is too small. Raise it with NODE_OPTIONS=--max-old-space-size=<MiB> where the client starts the server, then restart the server.",
    ]);
  });

  it("keeps the worker's own message for any other error", async () => {
    const { orchestrator, workers } = setup();
    const pending = orchestrator.balance(request);
    workers[0]?.emit("error", Object.assign(new Error("plugin threw"), { code: "ERR_OTHER" }));
    expect(await pending).toMatchObject(
      stoppedWith(
        "server/lost",
        "The worker stopped: plugin threw. Send the request again to start a new one.",
      ),
    );
  });

  it("replaces a worker that died before the first call", async () => {
    const { orchestrator, workers, lines } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    workers[0]?.emit("exit", 0);
    const next = orchestrator.balance(request);
    expect(workers).toHaveLength(2);
    expect(workers[0]?.posted).toEqual([]);
    expect(workers[1]?.posted).toEqual([{ id: 1, method: "balance", request }]);
    expect(lines.at(-1)).toBe("ledgerlib-mcp: starting a new worker.");
    workers[1]?.answer(1, response("balance", "again\n"));
    await expect(next).resolves.toEqual(response("balance", "again\n"));
  });

  it("starts a fresh worker for the next call after the worker stopped", async () => {
    const { orchestrator, workers } = setup();
    const lost = orchestrator.balance(request);
    workers[0]?.emit("exit", 1);
    expect(await lost).toMatchObject(stoppedWith("server/lost", "The worker stopped"));
    const next = orchestrator.balance(request);
    expect(workers).toHaveLength(2);
    expect(workers[1]?.posted).toEqual([{ id: 2, method: "balance", request }]);
    workers[1]?.answer(2, response("balance", "again\n"));
    await expect(next).resolves.toEqual(response("balance", "again\n"));
  });

  it("does not let a stopped worker's late answer settle a new call", async () => {
    const { orchestrator, workers } = setup();
    const lost = orchestrator.balance(request);
    workers[0]?.emit("exit", 1);
    expect(await lost).toMatchObject(stoppedWith("server/lost", "The worker stopped"));
    const next = orchestrator.balance(request);
    workers[0]?.answer(2, response("balance", "stale\n"));
    workers[1]?.answer(2, response("balance", "fresh\n"));
    await expect(next).resolves.toEqual(response("balance", "fresh\n"));
  });

  it("answers every pending call with the configuration issues when a restarted worker cannot load it", async () => {
    const { orchestrator, workers, lines } = setup();
    workers[0]?.emit("message", { kind: "ready" });
    workers[0]?.emit("exit", 1);
    const validated = orchestrator.validate(request);
    const listed = orchestrator.rules();
    const described = orchestrator.plugins();
    const listedJournals = orchestrator.journalAddresses();
    workers[1]?.emit("message", {
      kind: "failed",
      path: "ledgerlib.json",
      issues: [
        { code: "config/invalid", message: "The file is not valid JSON." },
        { code: "config/guarded-rule", message: "Line 2: The rule is below its floor." },
      ],
    });
    const issues = [
      {
        on: "request",
        kind: "config",
        code: "config/invalid",
        subject: "ledgerlib.json",
        message: "The file is not valid JSON.",
      },
      {
        on: "request",
        kind: "config",
        code: "config/guarded-rule",
        subject: "ledgerlib.json",
        message: "Line 2: The rule is below its floor.",
      },
    ];
    await expect(validated).resolves.toEqual({
      ok: false,
      command: "validate",
      diagnostics: issues,
      journals: [{ name: "main", address: "main.journal" }],
    });
    const failed = { ok: false, diagnostics: issues, journals: [] };
    await expect(listed).resolves.toEqual({ ...failed, command: "rules", rows: [] });
    await expect(described).resolves.toEqual({
      ...failed,
      command: "plugins",
      rows: [{ kind: "config", origin: "file", path: "ledgerlib.json" }],
    });
    await expect(listedJournals).resolves.toEqual({
      ...failed,
      command: "journal_addresses",
      rows: [],
    });
    for (const answer of await Promise.all([validated, listed, described, listedJournals])) {
      expectOkAsDiagnosticsSay(answer);
    }
    expect(lines).toContain("ledgerlib.json: error: The file is not valid JSON.");
    expect(lines.at(-1)).toBe(
      "ledgerlib-mcp: the next request starts a new worker and reads the config again.",
    );
    const retry = orchestrator.validate(request);
    expect(workers).toHaveLength(3);
    workers[2]?.answer(5, response("validate", ""));
    await expect(retry).resolves.toEqual(response("validate", ""));
  });

  it("closes only after pending calls settle, then terminates the worker", async () => {
    const { workerOrchestrator, orchestrator, workers, lines } = setup();
    const pending = orchestrator.balance(request);
    let closed = false;
    const closing = workerOrchestrator.close().then(() => {
      closed = true;
    });
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(closed).toBe(false);
    expect(workers[0]?.terminated).toBe(false);
    workers[0]?.answer(1, response("balance", "last\n"));
    await expect(pending).resolves.toEqual(response("balance", "last\n"));
    await closing;
    expect(workers[0]?.terminated).toBe(true);
    workers[0]?.emit("exit", 1);
    expect(lines).toEqual([]);
  });

  describe("deadline", () => {
    it("starts a timer for the configured seconds when a call is posted", () => {
      const { orchestrator, timers } = setup();
      void orchestrator.balance(request).catch(() => undefined);
      expect(timers.map((timer) => timer.milliseconds)).toEqual([30_000]);
    });

    it("stops the timer of a call that is answered", async () => {
      const { orchestrator, workers, timers } = setup();
      const pending = orchestrator.balance(request);
      workers[0]?.answer(1, response("balance", "quick\n"));
      await pending;
      expect(timers[0]?.stopped).toBe(true);
    });

    it("terminates a worker that never answers and settles every pending call", async () => {
      const { orchestrator, workers, timers, lines } = setup();
      const stuck = orchestrator.register(request);
      const waiting = orchestrator.balance(request);
      timers[0]?.run();
      expect(await stuck).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
      expect(await waiting).toMatchObject(stoppedWith("server/lost", bystanderTimeoutMessage));
      expect(workers[0]?.terminated).toBe(true);
      expect(timers.every((timer) => timer.stopped)).toBe(true);
      expect(lines).toEqual([
        "ledgerlib-mcp: stopped the worker because a request took longer than 30 seconds. The next request starts a new one.",
      ]);
    });

    it("blames the call whose own deadline passed, not the first one", async () => {
      const { orchestrator, timers } = setup();
      const first = orchestrator.register(request);
      const second = orchestrator.balance(request);
      timers[1]?.run();
      expect(await second).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
      expect(await first).toMatchObject(stoppedWith("server/lost", bystanderTimeoutMessage));
    });

    it("starts a new worker for the next call after a timeout", async () => {
      const { orchestrator, workers, timers } = setup();
      const stuck = orchestrator.register(request);
      timers[0]?.run();
      expect(await stuck).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
      workers[0]?.emit("exit", 1);
      const next = orchestrator.balance(request);
      expect(workers).toHaveLength(2);
      expect(workers[1]?.posted).toEqual([{ id: 2, method: "balance", request }]);
      workers[1]?.answer(2, response("balance", "recovered\n"));
      await expect(next).resolves.toEqual(response("balance", "recovered\n"));
    });

    it("ignores a late answer from the worker it terminated", async () => {
      const { orchestrator, workers, timers } = setup();
      const stuck = orchestrator.register(request);
      timers[0]?.run();
      expect(await stuck).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
      const next = orchestrator.balance(request);
      workers[0]?.answer(2, response("balance", "stale\n"));
      workers[1]?.answer(2, response("balance", "fresh\n"));
      await expect(next).resolves.toEqual(response("balance", "fresh\n"));
    });

    it("lets the first start settle as stopped when the worker never became ready", async () => {
      const { workerOrchestrator, orchestrator, timers } = setup();
      const stuck = orchestrator.balance(request);
      timers[0]?.run();
      expect(await stuck).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
      await expect(workerOrchestrator.firstStart).resolves.toEqual({
        kind: "stopped",
        reason: "a request took longer than 30 seconds",
      });
    });
  });

  describe("cancellation", () => {
    it("creates a new error for each cancelled call", async () => {
      const first = new AbortController();
      first.abort();
      const { workerOrchestrator } = setup();
      const one = workerOrchestrator
        .orchestratorFor(first.signal)
        .balance(request)
        .catch((caught: unknown) => caught);
      const two = workerOrchestrator
        .orchestratorFor(first.signal)
        .balance(request)
        .catch((caught: unknown) => caught);
      expect(await one).not.toBe(await two);
    });

    it("terminates the worker of a cancelled pending call and settles every pending call", async () => {
      const { orchestrator, workers, cancellation, lines } = setup();
      const cancelled = orchestrator.register(request);
      cancellation.abort();
      expect(await cancelled).toMatchObject(
        stoppedWith("server/cancelled", "The request was cancelled."),
      );
      expect(workers[0]?.terminated).toBe(true);
      expect(lines).toEqual([
        "ledgerlib-mcp: stopped the worker because a request was cancelled. The next request starts a new one.",
      ]);
    });

    it("tells the other pending calls that they were lost, not cancelled", async () => {
      const { workerOrchestrator, orchestrator, cancellation } = setup();
      const bystander = workerOrchestrator
        .orchestratorFor(new AbortController().signal)
        .lots(request);
      const cancelled = orchestrator.register(request);
      cancellation.abort();
      expect(await cancelled).toMatchObject(
        stoppedWith("server/cancelled", "The request was cancelled."),
      );
      expect(await bystander).toMatchObject(
        stoppedWith(
          "server/lost",
          "The server stopped working on every request to cancel another one, so this one was lost. Send it again.",
        ),
      );
    });

    it("starts a new worker for the next call after a cancellation", async () => {
      const { workerOrchestrator, orchestrator, workers, cancellation } = setup();
      const cancelled = orchestrator.register(request);
      cancellation.abort();
      expect(await cancelled).toMatchObject(
        stoppedWith("server/cancelled", "The request was cancelled."),
      );
      const next = workerOrchestrator
        .orchestratorFor(new AbortController().signal)
        .balance(request);
      expect(workers).toHaveLength(2);
      workers[1]?.answer(2, response("balance", "after\n"));
      await expect(next).resolves.toEqual(response("balance", "after\n"));
    });

    it("ignores a cancellation after the answer", async () => {
      const { orchestrator, workers, cancellation, lines } = setup();
      const pending = orchestrator.balance(request);
      workers[0]?.answer(1, response("balance", "done\n"));
      await expect(pending).resolves.toEqual(response("balance", "done\n"));
      cancellation.abort();
      expect(workers[0]?.terminated).toBe(false);
      expect(workers).toHaveLength(1);
      expect(lines).toEqual([]);
    });

    it("answers server/cancelled to a call whose signal is already aborted, without posting it", async () => {
      const { orchestrator, workers, cancellation } = setup();
      cancellation.abort();
      const answer = await orchestrator.balance(request);
      expect(answer).toMatchObject(stoppedWith("server/cancelled", "The request was cancelled."));
      expectOkAsDiagnosticsSay(answer);
      expect(workers[0]?.posted).toEqual([]);
    });
  });

  it("settles a stuck call when closing, within its deadline", async () => {
    const { workerOrchestrator, orchestrator, workers, timers } = setup();
    const stuck = orchestrator.register(request);
    const closing = workerOrchestrator.close();
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(workers[0]?.terminated).toBe(false);
    timers[0]?.run();
    expect(await stuck).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
    await closing;
    expect(workers[0]?.terminated).toBe(true);
  });
});

// What Node gives a worker's error event when the worker reaches its heap limit.
function outOfMemory(): Error {
  return Object.assign(
    new Error("Worker terminated due to reaching memory limit: JS heap out of memory"),
    { code: "ERR_WORKER_OUT_OF_MEMORY" },
  );
}

const outOfMemoryMessage =
  "The server ran out of memory answering this request: Node's memory cap is too small for these journals, so the same request fails the same way until the cap is raised. Raise it where the client starts the server, by setting NODE_OPTIONS to --max-old-space-size=<MiB> in its env, such as --max-old-space-size=6144, then restart the server.";

const writeMethods = Object.keys(writeCommandOf) as WriteMethod[];

const writeStopped =
  "The server stopped while this write was in progress, so the journal may or may not have changed. Check it, for example with transactions, before sending the write again; a transaction sent with a uuid can be sent again with the same uuid, which writes it only if it is not there.";

function writeOf(orchestrator: Orchestrator, method: WriteMethod): Promise<unknown> {
  return proxied[method].invoke(orchestrator);
}

describe("a write that was stopped after it was posted", () => {
  it.each(writeMethods)(
    "says %s may have changed the journal when it timed out",
    async (method) => {
      const { orchestrator, timers } = setup();
      const stuck = writeOf(orchestrator, method);
      timers[0]?.run();
      expect(await stuck).toMatchObject(
        stoppedWith(
          "server/write-outcome-unknown",
          `This write took longer than 30 seconds. ${writeStopped}`,
        ),
      );
    },
  );

  it.each(writeMethods)(
    "says %s may have changed the journal when it was cancelled",
    async (method) => {
      const { orchestrator, cancellation } = setup();
      const stuck = writeOf(orchestrator, method);
      cancellation.abort();
      expect(await stuck).toMatchObject(
        stoppedWith("server/write-outcome-unknown", `This write was cancelled. ${writeStopped}`),
      );
    },
  );

  it("says a write lost to an out-of-memory worker may have changed the journal, and why", async () => {
    const { orchestrator, workers } = setup();
    const lost = orchestrator.appendTransaction(writeRequests.appendTransaction);
    workers[0]?.emit("error", outOfMemory());
    expect(await lost).toMatchObject(
      stoppedWith(
        "server/write-outcome-unknown",
        `The server ran out of memory: Node's memory cap is too small for these journals; raise it with NODE_OPTIONS=--max-old-space-size=<MiB> where the client starts the server, then restart the server. ${writeStopped}`,
      ),
    );
  });

  it("says a write lost to another request's timeout may have changed the journal", async () => {
    const { orchestrator, timers } = setup();
    const lost = orchestrator.appendTransaction(writeRequests.appendTransaction);
    const slow = orchestrator.register(request);
    timers[1]?.run();
    expect(await slow).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
    expect(await lost).toMatchObject(
      stoppedWith("server/write-outcome-unknown", `Another request took too long. ${writeStopped}`),
    );
  });

  it("says a write lost to another request's cancellation may have changed the journal", async () => {
    const { workerOrchestrator, orchestrator, cancellation } = setup();
    const lost = workerOrchestrator
      .orchestratorFor(new AbortController().signal)
      .declareAccount(writeRequests.declareAccount);
    const cancelled = orchestrator.register(request);
    cancellation.abort();
    expect(await cancelled).toMatchObject(
      stoppedWith("server/cancelled", "The request was cancelled."),
    );
    expect(await lost).toMatchObject(
      stoppedWith("server/write-outcome-unknown", `Another request was cancelled. ${writeStopped}`),
    );
  });

  it("says a write may have changed the journal when the worker died", async () => {
    const { orchestrator, workers } = setup();
    const lost = orchestrator.assignUuids(writeRequests.assignUuids);
    workers[0]?.emit("exit", 1);
    expect(await lost).toMatchObject(
      stoppedWith(
        "server/write-outcome-unknown",
        `The worker stopped: it exited with code 1. ${writeStopped}`,
      ),
    );
  });

  it("keeps a read's plain message when it shares the worker with a write", async () => {
    const { orchestrator, timers } = setup();
    const write = orchestrator.appendTransaction(writeRequests.appendTransaction);
    const read = orchestrator.register(request);
    timers[1]?.run();
    expect(await read).toMatchObject(stoppedWith("server/timeout", timeoutMessage));
    expect(await write).toMatchObject(stoppedWith("server/write-outcome-unknown", writeStopped));
  });

  it("does not claim a write that was never posted may have changed the journal", async () => {
    const { orchestrator, cancellation } = setup();
    cancellation.abort();
    expect(await orchestrator.appendTransaction(writeRequests.appendTransaction)).toMatchObject(
      stoppedWith("server/cancelled", "The request was cancelled."),
    );
  });
});

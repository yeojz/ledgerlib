import { type Orchestrator, type Response, type WriteMethod } from "@ledgerlib/orchestrator";
import {
  journalsOfRequest,
  requestIssue,
  writeCommandOf,
  type KnownRequestIssueCode,
} from "@ledgerlib/orchestrator/internal";
import { configFailure } from "./config-failure.js";
import {
  commandOf,
  isOrchestratorAnswerMessage,
  isResponse,
  isWorkerStartMessage,
  type OrchestratorAnswer,
  type OrchestratorCall,
  type OrchestratorCallMessage,
  type OrchestratorMethod,
  type WorkerStartMessage,
} from "./worker-messages.js";

/** The part of a worker thread the proxy uses, so a test can stand in for it. */
export type OrchestratorThread = {
  readonly postMessage: (message: OrchestratorCallMessage) => void;
  readonly on: {
    (event: "message", listener: (message: unknown) => void): unknown;
    (event: "error", listener: (error: Error) => void): unknown;
    (event: "exit", listener: (code: number) => void): unknown;
  };
  readonly terminate: () => Promise<number>;
};

export type StartOutcome =
  | WorkerStartMessage
  | { readonly kind: "stopped"; readonly reason: string };

export type WorkerOrchestratorOptions = {
  readonly timeoutSeconds: number;
  /** Runs `run` once after `milliseconds` unless the returned function is called first. */
  readonly startTimer: (run: () => void, milliseconds: number) => () => void;
};

export type WorkerOrchestrator = {
  /** An orchestrator whose calls are cancelled, and the worker with them, when `signal` aborts before they are answered. */
  readonly orchestratorFor: (signal: AbortSignal) => Orchestrator;
  /** How the worker started at creation fared, so the caller can refuse to serve when it did not come up. */
  readonly firstStart: Promise<StartOutcome>;
  /** Waits for calls in flight to settle, which each deadline bounds, then ends the worker. */
  readonly close: () => Promise<void>;
  readonly whenIdle: () => Promise<void>;
};

type PendingCall = {
  readonly method: OrchestratorMethod;
  /** The request, whose journals a stopped call's answer lists. */
  readonly request: unknown;
  readonly resolve: (answer: OrchestratorAnswer) => void;
  /** Stops the call's timer and its cancellation listener. */
  readonly finish: () => void;
};

type LaunchedWorker = {
  readonly worker: OrchestratorThread;
  readonly started: Promise<StartOutcome>;
  /** Ends this worker on purpose, so that its own exit is not reported as a death. */
  readonly abandon: (why: string) => void;
};

function wrongAnswer(method: OrchestratorMethod): Error {
  return new Error(`The worker answered ${method} with an answer of another kind.`);
}

function responseOf(method: OrchestratorMethod, answer: OrchestratorAnswer): Response {
  if (isResponse(answer) && answer.command === commandOf[method]) {
    return answer;
  }
  throw wrongAnswer(method);
}

function isWriteMethod(method: OrchestratorMethod): method is WriteMethod {
  return Object.hasOwn(writeCommandOf, method);
}

const writeMayHaveChanged =
  "The server stopped while this write was in progress, so the journal may or may not have changed. Check it, for example with transactions, before sending the write again; a transaction sent with a uuid can be sent again with the same uuid, which writes it only if it is not there.";

const raiseTheCap =
  "Raise it with NODE_OPTIONS=--max-old-space-size=<MiB> where the client starts the server, then restart the server.";

/** Why a call was answered without the worker's answer. */
type Stop = {
  readonly code: Extract<KnownRequestIssueCode, `server/${string}`>;
  readonly message: string;
  /** What happened, said of a write, before the advice to check the journal. */
  readonly writeCause: string;
};

/** A call lost because the worker reached Node's heap limit, which the same request reaches again. */
const outOfMemory: Stop = {
  code: "server/lost",
  message:
    "The server ran out of memory answering this request: Node's memory cap is too small for these journals, so the same request fails the same way until the cap is raised. Raise it where the client starts the server, by setting NODE_OPTIONS to --max-old-space-size=<MiB> in its env, such as --max-old-space-size=6144, then restart the server.",
  writeCause: `The server ran out of memory: Node's memory cap is too small for these journals; ${raiseTheCap.charAt(0).toLowerCase()}${raiseTheCap.slice(1)}`,
};

/** Node stops a worker that reaches its heap limit with this code on the error it emits. */
function isOutOfMemory(error: Error): boolean {
  return (error as Error & { readonly code?: unknown }).code === "ERR_WORKER_OUT_OF_MEMORY";
}

/** A call the server stopped, answered as a response; a write that was already posted may have reached the store, so its answer says to check rather than to resend. */
function stoppedAnswer({
  call,
  stop,
}: {
  call: { readonly method: OrchestratorMethod; readonly request: unknown };
  stop: Stop;
}): Response {
  const command = commandOf[call.method];
  const { code, message } = isWriteMethod(call.method)
    ? {
        code: "server/write-outcome-unknown" as const,
        message: `${stop.writeCause} ${writeMayHaveChanged}`,
      }
    : stop;
  return {
    ok: false,
    command,
    diagnostics: [requestIssue({ code, subject: command, message })],
    journals: journalsOfRequest(call.request),
  };
}

const cancelled: Stop = {
  code: "server/cancelled",
  message: "The request was cancelled.",
  writeCause: "This write was cancelled.",
};

const lostToCancellation: Stop = {
  code: "server/lost",
  message:
    "The server stopped working on every request to cancel another one, so this one was lost. Send it again.",
  writeCause: "Another request was cancelled.",
};

const lostToTimeout: Stop = {
  code: "server/lost",
  message:
    "The server stopped working on this request because another request took too long. Send it again.",
  writeCause: "Another request took too long.",
};

/**
 * Owns every worker from its creation: the first is started at once, and a worker that stops is replaced by the next call.
 * `report` takes one plain line for each death, restart and start failure.
 * A call that is not answered within `timeoutSeconds` of being posted, or whose signal aborts, ends the worker and settles every pending call, because a worker busy in synchronous code cannot be interrupted any other way.
 */
export function createWorkerOrchestrator(
  startWorker: () => OrchestratorThread,
  report: (line: string) => void,
  options: WorkerOrchestratorOptions,
): WorkerOrchestrator {
  let current: LaunchedWorker | undefined;
  let launches = 0;
  let nextId = 1;
  const pending = new Map<number, PendingCall>();
  const idleWaiters: (() => void)[] = [];

  function settle(id: number): void {
    pending.get(id)?.finish();
    pending.delete(id);
    if (pending.size === 0) {
      for (const waiter of idleWaiters.splice(0)) {
        waiter();
      }
    }
  }

  function stopAll(stopFor: (id: number) => Stop): void {
    for (const [id, call] of pending) {
      call.finish();
      call.resolve(stoppedAnswer({ call, stop: stopFor(id) }));
    }
    pending.clear();
    for (const waiter of idleWaiters.splice(0)) {
      waiter();
    }
  }

  function launchWorker(): LaunchedWorker {
    const worker = startWorker();
    const replacement = launches > 0;
    launches += 1;
    if (replacement) {
      report("ledgerlib-mcp: starting a new worker.");
    }
    let ready = false;
    const { promise: started, resolve: resolveStart } = Promise.withResolvers<StartOutcome>();

    function abandon(why: string): void {
      current = undefined;
      report(
        `ledgerlib-mcp: stopped the worker because ${why}. The next request starts a new one.`,
      );
      resolveStart({ kind: "stopped", reason: why });
      void worker.terminate();
    }

    const launched: LaunchedWorker = { worker, started, abandon };
    current = launched;

    function stopWith(reason: string, line: string, lost: Stop): void {
      if (current !== launched) {
        return;
      }
      current = undefined;
      report(line);
      resolveStart({ kind: "stopped", reason });
      stopAll(() => lost);
    }

    function stop(reason: string): void {
      stopWith(
        reason,
        ready
          ? `ledgerlib-mcp: the worker stopped: ${reason}. The next request starts a new one.`
          : `ledgerlib-mcp: the worker stopped before it was ready: ${reason}.`,
        {
          code: "server/lost",
          message: `The worker stopped: ${reason}. Send the request again to start a new one.`,
          writeCause: `The worker stopped: ${reason}.`,
        },
      );
    }

    // The same request would run out again, so the answer names the cap and does not say to send it again.
    function stopOutOfMemory(reason: string): void {
      stopWith(
        reason,
        ready
          ? `ledgerlib-mcp: the worker ran out of memory: Node's memory cap is too small for the journals it was asked about. ${raiseTheCap} The next request starts a new worker.`
          : `ledgerlib-mcp: the worker ran out of memory before it was ready: Node's memory cap is too small. ${raiseTheCap}`,
        outOfMemory,
      );
    }

    function failConfig(message: Extract<WorkerStartMessage, { kind: "failed" }>): void {
      current = undefined;
      for (const each of message.issues) {
        report(`${message.path}: error: ${each.message}`);
      }
      if (replacement) {
        report("ledgerlib-mcp: the next request starts a new worker and reads the config again.");
      }
      resolveStart(message);
      for (const [id, call] of pending) {
        call.resolve(configFailure(call, message.path, message.issues));
        settle(id);
      }
      void worker.terminate();
    }

    worker.on("message", (message) => {
      if (current !== launched) {
        return;
      }
      if (isOrchestratorAnswerMessage(message)) {
        const call = pending.get(message.id);
        if (call === undefined) {
          return;
        }
        if ("error" in message) {
          const command = commandOf[call.method];
          call.resolve({
            ok: false,
            command,
            diagnostics: [
              requestIssue({
                code: "server/failed",
                subject: command,
                message: `A plugin failed while answering: ${message.error}. Send the request again; if it fails again, check the plugins in the config.`,
              }),
            ],
            journals: journalsOfRequest(call.request),
          });
        } else {
          call.resolve(message.answer);
        }
        settle(message.id);
        return;
      }
      if (!isWorkerStartMessage(message)) {
        return;
      }
      if (message.kind === "ready") {
        ready = true;
        resolveStart(message);
        return;
      }
      failConfig(message);
    });
    worker.on("error", (error) => {
      if (isOutOfMemory(error)) {
        stopOutOfMemory(error.message);
      } else {
        stop(error.message);
      }
      void worker.terminate();
    });
    worker.on("exit", (code) => {
      stop(`it exited with code ${code}`);
    });
    return launched;
  }

  function expire(id: number): void {
    current?.abandon(`a request took longer than ${options.timeoutSeconds} seconds`);
    stopAll((pendingId) =>
      pendingId === id
        ? {
            code: "server/timeout",
            message: `The request took longer than ${options.timeoutSeconds} seconds, so the server stopped it. Ask a narrower question, or raise it with #ledgerlib set mcp timeout <seconds> in the config file.`,
            writeCause: `This write took longer than ${options.timeoutSeconds} seconds.`,
          }
        : lostToTimeout,
    );
  }

  function cancel(id: number): void {
    current?.abandon("a request was cancelled");
    stopAll((pendingId) => (pendingId === id ? cancelled : lostToCancellation));
  }

  function callOrchestrator(
    call: OrchestratorCall,
    signal: AbortSignal,
  ): Promise<OrchestratorAnswer> {
    if (signal.aborted) {
      // Never posted, so even a write cannot have changed anything.
      const command = commandOf[call.method];
      return Promise.resolve({
        ok: false,
        command,
        diagnostics: [
          requestIssue({ code: cancelled.code, subject: command, message: cancelled.message }),
        ],
        journals: journalsOfRequest(call.request),
      });
    }
    const target = (current ?? launchWorker()).worker;
    const id = nextId;
    nextId += 1;
    return new Promise<OrchestratorAnswer>((resolve) => {
      const stopTimer = options.startTimer(() => {
        expire(id);
      }, options.timeoutSeconds * 1000);
      const onAbort = (): void => {
        cancel(id);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const finish = (): void => {
        stopTimer();
        signal.removeEventListener("abort", onAbort);
      };
      pending.set(id, { method: call.method, request: call.request, resolve, finish });
      // A worker thread has no origin, so the window-style target origin argument does not apply.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      target.postMessage({ id, ...call });
    });
  }

  function whenIdle(): Promise<void> {
    if (pending.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  const first = launchWorker();

  function orchestratorFor(signal: AbortSignal): Orchestrator {
    return {
      validate: async (request) =>
        responseOf("validate", await callOrchestrator({ method: "validate", request }, signal)),
      balance: async (request) =>
        responseOf("balance", await callOrchestrator({ method: "balance", request }, signal)),
      register: async (request) =>
        responseOf("register", await callOrchestrator({ method: "register", request }, signal)),
      budget: async (request) =>
        responseOf("budget", await callOrchestrator({ method: "budget", request }, signal)),
      lots: async (request) =>
        responseOf("lots", await callOrchestrator({ method: "lots", request }, signal)),
      instruments: async (request) =>
        responseOf(
          "instruments",
          await callOrchestrator({ method: "instruments", request }, signal),
        ),
      transactions: async (request) =>
        responseOf(
          "transactions",
          await callOrchestrator({ method: "transactions", request }, signal),
        ),
      print: async (request) =>
        responseOf("print", await callOrchestrator({ method: "print", request }, signal)),
      rules: async () =>
        responseOf("rules", await callOrchestrator({ method: "rules", request: null }, signal)),
      plugins: async () =>
        responseOf("plugins", await callOrchestrator({ method: "plugins", request: null }, signal)),
      journalAddresses: async () =>
        responseOf(
          "journalAddresses",
          await callOrchestrator({ method: "journalAddresses", request: null }, signal),
        ),
      appendTransaction: async (request) =>
        responseOf(
          "appendTransaction",
          await callOrchestrator({ method: "appendTransaction", request }, signal),
        ),
      replaceTransaction: async (request) =>
        responseOf(
          "replaceTransaction",
          await callOrchestrator({ method: "replaceTransaction", request }, signal),
        ),
      declareAccount: async (request) =>
        responseOf(
          "declareAccount",
          await callOrchestrator({ method: "declareAccount", request }, signal),
        ),
      declareCommodity: async (request) =>
        responseOf(
          "declareCommodity",
          await callOrchestrator({ method: "declareCommodity", request }, signal),
        ),
      assignUuids: async (request) =>
        responseOf(
          "assignUuids",
          await callOrchestrator({ method: "assignUuids", request }, signal),
        ),
    };
  }

  return {
    orchestratorFor,
    firstStart: first.started,
    whenIdle,
    close: async () => {
      await whenIdle();
      const ending = current;
      // Forgetting the worker first keeps its own exit from being reported as a death.
      current = undefined;
      await ending?.worker.terminate();
    },
  };
}

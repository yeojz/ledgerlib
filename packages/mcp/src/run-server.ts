import { PassThrough, type Readable, type Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { guardAnswers } from "./answer-transport.js";
import { createMcpServer } from "./server.js";
import type { ServerRun } from "./start-server.js";

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

// The transport drops calls still in flight when standard input ends, so the end is held back until the worker has answered them.
function holdEndUntilIdle(source: Readable, whenIdle: () => Promise<void>): Readable {
  const held = new PassThrough();
  source.pipe(held, { end: false });
  source.once("end", () => {
    void (async () => {
      await nextTurn();
      await whenIdle();
      await nextTurn();
      held.end();
    })();
  });
  return held;
}

/** The transport the server answers on, which answers a request whose answer is too long to send rather than dropping it. */
export function serverTransport(
  stdin: Readable,
  stdout: Writable,
  report: (line: string) => void,
): StdioServerTransport {
  return guardAnswers(new StdioServerTransport(stdin, stdout), report);
}

/** Resolves with the exit code once the client has closed its input and every answer has been sent. */
export async function runServer(run: ServerRun): Promise<number> {
  const { workerOrchestrator } = run;
  const started = await run.firstStart;
  if (started.kind === "deadline") {
    run.report(
      `ledgerlib-mcp: the worker did not start within ${run.timeoutSeconds} seconds. Check the plugins the import lines of the config file load.`,
    );
    await workerOrchestrator.close();
    return 1;
  }
  if (started.kind !== "ready") {
    run.report("ledgerlib-mcp: not starting because the worker did not become ready.");
    await workerOrchestrator.close();
    return 1;
  }
  const server = createMcpServer(
    workerOrchestrator.orchestratorFor,
    run.version,
    run.wording,
    run.report,
  );
  const closed = new Promise<void>((resolve) => {
    // The server's own callback property is its only hook for the end of the connection.
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    server.server.onclose = resolve;
  });
  await server.connect(
    serverTransport(
      holdEndUntilIdle(run.stdin, workerOrchestrator.whenIdle),
      run.stdout,
      run.report,
    ),
  );
  await closed;
  await workerOrchestrator.close();
  return 0;
}

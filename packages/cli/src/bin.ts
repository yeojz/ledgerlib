#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync, writeSync } from "node:fs";
import { getSystemErrorMessage, getSystemErrorName } from "node:util";
import { blockingSleep } from "./blocking-sleep.js";
import { createFdWriter } from "./fd-writer.js";
import { answerFromArguments } from "./read-arguments.js";

// Standard output is written straight to its descriptor, a piece at a time, so a long answer never
// waits whole in memory behind a pipe; process.stdout is never touched, so the descriptor stays as given.
const stdout = createFdWriter({
  fd: 1,
  writeSync: (fd, bytes, offset, length) => writeSync(fd, bytes, offset, length),
  wait: blockingSleep,
});

const argv = process.argv.slice(2);
const writers = {
  writeStdout: (text: string) => stdout.write(text),
  writeStderr: (text: string) => process.stderr.write(text),
};

/** Runs the command, loading the orchestrator, the core and the plugins only now that it needs them. */
async function runCommand(): Promise<number> {
  const [{ createNodeConfigIo, createNodeFolderIo }, { runCli }] = await Promise.all([
    import("@ledgerlib/fs-node/internal"),
    import("./main.js"),
  ]);
  return runCli(argv, {
    ...createNodeConfigIo(),
    ...createNodeFolderIo(),
    cwd: () => process.cwd(),
    ...writers,
    stdoutStopped: () => stdout.stopped() !== undefined,
    now: () => new Date(),
    newUuid: () => randomUUID(),
    readFileBytes: (path) => readFileSync(path),
  });
}

// Help and a usage error need only the words, so they are answered before anything is loaded.
const status = answerFromArguments(argv, writers) ?? (await runCommand());

/** A failed write as one plain line: what the system says, and its code. */
function writeFailureOf(error: unknown): string {
  const errno = (error as { errno?: unknown }).errno;
  if (typeof errno === "number") {
    return `${getSystemErrorMessage(errno)} (${getSystemErrorName(errno)})`;
  }
  return error instanceof Error ? error.message : String(error);
}

// A result not all printed is not a success, whoever stopped it: a reader that closed early is
// quiet, as ledger is, and a failed write is said once. A command that already failed keeps its status.
const stop = stdout.stopped();
if (stop?.kind === "failed") {
  process.stderr.write(`Cannot write to standard output: ${writeFailureOf(stop.error)}.\n`);
}
process.exitCode = stop !== undefined && status === 0 ? 1 : status;

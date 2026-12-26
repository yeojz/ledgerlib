import { execFile, spawn, spawnSync } from "node:child_process";
import { constants } from "node:os";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";

export type Command = { readonly file: string; readonly args: readonly string[] };

export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new Error("Cannot take the median of no values.");
  }
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] as number;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  return ((sorted[middle - 1] as number) + upper) / 2;
}

export function spread(values: readonly number[]): number {
  return (Math.max(...values) - Math.min(...values)) / median(values);
}

export function describeCommand(command: Command): string {
  return [command.file, ...command.args].join(" ");
}

function failBecause(command: Command, reason: string, stderr: string): never {
  throw new Error(`${reason}: ${describeCommand(command)}\n${stderr}`);
}

/** The time and the resident memory past which a run is ended, as hledger's performance page ends its runs. */
export type Limits = { readonly timeMs: number; readonly memoryKb: number };

export type RunSample = { readonly elapsedMs: number; readonly peakKb: number | null };

export type RunEnd =
  | ({ readonly status: "finished" } & RunSample)
  | { readonly status: "over-time" }
  | { readonly status: "over-memory" }
  | { readonly status: "killed"; readonly signal: string };

export type ProcessEnd =
  | RunEnd
  | { readonly status: "failed"; readonly exitCode: number; readonly stderr: string };

export type RunOnce = (command: Command) => Promise<RunEnd>;

export type NotComparable = { readonly status: "not-comparable"; readonly reason: string };

export type Outcome =
  | {
      readonly status: "measured";
      readonly samples: readonly RunSample[];
      readonly bestMs: number;
      readonly bestPeakKb: number | null;
      readonly medianMs: number;
      readonly spread: number;
    }
  | { readonly status: "over-time" | "over-memory"; readonly samples: readonly RunSample[] }
  | { readonly status: "killed"; readonly signal: string; readonly samples: readonly RunSample[] }
  | { readonly status: "not-run"; readonly reason: string }
  | NotComparable;

export const timeCommandPath = "/usr/bin/time";

type PeakMemoryReading = { readonly peakKb: number; readonly commandStderr: string };

export type PeakMemoryTool = {
  readonly file: string;
  readonly args: readonly string[];
  readonly read: (stderr: string) => PeakMemoryReading | null;
};

const kibibyte = 1024;

const gnuTime: PeakMemoryTool = {
  file: timeCommandPath,
  args: ["-f", "%M"],
  read: (stderr) => {
    const lines = stderr.trimEnd().split("\n");
    const peakKb = Number(lines.at(-1));
    if (!Number.isInteger(peakKb) || peakKb <= 0) {
      return null;
    }
    const commandLines = lines.slice(0, -1);
    return {
      peakKb,
      commandStderr: commandLines.length === 0 ? "" : `${commandLines.join("\n")}\n`,
    };
  },
};

const bsdTime: PeakMemoryTool = {
  file: timeCommandPath,
  args: ["-l"],
  read: (stderr) => {
    const lines = stderr.split("\n");
    const reportStart = lines.findIndex((line) => /^\s*[\d.]+ real\b/.test(line));
    const peak = /^\s*(\d+)\s+maximum resident set size/m.exec(stderr);
    if (reportStart === -1 || peak === null) {
      return null;
    }
    const commandLines = lines.slice(0, reportStart);
    return {
      peakKb: Number(peak[1]) / kibibyte,
      commandStderr: commandLines.length === 0 ? "" : `${commandLines.join("\n")}\n`,
    };
  },
};

// GNU time reports kibibytes on Linux and BSD time reports bytes on macOS; no other platform is read.
export function peakMemoryTool(platform: NodeJS.Platform): PeakMemoryTool | null {
  if (platform === "linux") {
    return gnuTime;
  }
  if (platform === "darwin") {
    return bsdTime;
  }
  return null;
}

// Several names share a number, such as SIGABRT and SIGIOT; the first one listed is the usual name.
const signalNames: ReadonlyMap<number, string> = new Map(
  Object.entries(constants.signals)
    .toReversed()
    .map(([name, number]) => [number, name]),
);

/** The signal GNU time reports ended the command, or null when it reports none. */
export function terminatingSignal(commandStderr: string): string | null {
  const found = /^Command terminated by signal (\d+)$/mu.exec(commandStderr);
  if (found === null) {
    return null;
  }
  return signalNames.get(Number(found[1])) ?? `signal ${found[1] ?? ""}`;
}

const pollMs = 200;
const execFileText = promisify(execFile);

/** The resident memory of every process in a group, read with ps, which Linux and macOS both have. */
async function groupResidentKb(groupId: number): Promise<number> {
  const { stdout } = await execFileText("ps", ["-A", "-o", "pgid=,rss="]);
  let total = 0;
  for (const line of stdout.split("\n")) {
    const [group, rss] = line.trim().split(/\s+/u);
    if (Number(group) === groupId) {
      total += Number(rss);
    }
  }
  return total;
}

/**
 * Runs a command to its end in a process group of its own, under GNU or BSD time when a tool is
 * given, and ends the whole group when it passes the time or the memory limit.
 */
export function runLimited(
  command: Command,
  limits: Limits,
  tool: PeakMemoryTool | null,
): Promise<ProcessEnd> {
  const spawned: Command =
    tool === null
      ? command
      : { file: tool.file, args: [...tool.args, command.file, ...command.args] };
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(spawned.file, [...spawned.args], {
      stdio: ["ignore", "ignore", "pipe"],
      detached: true,
    });
    let stderr = "";
    let ended: "over-time" | "over-memory" | null = null;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    const end = (reason: "over-time" | "over-memory"): void => {
      if (ended === null && child.pid !== undefined) {
        ended = reason;
        process.kill(-child.pid, "SIGKILL");
      }
    };
    const timer = setTimeout(() => end("over-time"), limits.timeMs);
    const poll = setInterval(() => {
      if (child.pid === undefined) {
        return;
      }
      groupResidentKb(child.pid).then(
        (residentKb) => {
          if (residentKb > limits.memoryKb) {
            end("over-memory");
          }
        },
        () => undefined,
      );
    }, pollMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      clearInterval(poll);
      reject(new Error(`Could not start ${describeCommand(spawned)}: ${error.message}`));
    });
    child.on("close", (exitCode, signal) => {
      const elapsedMs = performance.now() - started;
      clearTimeout(timer);
      clearInterval(poll);
      if (ended !== null) {
        resolve({ status: ended });
        return;
      }
      if (signal !== null) {
        resolve({ status: "killed", signal });
        return;
      }
      let commandStderr = stderr;
      let peakKb: number | null = null;
      if (tool !== null) {
        const reading = tool.read(stderr);
        if (reading === null) {
          reject(new Error(`No peak memory was reported: ${describeCommand(spawned)}\n${stderr}`));
          return;
        }
        commandStderr = reading.commandStderr;
        peakKb = reading.peakKb;
        const terminating = terminatingSignal(commandStderr);
        if (terminating !== null) {
          resolve({ status: "killed", signal: terminating });
          return;
        }
      }
      if (exitCode !== 0) {
        resolve({ status: "failed", exitCode: exitCode ?? -1, stderr: commandStderr });
        return;
      }
      if (commandStderr.length > 0) {
        resolve({ status: "failed", exitCode: 0, stderr: commandStderr });
        return;
      }
      resolve({ status: "finished", elapsedMs, peakKb });
    });
  });
}

/** A run for the bench: a failure or a word on stderr stops the bench, since every tool reads the journal it is given. */
export async function runChecked(
  command: Command,
  limits: Limits,
  tool: PeakMemoryTool | null,
): Promise<RunEnd> {
  const end = await runLimited(command, limits, tool);
  if (end.status === "failed") {
    return failBecause(command, `Exited with status ${String(end.exitCode)}`, end.stderr);
  }
  return end;
}

// Best of N, as hledger's performance page measures; the first run counts, and a run past a limit ends the case.
export async function measureBestOf(
  runOnce: RunOnce,
  command: Command,
  runs: number,
): Promise<Outcome> {
  const samples: RunSample[] = [];
  for (let run = 0; run < runs; run += 1) {
    const end = await runOnce(command);
    if (end.status === "killed") {
      return { status: "killed", signal: end.signal, samples };
    }
    if (end.status !== "finished") {
      return { status: end.status, samples };
    }
    samples.push({ elapsedMs: end.elapsedMs, peakKb: end.peakKb });
  }
  const best = samples.reduce((least, sample) =>
    sample.elapsedMs < least.elapsedMs ? sample : least,
  );
  const times = samples.map((sample) => sample.elapsedMs);
  return {
    status: "measured",
    samples,
    bestMs: best.elapsedMs,
    bestPeakKb: best.peakKb,
    medianMs: median(times),
    spread: spread(times),
  };
}

// The refusal is the journal's, found once before its cases; a case that fails without one stops the bench.
export async function measureNativeCase(
  runOnce: RunOnce,
  command: Command,
  refusal: NotComparable | null,
  runs: number,
): Promise<Outcome> {
  if (refusal !== null) {
    return refusal;
  }
  return measureBestOf(runOnce, command, runs);
}

// With no check named, hledger's check runs only the checks every hledger command runs while it reads the journals.
export function hledgerAcceptanceCommand(mainPath: string, pricesPath: string | null): Command {
  const prices = pricesPath === null ? [] : ["-f", pricesPath];
  return { file: "hledger", args: ["-f", mainPath, ...prices, "check"] };
}

export function ledgerAcceptanceCommand(mainPath: string, pricesPath: string | null): Command {
  const prices = pricesPath === null ? [] : ["--price-db", pricesPath];
  return { file: "ledger", args: ["--pedantic", "-f", mainPath, ...prices, "balance"] };
}

// A refusal starts with the file and line, quotes the source with a bar, then explains; the explanation is kept and the path is not.
export function refusalReason(stderr: string, status: number | null): string {
  const reason = stderr
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.endsWith(":") && !line.includes("|"));
  return reason ?? `exited with status ${String(status)} and no message`;
}

export type Acceptance =
  | { readonly status: "accepted" }
  | NotComparable
  | { readonly status: "unfinished"; readonly end: "over-time" | "over-memory" }
  | { readonly status: "killed"; readonly signal: string };

/** Runs a journal check once: a refusal is not comparable, and a check that never finished leaves the journal unmeasured. */
export async function probeCommand(command: Command, limits: Limits): Promise<Acceptance> {
  const end = await runLimited(command, limits, null);
  if (end.status === "failed") {
    return { status: "not-comparable", reason: refusalReason(end.stderr, end.exitCode) };
  }
  if (end.status === "killed") {
    return end;
  }
  if (end.status !== "finished") {
    return { status: "unfinished", end: end.status };
  }
  return { status: "accepted" };
}

/** Why a tool's cases on a journal are not measured, or the refusal they share, or null when they are. */
export type JournalVerdict =
  | NotComparable
  | { readonly status: "not-run"; readonly reason: string }
  | null;

// ledger is proven to read every journal, so its refusal or a crash of its check stops the bench; hledger's refusal is n/c.
export function journalVerdict(
  tool: "ledger" | "hledger",
  acceptance: Acceptance,
  journal: string,
): JournalVerdict {
  switch (acceptance.status) {
    case "accepted":
      return null;
    case "unfinished":
      return {
        status: "not-run",
        reason: `${tool} did not finish reading the ${journal} within the limits`,
      };
    case "not-comparable":
      if (tool === "ledger") {
        throw new Error(`ledger does not read the ${journal}: ${acceptance.reason}`);
      }
      return acceptance;
    case "killed":
      if (tool === "ledger") {
        throw new Error(`ledger's check of the ${journal} was ended by ${acceptance.signal}`);
      }
      return {
        status: "not-run",
        reason: `${acceptance.signal} ended hledger's check of the ${journal}`,
      };
  }
}

export function captureOutput(command: Command): string {
  const result = spawnSync(command.file, [...command.args], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    return failBecause(command, "Command failed", result.stderr ?? "");
  }
  return result.stdout.trim();
}

import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpus, platform, release } from "node:os";
import { join, resolve } from "node:path";
import { median, captureOutput } from "./measure.js";
import {
  parseMemoryOptions,
  type MemoryMode,
  type MemoryStage,
  type MemoryOptions,
} from "./memory-options.js";
import { createMemoryWorkload } from "./memory-workloads.js";
import type { runMemoryChild } from "./memory-child.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ChildResult = Awaited<ReturnType<typeof runMemoryChild>>;
type MemoryRow = {
  readonly workload: string;
  readonly transactions: number;
  readonly stage: MemoryStage;
  readonly mode: MemoryMode;
  readonly samples: readonly ChildResult[];
  readonly medianDurationMs: number;
  readonly medianMemory: ChildResult["memory"];
};
type MemoryReport = {
  readonly timestamp: string;
  readonly runId: string;
  readonly commit: string;
  readonly dirty: boolean;
  readonly runtime: string;
  readonly platform: string;
  readonly release: string;
  readonly architecture: string;
  readonly cpuModel: string;
  readonly seed: number;
  readonly flags: Omit<MemoryOptions, "pattern"> & { readonly pattern: string | null };
  readonly results: readonly MemoryRow[];
};

const seed = 20240601;
const helpText = [
  "Memory benchmark options:",
  "  --sizes N[,N...]          Transaction counts (default: 1000,10000)",
  "  --workload NAME           mixed, simple or commodities (default: mixed)",
  "  --commodities N           Commodity count for commodities workload (default: 100)",
  "  --pattern ACCOUNT         Account pattern for rows and register stages",
  "  --stages LIST             baseline,parse,host,rows,register (default: all)",
  "  --mode MODE               retained,peak,profile or snapshot (default: retained)",
  "  --samples N               Fresh child processes per stage (default: 3)",
  "  --timeout-ms N            Per-child timeout (default: 120000)",
].join("\n");

function processError(command: string, reason: string, stderr: string): never {
  throw new Error(reason + ": " + command + (stderr.length > 0 ? "\n" + stderr : ""));
}

function childCommand(
  childPath: string,
  stage: MemoryStage,
  mode: MemoryMode,
  mainPath: string,
  pricesPath: string,
  profilePath: string,
  snapshotPath: string,
  pattern: string | undefined,
): readonly string[] {
  const args = [
    childPath,
    "--stage",
    stage,
    "--mode",
    mode,
    "--main",
    mainPath,
    "--prices",
    pricesPath,
    "--profile",
    profilePath,
    "--snapshot",
    snapshotPath,
  ];
  if (pattern !== undefined) {
    args.push("--pattern", pattern);
  }
  return args;
}

export function parseChildOutput(
  stdout: string,
  status: number | null,
  stderr: string,
  command = "memory child",
): ChildResult {
  if (status !== 0) {
    return processError(command, "Memory child exited with status " + String(status), stderr);
  }
  if (stderr.length > 0) {
    return processError(command, "Memory child wrote to stderr", stderr);
  }
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch (error) {
    return processError(command, "Memory child returned invalid JSON: " + String(error), stdout);
  }
  if (
    !isRecord(value) ||
    !isRecord(value.memory) ||
    !isRecord(value.metadata) ||
    !isRecord(value.roots)
  ) {
    return processError(command, "Memory child returned an invalid result shape", stdout);
  }
  const memory = value.memory;
  const metadata = value.metadata;
  const roots = value.roots;
  const memoryFields = ["heapUsed", "rss", "external", "arrayBuffers", "maxRSSBytes"];
  if (
    typeof value.stage !== "string" ||
    typeof value.mode !== "string" ||
    typeof value.durationMs !== "number" ||
    !Number.isFinite(value.durationMs) ||
    memoryFields.some(
      (field) => typeof memory[field] !== "number" || !Number.isFinite(memory[field]),
    ) ||
    typeof metadata.inputBytes !== "number" ||
    typeof metadata.transactions !== "number" ||
    Object.values(roots).some((root) => typeof root !== "boolean") ||
    (value.topAllocationStacks !== null && !Array.isArray(value.topAllocationStacks))
  ) {
    return processError(command, "Memory child returned an invalid result shape", stdout);
  }
  return value as unknown as ChildResult;
}

function runChild(args: readonly string[], mode: MemoryMode, timeoutMs: number): ChildResult {
  const nodeArgs = mode === "retained" ? ["--expose-gc", ...args] : [...args];
  const result = spawnSync(process.execPath, nodeArgs, {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  const command = [process.execPath, ...nodeArgs].join(" ");
  if (result.error) {
    const timeout = "code" in result.error && result.error.code === "ETIMEDOUT";
    return processError(
      command,
      timeout
        ? "Memory child timed out after " + timeoutMs + " ms"
        : "Memory child could not start",
      result.stderr ?? result.error.message,
    );
  }
  return parseChildOutput(result.stdout, result.status, result.stderr ?? "", command);
}

function medianMemory(samples: readonly ChildResult[]): ChildResult["memory"] {
  const field = (name: keyof ChildResult["memory"]): number =>
    median(samples.map((sample) => sample.memory[name]));
  return {
    heapUsed: field("heapUsed"),
    rss: field("rss"),
    external: field("external"),
    arrayBuffers: field("arrayBuffers"),
    maxRSSBytes: field("maxRSSBytes"),
  };
}

type MemoryTableRow = Pick<
  MemoryRow,
  "workload" | "transactions" | "stage" | "mode" | "medianDurationMs" | "medianMemory"
>;

export function renderMemoryTable(results: readonly MemoryTableRow[]): string {
  const header = [
    "workload",
    "transactions",
    "stage",
    "mode",
    "median ms",
    "heap checkpoint MiB",
    "RSS checkpoint MiB",
    "external checkpoint MiB",
    "buffers checkpoint MiB",
    "process max RSS MiB",
  ];
  const rows = results.map((row) => [
    row.workload,
    String(row.transactions),
    row.stage,
    row.mode,
    row.medianDurationMs.toFixed(1),
    (row.medianMemory.heapUsed / 1_048_576).toFixed(1),
    (row.medianMemory.rss / 1_048_576).toFixed(1),
    (row.medianMemory.external / 1_048_576).toFixed(1),
    (row.medianMemory.arrayBuffers / 1_048_576).toFixed(1),
    (row.medianMemory.maxRSSBytes / 1_048_576).toFixed(1),
  ]);
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, index) =>
        index < 4 ? cell.padEnd(widths[index] ?? 0) : cell.padStart(widths[index] ?? 0),
      )
      .join("  ");
  const rule = widths.map((width) => "-".repeat(width)).join("  ");
  return [line(header), rule, ...rows.map(line)].join("\n");
}

function saveReport(packageRoot: string, report: MemoryReport): string {
  const outputDirectory = join(packageRoot, "out", "memory");
  const runDirectory = join(outputDirectory, "runs", report.runId);
  mkdirSync(runDirectory, { recursive: true });
  const outputPath = join(runDirectory, "report.json");
  const json = JSON.stringify(report, null, 2) + "\n";
  const table = renderMemoryTable(report.results) + "\n";
  writeFileSync(outputPath, json);
  writeFileSync(join(outputDirectory, "latest.json"), json);
  writeFileSync(join(outputDirectory, "latest.txt"), table);
  return outputPath;
}

function gitOutput(repoRoot: string, ...args: string[]): string {
  return captureOutput({ file: "git", args: ["-C", repoRoot, ...args] }).trim();
}

export function executeMemoryBenchmark(options: MemoryOptions): MemoryReport {
  const packageRoot = resolve(import.meta.dirname, "..");
  const repoRoot = resolve(packageRoot, "..", "..");
  const outputDirectory = join(packageRoot, "out", "memory");
  const timestamp = new Date().toISOString();
  const runId =
    timestamp.replaceAll(":", "-").replace(/\.\d+Z$/, "Z") + "-" + randomUUID().slice(0, 8);
  const runDirectory = join(outputDirectory, "runs", runId);
  const journalRoot = join(runDirectory, "journals");
  const profilesDirectory = join(runDirectory, "profiles");
  const snapshotsDirectory = join(runDirectory, "snapshots");
  mkdirSync(journalRoot, { recursive: true });
  if (options.mode === "profile") {
    mkdirSync(profilesDirectory, { recursive: true });
  }
  if (options.mode === "snapshot") {
    mkdirSync(snapshotsDirectory, { recursive: true });
  }
  const childPath = join(import.meta.dirname, "memory-child.js");
  const commit = gitOutput(repoRoot, "rev-parse", "HEAD");
  const dirty = gitOutput(repoRoot, "status", "--porcelain").length > 0;
  const results: MemoryRow[] = [];

  for (const transactions of options.sizes) {
    const workload = createMemoryWorkload(options.workload, transactions, options.commodities);
    const journalDirectory = join(journalRoot, options.workload, String(transactions));
    mkdirSync(journalDirectory, { recursive: true });
    const mainPath = join(journalDirectory, "main.journal");
    const pricesPath = join(journalDirectory, "prices.journal");
    writeFileSync(mainPath, workload.main);
    writeFileSync(pricesPath, workload.prices);

    for (const stage of options.stages) {
      const samples: ChildResult[] = [];
      for (let sample = 0; sample < options.samples; sample += 1) {
        const stem = options.workload + "-" + transactions + "-" + stage + "-" + (sample + 1);
        const profilePath = join(profilesDirectory, stem + ".heapprofile");
        const snapshotPath = join(snapshotsDirectory, stem + ".heapsnapshot");
        const args = childCommand(
          childPath,
          stage,
          options.mode,
          mainPath,
          pricesPath,
          profilePath,
          snapshotPath,
          options.pattern,
        );
        process.stderr.write(
          options.workload + " " + transactions + " " + stage + " sample " + (sample + 1) + "\n",
        );
        samples.push(runChild(args, options.mode, options.timeoutMs));
      }
      results.push({
        workload: options.workload,
        transactions,
        stage,
        mode: options.mode,
        samples,
        medianDurationMs: median(samples.map((sample) => sample.durationMs)),
        medianMemory: medianMemory(samples),
      });
    }
  }

  return {
    timestamp,
    runId,
    commit,
    dirty,
    runtime: process.version,
    platform: platform(),
    release: release(),
    architecture: process.arch,
    cpuModel: cpus()[0]?.model ?? "",
    seed,
    flags: { ...options, pattern: options.pattern ?? null },
    results,
  };
}

function main(): void {
  let options: MemoryOptions;
  try {
    options = parseMemoryOptions(process.argv.slice(2));
  } catch (error) {
    if (error instanceof Error && error.message === "help") {
      process.stdout.write(helpText + "\n");
      return;
    }
    throw error;
  }
  const report = executeMemoryBenchmark(options);
  const packageRoot = resolve(import.meta.dirname, "..");
  const outputPath = saveReport(packageRoot, report);
  process.stdout.write(renderMemoryTable(report.results) + "\n");
  process.stdout.write(
    "Only compare process max RSS in peak mode; it includes imports and setup. Other cells are end-of-stage checkpoints. Retained checkpoints are post-GC live memory; peak checkpoints are recorded without forced GC. Profile and snapshot runs are diagnostic and their timings are not comparable.\n",
  );
  process.stdout.write("JSON report: " + outputPath + "\n");
}

if (process.argv[1] === import.meta.filename) {
  main();
}

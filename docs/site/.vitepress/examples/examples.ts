/*
 * The orchestrator pages show programs, and each program's output, from files in their examples
 * folder: `<name>.ts` and the `<name>.out.txt` it printed. A test runs every example again and
 * refuses an output file that is missing, stale or left over, so a page never shows an output its
 * example did not print. Each example runs as a reader would run it, with Node.js and the built
 * packages, in a fixed environment and a fresh copy of the folder's other files, so one that writes
 * a journal changes only its copy.
 */
import { execFile } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type ExampleRun = {
  readonly name: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The folders the run was given, which its output must not show. */
  readonly folders: readonly string[];
};

const outputSuffix = ".out.txt";
// A clock read with no fixed date, which would make the output depend on the day it ran.
const clockRead = /new Date\(\s*\)|Date\.now\(/;

function exampleNames(folder: string): readonly string[] {
  return readdirSync(folder)
    .filter((name) => name.endsWith(".ts"))
    .toSorted();
}

function outputNameOf(example: string): string {
  return `${example.slice(0, -".ts".length)}${outputSuffix}`;
}

/** The status a run exited with, from the error `execFile` gives, which is null for a run that exited 0. */
function exitCodeOf(error: { readonly code?: unknown } | null): number {
  if (error === null) {
    return 0;
  }
  return typeof error.code === "number" ? error.code : 1;
}

function runOne(folder: string, name: string): Promise<ExampleRun> {
  const work = mkdtempSync(join(tmpdir(), "ledgerlib-example-"));
  const home = mkdtempSync(join(tmpdir(), "ledgerlib-example-home-"));
  for (const file of readdirSync(folder)) {
    if (!file.endsWith(".ts") && !file.endsWith(outputSuffix)) {
      cpSync(join(folder, file), join(work, file), { recursive: true });
    }
  }
  const env = {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    TZ: "UTC",
    LANG: "C",
    LC_ALL: "C",
    NO_COLOR: "1",
  };
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(folder, name)],
      { cwd: work, env },
      (error, stdout, stderr) => {
        rmSync(work, { recursive: true, force: true });
        rmSync(home, { recursive: true, force: true });
        const exitCode = exitCodeOf(error);
        resolve({ name, exitCode, stdout, stderr, folders: [work, home] });
      },
    );
  });
}

/** Runs every example in `folder`, each in a fresh copy of the folder's other files. */
export function runExamples(folder: string): Promise<readonly ExampleRun[]> {
  return Promise.all(exampleNames(folder).map((name) => runOne(folder, name)));
}

function refusalOf(run: ExampleRun, source: string, repository: string): string | undefined {
  if (clockRead.test(source)) {
    return `${run.name}: reads the clock; give it a fixed date, such as new Date("2024-03-01T00:00:00Z").`;
  }
  if (run.exitCode !== 0) {
    return `${run.name}: exits ${String(run.exitCode)}; an example exits 0.`;
  }
  if (run.stderr !== "") {
    return `${run.name}: writes to standard error: ${run.stderr.trim()}`;
  }
  if (run.folders.some((folder) => run.stdout.includes(folder))) {
    return `${run.name}: prints a path of the folder it ran in.`;
  }
  if (run.stdout.includes(repository) || run.stdout.includes(tmpdir())) {
    return `${run.name}: prints a path of the repository or a temporary folder.`;
  }
  return undefined;
}

/** Runs the examples and gives every refusal of a run, in the order of the examples' names. */
async function runsAndRefusals(
  folder: string,
  repository: string,
): Promise<{ readonly runs: readonly ExampleRun[]; readonly refusals: readonly string[] }> {
  const runs = await runExamples(folder);
  const refusals = runs.flatMap(
    (run) => refusalOf(run, readFileSync(join(folder, run.name), "utf8"), repository) ?? [],
  );
  return { runs, refusals };
}

function leftOverOutputs(folder: string): readonly string[] {
  const examples = new Set(exampleNames(folder));
  return readdirSync(folder)
    .filter((name) => name.endsWith(outputSuffix))
    .filter((name) => !examples.has(`${name.slice(0, -outputSuffix.length)}.ts`))
    .toSorted();
}

/** Every reason the examples in `folder` and their output files do not agree; empty when they do. */
export async function checkExamples(
  folder: string,
  repository: string,
): Promise<readonly string[]> {
  const { runs, refusals } = await runsAndRefusals(folder, repository);
  const refused = new Set(refusals.map((refusal) => refusal.slice(0, refusal.indexOf(":"))));
  const outputs = runs
    .filter((run) => !refused.has(run.name))
    .flatMap((run) => {
      const output = outputNameOf(run.name);
      if (!existsSync(join(folder, output))) {
        return [`${run.name}: ${output} is missing; run pnpm examples:update.`];
      }
      return readFileSync(join(folder, output), "utf8") === run.stdout
        ? []
        : [
            `${run.name}: ${output} differs from what it prints; run pnpm examples:update and read the diff.`,
          ];
    });
  const leftOver = leftOverOutputs(folder).map(
    (name) => `${name}: no example ${name.slice(0, -outputSuffix.length)}.ts prints it.`,
  );
  return [...refusals, ...outputs, ...leftOver];
}

/**
 * Writes each example's output file from a fresh run and removes any output file with no example,
 * unless a run is refused, when it writes nothing and gives the refusals.
 */
export async function writeOutputs(folder: string, repository: string): Promise<readonly string[]> {
  const { runs, refusals } = await runsAndRefusals(folder, repository);
  if (refusals.length > 0) {
    return refusals;
  }
  for (const run of runs) {
    writeFileSync(join(folder, outputNameOf(run.name)), run.stdout);
  }
  for (const name of leftOverOutputs(folder)) {
    rmSync(join(folder, name));
  }
  return [];
}

function newestFileTime(folder: string): number {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => statSync(join(folder, name)))
    .filter((stats) => stats.isFile())
    .reduce((newest, stats) => Math.max(newest, stats.mtimeMs), 0);
}

/** The packages, of `names` under `repository`, whose built entry is older than a source file. */
export function staleBuilds(repository: string, names: readonly string[]): readonly string[] {
  return names.filter((name) => {
    const entry = join(repository, "packages", name, "dist", "index.js");
    return (
      !existsSync(entry) ||
      statSync(entry).mtimeMs < newestFileTime(join(repository, "packages", name, "src"))
    );
  });
}

/*
 * Runs a use case's run blocks through the built command-line tool, each in a copy of the use
 * case's folder, so a run that writes changes only its copy, and in an environment fixed so the
 * output is the same on any machine on any day. The journal lines each run read come from the
 * tool too: `print --json` with the run's own selection, matched to `transactions --json`.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunBlock } from "./blocks.ts";
import {
  reportRows,
  type PeriodicEntry,
  type ReportRow,
  type SelectedTransaction,
} from "./rows.ts";
import { outputLines, type LineRange, type SnapshotRow, type SnapshotRun } from "./snapshot.ts";

export const repositoryRoot = join(import.meta.dirname, "../../../..");
export const packagesFolder = join(repositoryRoot, "packages");
export const cliBin = join(packagesFolder, "cli/dist/bin.js");

export type ToolRun = { readonly status: number; readonly stdout: string; readonly stderr: string };

const keptWithValue = new Set([
  "-b",
  "--begin",
  "-e",
  "--end",
  "-p",
  "--period",
  "-j",
  "--journal",
]);
const droppedWithValue = new Set([
  "--depth",
  "-S",
  "--sort",
  "-X",
  "--exchange",
  "--now",
  "--config",
]);
const dropped = new Set([
  "-V",
  "--market",
  "-B",
  "--basis",
  "--flat",
  "--add-budget",
  "--unbudgeted",
  "--json",
  "--raw",
  "-D",
  "--daily",
  "-W",
  "--weekly",
  "-M",
  "--monthly",
  "--quarterly",
  "-Y",
  "--yearly",
]);
const selectingCommands = new Set(["balance", "register", "budget", "print"]);

// The budget's flags whose rows the explorer cannot yet read: they change which postings count
// toward a row, and the narrowing knows only the default. They mean nothing to another command.
const unreadBudgetFlags: ReadonlySet<string> = new Set(["--add-budget", "--unbudgeted"]);

/** Refuses a run whose report rows the explorer cannot light. Words after `--` are patterns. */
export function checkRowsReadable(argv: readonly string[]): void {
  const end = argv.indexOf("--");
  const flags = end === -1 ? argv : argv.slice(0, end);
  const flag = flags.find((word) => unreadBudgetFlags.has(word));
  if (flag !== undefined) {
    throw new Error(
      `ledgerlib ${argv.join(" ")}: the explorer cannot yet tell which lines a row of a budget with ${flag} read; leave it out.`,
    );
  }
}

/** Refuses a run whose output would depend on the day it is run. Words after `--` are patterns, not flags. */
export function checkClock(argv: readonly string[]): void {
  const end = argv.indexOf("--");
  const flags = end === -1 ? argv : argv.slice(0, end);
  const valued = flags.some((word) => ["-V", "--market", "-X", "--exchange"].includes(word));
  if ((valued || flags[0] === "instruments") && !flags.includes("--now")) {
    throw new Error(
      `ledgerlib ${argv.join(" ")} reads today's date; give it --now so the page does not change with the day.`,
    );
  }
}

/** The `print --json` words that select what a report's words select: its journals, patterns, payees and dates. */
export function selectionArgv(argv: readonly string[]): readonly string[] {
  const kept: string[] = ["print", "--json"];
  for (let index = 1; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    if (word === "--") {
      kept.push(...argv.slice(index));
      break;
    }
    if (keptWithValue.has(word)) {
      kept.push(word, argv[index + 1] ?? "");
      index += 1;
    } else if (droppedWithValue.has(word)) {
      index += 1;
    } else if (word.startsWith("-")) {
      if (!dropped.has(word)) {
        throw new Error(
          `The use-case runner does not know what ${word} selects; add it to runner.ts.`,
        );
      }
    } else {
      kept.push(word);
    }
  }
  return kept;
}

/** The span of the entry that holds a line: its first line to its last indented one. */
export function entryRange(text: string, file: string, line: number): LineRange {
  const lines = text.split("\n");
  const indented = (number: number): boolean => /^[ \t]+\S/.test(lines[number - 1] ?? "");
  let from = line;
  while (from > 1 && indented(from)) {
    from -= 1;
  }
  let to = line;
  while (to < lines.length && indented(to + 1)) {
    to += 1;
  }
  return { file, from, to };
}

/** Every periodic transaction of a journal. */
export function periodicRanges(text: string, file: string): readonly LineRange[] {
  return text
    .split("\n")
    .flatMap((line, index) => (line.startsWith("~") ? [entryRange(text, file, index + 1)] : []));
}

/** Every periodic transaction of a journal, with the accounts of its postings. */
export function periodicEntries(text: string, file: string): readonly PeriodicEntry[] {
  const lines = text.split("\n");
  return lines.flatMap((line, index) => {
    if (!line.startsWith("~")) {
      return [];
    }
    const range = entryRange(text, file, index + 1);
    const accounts = lines
      .slice(range.from, range.to)
      .map((posting) => posting.trim())
      .filter((posting) => !posting.startsWith(";"))
      .map((posting) => posting.split(/ {2,}|\t/)[0] ?? "");
    return [{ accounts, range }];
  });
}

/** The entry each diagnostic names, as the tool prints them: `file:line:column: severity: ...`. */
export function diagnosticRanges(
  stderr: string,
  journals: Readonly<Record<string, string>>,
): readonly LineRange[] {
  return [...stderr.matchAll(/^([\w-]+\.journal):(\d+):\d+: (?:error|warning):/gm)].flatMap(
    (match) => {
      const file = match[1] ?? "";
      const text = journals[file];
      return text === undefined ? [] : [entryRange(text, file, Number(match[2]))];
    },
  );
}

// By code unit, so the order is the same in every locale.
function byCodeUnit(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** The ranges once each, by file and then first line. */
export function sortedRanges(ranges: readonly LineRange[]): readonly LineRange[] {
  const seen = new Map(ranges.map((range) => [`${range.file}:${String(range.from)}`, range]));
  return [...seen.values()].toSorted((a, b) => byCodeUnit(a.file, b.file) || a.from - b.from);
}

/** The newest file under a folder that `keep` accepts, by its time of change. */
function newestFile(
  folder: string,
  keep: (name: string) => boolean,
): { readonly path: string; readonly time: number } {
  let found = { path: "", time: 0 };
  for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    const path = join(folder, name);
    const stat = statSync(path);
    if (stat.isFile() && keep(name) && stat.mtimeMs > found.time) {
      found = { path, time: stat.mtimeMs };
    }
  }
  return found;
}

/** The newest source file of each package whose build is older than it. */
function staleSources(packages: string): readonly string[] {
  return readdirSync(packages).flatMap((name) => {
    const source = join(packages, name, "src");
    const built = join(packages, name, "dist");
    try {
      statSync(built);
      statSync(source);
    } catch {
      return [];
    }
    const sources = newestFile(
      source,
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
    );
    return sources.time > newestFile(built, () => true).time ? [sources.path] : [];
  });
}

/**
 * Refuses to run when the command-line tool is not built, or a package's build is older than its
 * sources, so no snapshot is taken from a stale tool.
 */
export function checkBuildFresh(packages: string): void {
  try {
    statSync(join(packages, "cli/dist"));
  } catch {
    throw new Error("packages/cli/dist is missing; run pnpm build.");
  }
  const stale = staleSources(packages);
  if (stale.length > 0) {
    throw new Error(`The built packages are older than ${stale.join(", ")}; run pnpm build first.`);
  }
}

/** Runs the built tool once in a fresh copy of `folder`, in the fixed environment every block runs in. */
export async function runTool(
  folder: string,
  argv: readonly string[],
  bin: string,
): Promise<ToolRun> {
  const scratch = await mkdtemp(join(tmpdir(), "ledgerlib-use-case-"));
  const cwd = join(scratch, "case");
  const home = join(scratch, "home");
  try {
    await cp(folder, cwd, { recursive: true });
    await mkdir(home);
    const env = {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      TZ: "UTC",
      LANG: "C",
      LC_ALL: "C",
      NO_COLOR: "1",
      COLUMNS: "80",
    };
    const run = await new Promise<ToolRun>((resolve, reject) => {
      execFile(
        process.execPath,
        [bin, ...argv],
        { cwd, env, encoding: "utf8" },
        (error, stdout, stderr) => {
          if (error !== null && typeof error.code !== "number") {
            reject(error);
            return;
          }
          resolve({ status: error === null ? 0 : Number(error.code), stdout, stderr });
        },
      );
    });
    for (const place of [scratch, tmpdir(), repositoryRoot]) {
      if (run.stdout.includes(place) || run.stderr.includes(place)) {
        throw new Error(
          `ledgerlib ${argv.join(" ")} printed the path ${place}; a page must not show one.`,
        );
      }
    }
    return run;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

type PrintedRow = { readonly date: string; readonly payee: string; readonly postings: unknown };
type TransactionRow = PrintedRow & { readonly line: number };

const sameTransaction = (a: PrintedRow, b: PrintedRow): boolean =>
  a.date === b.date &&
  a.payee === b.payee &&
  JSON.stringify(a.postings) === JSON.stringify(b.postings);

function rowsOf(run: ToolRun, argv: readonly string[]): readonly Record<string, unknown>[] {
  if (run.status !== 0) {
    throw new Error(`ledgerlib ${argv.join(" ")} exited ${String(run.status)}: ${run.stderr}`);
  }
  return (JSON.parse(run.stdout) as { rows?: Record<string, unknown>[] }).rows ?? [];
}

// The lines a stream shows, without its last newlines.
function lineCount(text: string): number {
  const trimmed = text.replace(/\n+$/, "");
  return trimmed === "" ? 0 : trimmed.split("\n").length;
}

/** Runs every block of one use case, in parallel, and gives what its snapshot must hold, in page order. */
export async function runUseCase(
  folder: string,
  blocks: readonly RunBlock[],
  bin: string,
  // A page outside the use cases has no explorer to read its lines, so it may leave them out.
  options: { readonly linesRead: boolean } = { linesRead: true },
): Promise<readonly SnapshotRun[]> {
  const journals: Record<string, string> = Object.fromEntries(
    readdirSync(folder)
      .filter((name) => name.endsWith(".journal"))
      .map((name) => [name, readFileSync(join(folder, name), "utf8")]),
  );
  const listed = new Map<string, Promise<readonly TransactionRow[]>>();
  const transactionsOf = (file: string): Promise<readonly TransactionRow[]> => {
    const argv = ["transactions", "--json", file];
    const rows =
      listed.get(file) ??
      runTool(folder, argv, bin).then((run) => rowsOf(run, argv) as unknown as TransactionRow[]);
    listed.set(file, rows);
    return rows;
  };

  // The lines a run read, and for a run that succeeds the transactions it selected.
  const readOf = async (
    block: RunBlock,
    run: ToolRun,
  ): Promise<{
    readonly lines: readonly LineRange[];
    readonly selected: readonly SelectedTransaction[];
    readonly file: string;
  }> => {
    if (block.status !== 0) {
      return { lines: diagnosticRanges(run.stderr, journals), selected: [], file: "" };
    }
    const command = block.argv[0] ?? "";
    if (!selectingCommands.has(command)) {
      throw new Error(
        `The use-case runner does not know which lines ${command} reads (block "${block.id}").`,
      );
    }
    const files = block.argv.filter((word) => word.endsWith(".journal"));
    const file = files[0];
    if (
      file === undefined ||
      files.length > 1 ||
      block.argv.includes("-j") ||
      block.argv.includes("--journal")
    ) {
      throw new Error(`Block "${block.id}" must name one journal file for its lines to be read.`);
    }
    const argv = selectionArgv(block.argv);
    const printed = rowsOf(await runTool(folder, argv, bin), argv) as unknown as PrintedRow[];
    const rows = await transactionsOf(file);
    const ranges: LineRange[] = [];
    const selected: SelectedTransaction[] = [];
    let at = 0;
    for (const row of printed) {
      while (at < rows.length && !sameTransaction(rows[at] as TransactionRow, row)) {
        at += 1;
      }
      const match = rows[at];
      if (match === undefined) {
        throw new Error(
          `Block "${block.id}" printed a transaction that transactions --json does not list.`,
        );
      }
      const range = entryRange(journals[file] ?? "", file, match.line);
      ranges.push(range);
      selected.push({
        date: row.date,
        payee: row.payee,
        accounts: ((row.postings ?? []) as readonly { readonly account?: string }[]).map(
          (posting) => posting.account ?? "",
        ),
        range,
      });
      at += 1;
    }
    if (command === "budget") {
      ranges.push(...periodicRanges(journals[file] ?? "", file));
    }
    return { lines: ranges, selected, file };
  };

  // Each report row the shown output prints, from the report's own --json rows, with its lines.
  const rowsRead = async (
    block: RunBlock,
    run: ToolRun,
    read: Awaited<ReturnType<typeof readOf>>,
    lines: readonly LineRange[],
  ): Promise<{ readonly rows: readonly SnapshotRow[]; readonly decoration: readonly number[] }> => {
    // The output as the explorer shows it: a run that warns shows its warnings first, which are
    // decoration, then what it printed, without its last newlines.
    const warnings = block.warns ? lineCount(run.stderr) : 0;
    const text = run.stdout.replace(/\n+$/, "");
    const shown = text === "" ? [] : text.split("\n");
    const warned = Array.from({ length: warnings }, (_, index) => index + 1);
    if (block.status !== 0) {
      return { rows: [], decoration: [] };
    }
    if (shown.length === 0) {
      return { rows: [], decoration: warned };
    }
    const argv = [block.argv[0] ?? "", "--json", ...block.argv.slice(1)];
    const report = await runTool(folder, argv, bin);
    const answer = JSON.parse(report.stdout) as { readonly output?: unknown };
    if (typeof answer.output === "string" && answer.output !== run.stdout) {
      throw new Error(
        `Block "${block.id}" prints other output with --json, so its rows cannot be laid out.`,
      );
    }
    const periodic =
      block.argv[0] === "budget" ? periodicEntries(journals[read.file] ?? "", read.file) : [];
    try {
      const laid = reportRows(
        shown,
        rowsOf(report, argv) as unknown as ReportRow[],
        read.selected,
        periodic,
        lines,
      );
      return {
        rows: laid.rows.map((row) => ({
          ...row,
          output: { from: row.output.from + warnings, to: row.output.to + warnings },
        })),
        decoration: [...warned, ...laid.decoration.map((line) => line + warnings)],
      };
    } catch (error) {
      throw new Error(
        `Block "${block.id}": ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  };

  return Promise.all(
    blocks.map(async (block): Promise<SnapshotRun> => {
      checkClock(block.argv);
      // Only a use case's explorer reads rows; a page outside the use cases may run any command.
      if (options.linesRead) {
        checkRowsReadable(block.argv);
      }
      const run = await runTool(folder, block.argv, bin);
      if (run.status !== block.status) {
        throw new Error(
          `Block "${block.id}" exited ${String(run.status)}, but the page says ${String(block.status)}: ${run.stderr}`,
        );
      }
      if (run.status === 0 && run.stderr !== "" && !block.warns) {
        throw new Error(`Block "${block.id}" exited 0 but printed to stderr: ${run.stderr}`);
      }
      if (block.warns && run.stderr === "") {
        throw new Error(`Block "${block.id}" says it warns, but printed nothing to stderr.`);
      }
      // A page outside the use cases has no explorer, so its runs keep no lines read and no rows.
      const read = options.linesRead ? await readOf(block, run) : undefined;
      const lines = read === undefined ? [] : sortedRanges(read.lines);
      return {
        id: block.id,
        command: block.command,
        status: run.status,
        stdout: outputLines(run.stdout),
        stderr: outputLines(run.stderr),
        lines,
        ...(read === undefined ? {} : await rowsRead(block, run, read, lines)),
      };
    }),
  );
}

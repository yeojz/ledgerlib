/*
 * A use case's committed snapshot: what each run block printed when the built command-line tool
 * ran it, and the journal lines the run read. The site renders from it, so `docs:build` needs no
 * tool; the use-case test proves it equals a fresh run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A span of a journal's lines, first and last, counted from 1. */
export type LineRange = { readonly file: string; readonly from: number; readonly to: number };

/** A span of a run's shown output lines, first and last, counted from 1. */
export type OutputSpan = { readonly from: number; readonly to: number };

/** One report row of a run: the output lines it prints and the journal lines it read. */
export type SnapshotRow = {
  readonly output: OutputSpan;
  readonly lines: readonly LineRange[];
  /** Why the row lights the whole run's lines instead of its own, when it does. */
  readonly fallback?: string;
};

/** One run block's run. Output is kept split at line ends, so a final newline is a last empty line. */
export type SnapshotRun = {
  readonly id: string;
  readonly command: string;
  readonly status: number;
  readonly stdout: readonly string[];
  readonly stderr: readonly string[];
  /** The journal entries the run read: those its command selected, or those its diagnostics name. */
  readonly lines: readonly LineRange[];
  /**
   * Each report row the shown output prints, with the lines it read; none for a failing run. The
   * runner writes it for every run, and the use-case test proves the snapshot equals that run.
   */
  readonly rows?: readonly SnapshotRow[];
  /** The shown output lines no row prints: a rule, a total, a blank line between transactions. */
  readonly decoration?: readonly number[];
};

export type Snapshot = { readonly runs: readonly SnapshotRun[] };

export const snapshotFile = "runs.snapshot.json";

/** The snapshot as JSON; writeSnapshots then hands it to the repository's formatter. */
export function formatSnapshot(runs: readonly SnapshotRun[]): string {
  return `${JSON.stringify({ runs } satisfies Snapshot, null, 2)}\n`;
}

/** Output split at line ends: nothing printed is no lines, and a final newline a last empty line. */
export function outputLines(text: string): readonly string[] {
  return text === "" ? [] : text.split("\n");
}

/** The snapshot in a use case's folder; a folder without one is refused. */
export function readSnapshot(folder: string): Snapshot {
  const path = join(folder, snapshotFile);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`${path} is missing; run pnpm use-cases:update to write it.`);
  }
  return JSON.parse(text) as Snapshot;
}

/**
 * The text a run shows, as a terminal shows it: what it said on stderr, a failing run's diagnostics
 * or a run's warnings, then what it printed.
 */
export function shownText(run: SnapshotRun, firstLine: boolean): string {
  const printed = run.stderr.join("\n") + run.stdout.join("\n");
  const text = printed.replace(/\n+$/, "");
  return firstLine ? (text.split("\n")[0] ?? "") : text;
}

/*
 * Writes use cases' snapshots as `pnpm use-cases:update` keeps them: JSON from formatSnapshot,
 * then the repository's formatter over the files, so the formatter alone decides their layout and
 * `pnpm format:check` passes on a snapshot just written.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "./runner.ts";
import { formatSnapshot, snapshotFile, type SnapshotRun } from "./snapshot.ts";

const formatter = join(repositoryRoot, "node_modules/.bin/oxfmt");

/** Writes each folder's snapshot and formats them; gives the files written. */
export function writeSnapshots(
  snapshots: readonly { readonly folder: string; readonly runs: readonly SnapshotRun[] }[],
): readonly string[] {
  const files = snapshots.map(({ folder, runs }) => {
    const file = join(folder, snapshotFile);
    writeFileSync(file, formatSnapshot(runs));
    return file;
  });
  if (files.length > 0) {
    execFileSync(formatter, files, { stdio: "ignore" });
  }
  return files;
}

/** Whether the formatter leaves every one of these files as it is. */
export function formatterAccepts(files: readonly string[]): boolean {
  try {
    execFileSync(formatter, ["--check", ...files], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

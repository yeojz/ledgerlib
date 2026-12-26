import { readdirSync } from "node:fs";
import { join } from "node:path";

export const repositoryRoot = join(import.meta.dirname, "../../..");

// `out` holds the benchmark's generated journals, which are far too large for a fixture run.
const skippedDirectories: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".claude",
  "dist",
  "out",
]);

/** Paths relative to the root, sorted, so new fixture folders are covered without registration. */
export function listJournalFixtures(root: string): readonly string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter(
      (path) =>
        path.endsWith(".journal") &&
        !path.split("/").some((segment) => skippedDirectories.has(segment)),
    )
    .toSorted();
}

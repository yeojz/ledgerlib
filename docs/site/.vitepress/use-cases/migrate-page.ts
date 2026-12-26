/*
 * Moves pages from pasted outputs to run blocks, one page at a time: each pair that can be
 * converted runs through the built tool in a folder holding the page's shown journals and an empty
 * config file, and the page is converted only if every run prints what the page pastes. Without
 * --write it prints the converted page and changes nothing; with it, it writes the page and the
 * folder beside it, named for the page, with its journals and config file.
 *
 *   node docs/site/.vitepress/use-cases/migrate-page.ts guide/getting-started.md [--write]
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertPage } from "./convert-page.ts";
import { obstaclesOf, pastedPairs, shownJournals, type ShownJournal } from "./migration.ts";
import {
  checkBuildFresh,
  cliBin,
  packagesFolder,
  repositoryRoot,
  runTool,
  type ToolRun,
} from "./runner.ts";

/** Writes the page's shown journals and an empty config file into `folder`. */
function writeFolder(folder: string, journals: readonly ShownJournal[]): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "config.ledgerlib"), "");
  for (const journal of journals) {
    writeFileSync(join(folder, journal.file), journal.text);
  }
}

async function migrate(page: string, write: boolean): Promise<string> {
  const path = join(repositoryRoot, "docs/site", page);
  const markdown = readFileSync(path, "utf8");
  const journals = shownJournals(markdown);
  const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-migrate-"));
  try {
    writeFolder(scratch, journals);
    const runs = new Map<number, ToolRun>();
    for (const pair of pastedPairs(markdown)) {
      if (obstaclesOf(pair, journals).length === 0) {
        runs.set(pair.line, await runTool(scratch, pair.command.split(/\s+/).slice(1), cliBin));
      }
    }
    const converted = convertPage(markdown, runs);
    if (write) {
      writeFolder(path.slice(0, -".md".length), journals);
      writeFileSync(path, converted);
    }
    return converted;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

checkBuildFresh(packagesFolder);
const write = process.argv.includes("--write");
for (const page of process.argv.slice(2).filter((word) => word !== "--write")) {
  const converted = await migrate(page, write);
  process.stdout.write(write ? `${page}: converted\n` : `=== ${page}\n${converted}`);
}

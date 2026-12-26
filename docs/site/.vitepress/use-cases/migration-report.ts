/*
 * The migration report for the folders named on the command line: for each page, every pasted
 * command, the obstacles that keep it from becoming a run block, and, for one with none, how a
 * fresh run of the built tool compares with the output the page pastes. The run reads the page's
 * shown journals in a fresh folder with an empty config file, as a run block's folder would.
 * It writes nothing in the repository.
 *
 *   node docs/site/.vitepress/use-cases/migration-report.ts guide reference
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  obstaclesOf,
  pastedPairs,
  shownJournals,
  type PastedPair,
  type ShownJournal,
} from "./migration.ts";
import {
  checkBuildFresh,
  cliBin,
  packagesFolder,
  repositoryRoot,
  runTool,
  type ToolRun,
} from "./runner.ts";

const site = join(repositoryRoot, "docs/site");

function folderFor(journals: readonly ShownJournal[]): string {
  const folder = mkdtempSync(join(tmpdir(), "ledgerlib-migration-"));
  writeFileSync(join(folder, "config.ledgerlib"), "");
  for (const journal of journals) {
    writeFileSync(join(folder, journal.file), journal.text);
  }
  return folder;
}

/** How the run compares with the pasted output, in one line, and the difference when there is one. */
function comparison(pair: PastedPair, run: ToolRun): readonly string[] {
  const pasted = pair.output ?? "";
  const status = `exits ${String(run.status)}`;
  if (run.stdout === pasted && run.stderr === "") {
    return [`${status}; matches, standard output only`];
  }
  if (run.stderr + run.stdout === pasted) {
    return [
      `${status}; matches standard error then standard output, ${String(run.stderr.split("\n").length - 1)} line(s) on standard error`,
    ];
  }
  if (run.stdout === "" && run.stderr === pasted) {
    return [`${status}; matches, standard error only`];
  }
  return [
    `${status}; DIFFERS from the pasted output`,
    "pasted:",
    ...pasted.split("\n").map((text) => `    | ${text}`),
    "standard error:",
    ...run.stderr.split("\n").map((text) => `    | ${text}`),
    "standard output:",
    ...run.stdout.split("\n").map((text) => `    | ${text}`),
  ];
}

async function reportPage(folder: string, name: string): Promise<readonly string[]> {
  const markdown = readFileSync(join(site, folder, name), "utf8");
  const journals = shownJournals(markdown);
  const pairs = pastedPairs(markdown);
  if (pairs.length === 0) {
    return [];
  }
  const lines = [
    `## ${folder}/${name}`,
    "",
    `Shown journals: ${journals.map((j) => j.file).join(", ") || "none"}`,
    "",
  ];
  for (const pair of pairs) {
    lines.push(`- line ${String(pair.line)}: \`${pair.command}\``);
    const obstacles = obstaclesOf(pair, journals);
    if (obstacles.length > 0) {
      lines.push(...obstacles.map((obstacle) => `  - not converted: ${obstacle}`));
      continue;
    }
    const scratch = folderFor(journals);
    try {
      const run = await runTool(scratch, pair.command.split(/\s+/).slice(1), cliBin);
      lines.push(
        ...comparison(pair, run).map((text, index) =>
          index === 0 ? `  - ${text}` : `      ${text}`,
        ),
      );
    } catch (error) {
      lines.push(
        `  - refused by the runner: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  lines.push("");
  return lines;
}

checkBuildFresh(packagesFolder);
const report: string[] = ["# Migration report", ""];
for (const folder of process.argv.slice(2)) {
  for (const name of readdirSync(join(site, folder))
    .filter((file) => file.endsWith(".md"))
    .toSorted()) {
    report.push(...(await reportPage(folder, name)));
  }
}
process.stdout.write(`${report.join("\n")}\n`);

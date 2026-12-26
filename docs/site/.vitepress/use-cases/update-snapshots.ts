/*
 * Writes each use case's snapshot from a fresh run of its run blocks through the built
 * command-line tool, and the snapshot of each other page that holds run blocks, without lines
 * read. `pnpm use-cases:update` builds the packages first and runs this.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readUseCaseBlocks } from "./blocks.ts";
import { runPages } from "./run-pages.ts";
import { checkBuildFresh, cliBin, packagesFolder, repositoryRoot, runUseCase } from "./runner.ts";
import { writeSnapshots } from "./snapshot-write.ts";
import { useCaseSlugs, useCasesDirectory } from "./use-case-files.ts";

checkBuildFresh(packagesFolder);
const useCases = await Promise.all(
  useCaseSlugs(useCasesDirectory).map(async (slug) => {
    const { runs } = readUseCaseBlocks(readFileSync(join(useCasesDirectory, `${slug}.md`), "utf8"));
    const folder = join(useCasesDirectory, slug);
    return { folder, runs: await runUseCase(folder, runs, cliBin) };
  }),
);
const site = join(repositoryRoot, "docs/site");
const pages = await Promise.all(
  runPages(site).map(async (page) => {
    const { runs } = readUseCaseBlocks(readFileSync(join(site, page), "utf8"));
    const folder = join(site, page.slice(0, -".md".length));
    return { folder, runs: await runUseCase(folder, runs, cliBin, { linesRead: false }) };
  }),
);
for (const file of writeSnapshots([...useCases, ...pages])) {
  process.stdout.write(`${file.slice(file.indexOf("docs/site/"))}\n`);
}

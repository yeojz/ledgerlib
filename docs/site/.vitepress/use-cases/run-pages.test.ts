/*
 * A page outside the use cases may show its commands as run blocks too. This test finds each such
 * page and holds it to what a use case is held to, lines read aside: its snapshot equals a fresh
 * run of its blocks through the built command-line tool, and its journal blocks are its folder's
 * journals. `pnpm use-cases:update` writes the snapshots.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readUseCaseBlocks } from "./blocks.ts";
import { runPages } from "./run-pages.ts";
import { checkBuildFresh, cliBin, packagesFolder, repositoryRoot, runUseCase } from "./runner.ts";
import { readSnapshot, type SnapshotRun } from "./snapshot.ts";

const site = join(repositoryRoot, "docs/site");
const fence = "```";

describe("runPages", () => {
  it("finds the pages outside the use cases and the site's code that hold a run or journal block", () => {
    const root = mkdtempSync(join(tmpdir(), "ledgerlib-run-pages-"));
    const files: Record<string, string> = {
      "guide/a.md": `${fence}ledgerlib-run a\nledgerlib balance a.journal\n${fence}\n`,
      "guide/b.md": `${fence}sh\nledgerlib balance b.journal\n${fence}\n`,
      "reference/deep/c.md": `${fence}ledgerlib-journal c.journal\n\n${fence}\n`,
      "use-cases/d.md": `${fence}ledgerlib-run d\nledgerlib balance d.journal\n${fence}\n`,
      ".vitepress/e.md": `${fence}ledgerlib-run e\nledgerlib balance e.journal\n${fence}\n`,
      "index.md": "# Home\n",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    expect(runPages(root)).toEqual(["guide/a.md", "reference/deep/c.md"]);
  });
});

const pages = runPages(site);
const fresh = new Map<string, readonly SnapshotRun[]>();

beforeAll(async () => {
  checkBuildFresh(packagesFolder);
  const results = await Promise.all(
    pages.map(async (path) => {
      const blocks = readUseCaseBlocks(readFileSync(join(site, path), "utf8")).runs;
      const folder = join(site, path.slice(0, -".md".length));
      return [path, await runUseCase(folder, blocks, cliBin, { linesRead: false })] as const;
    }),
  );
  for (const [path, snapshot] of results) {
    fresh.set(path, snapshot);
  }
}, 20_000);

it("finds the pages moved to run blocks", () => {
  expect(pages).toEqual(["guide/getting-started.md", "guide/journal-syntax.md"]);
});

describe.each(pages)("%s", (page) => {
  const folder = join(site, page.slice(0, -".md".length));
  const { runs, journals } = readUseCaseBlocks(readFileSync(join(site, page), "utf8"));

  it("has a folder of its own with an empty config file", () => {
    expect(readFileSync(join(folder, "config.ledgerlib"), "utf8")).toBe("");
  });

  it("shows each journal of its folder, and only those", () => {
    const held = readdirSync(folder).filter((name) => name.endsWith(".journal"));
    expect(journals.map((journal) => journal.file).toSorted()).toEqual(held.toSorted());
  });

  it("has a snapshot equal to a fresh run of its blocks", () => {
    expect(existsSync(join(folder, "runs.snapshot.json"))).toBe(true);
    expect(readSnapshot(folder).runs).toEqual(fresh.get(page));
    expect(readSnapshot(folder).runs.map((run) => run.id)).toEqual(runs.map((run) => run.id));
  });
});

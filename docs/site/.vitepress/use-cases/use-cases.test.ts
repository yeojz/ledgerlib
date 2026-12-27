/*
 * Every output the explorer shows comes from a use case's committed snapshot. This test runs each
 * source's run blocks again through the built command-line tool and requires the snapshot to equal
 * the fresh run, so a change to the tool that changes an explorer fails here until the snapshot is
 * updated with `pnpm use-cases:update`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readUseCaseBlocks } from "./blocks.ts";
import { checkBuildFresh, cliBin, packagesFolder, runUseCase } from "./runner.ts";
import { layoutIssues, unlitReads } from "./rows.ts";
import { readSnapshot, snapshotFile, type SnapshotRun } from "./snapshot.ts";
import { formatterAccepts } from "./snapshot-write.ts";
import { buildUseCaseData } from "./use-case-data.ts";
import { readUseCaseInput, useCaseSlugs, useCasesDirectory } from "./use-case-files.ts";
import loader from "./use-cases.data.ts";

const pages = useCaseSlugs(useCasesDirectory);
const folders = readdirSync(useCasesDirectory).filter((name) =>
  statSync(join(useCasesDirectory, name)).isDirectory(),
);

/**
 * How many report rows of each use case light the whole run's lines because their own cannot be
 * settled. A change to the count is a change to what a reader sees, so it is written here.
 */
const expectedFallbacks: Readonly<Record<string, number>> = {
  "dinner-with-friends": 0,
  "everyday-ledger": 0,
  investments: 0,
  "monthly-budget": 0,
  mortgage: 0,
  "shared-expenses": 0,
  subscriptions: 0,
  "travel-currencies": 0,
};

/** The time the fresh runs of every page may take together, in parallel. */
const runBudgetMs = 20_000;
const fresh = new Map<string, readonly SnapshotRun[]>();

beforeAll(async () => {
  checkBuildFresh(packagesFolder);
  const runs = await Promise.all(
    pages.map(async (slug) => {
      const markdown = readFileSync(join(useCasesDirectory, `${slug}.md`), "utf8");
      return [
        slug,
        await runUseCase(join(useCasesDirectory, slug), readUseCaseBlocks(markdown).runs, cliBin),
      ] as const;
    }),
  );
  for (const [slug, run] of runs) {
    fresh.set(slug, run);
  }
}, runBudgetMs);

it("finds the use cases", () => {
  expect(pages.length).toBeGreaterThan(0);
});

it("gives every data folder a source", () => {
  expect(folders.filter((folder) => !pages.includes(folder))).toEqual([]);
});

it("loads the explorer's data for every use case, in name order", () => {
  expect(loader.load().map((useCase) => useCase.slug)).toEqual(pages);
});

describe.each(pages)("%s", (slug) => {
  const folder = join(useCasesDirectory, slug);
  const markdown = readFileSync(join(useCasesDirectory, `${slug}.md`), "utf8");
  const { runs, journals } = readUseCaseBlocks(markdown);

  it("has a data folder with a pinned, empty config", () => {
    expect(folders).toContain(slug);
    expect(readFileSync(join(folder, "config.ledgerlib"), "utf8")).toBe("");
  });

  it("names every journal in its folder in a journal block or a run block", () => {
    const named = new Set([
      ...journals.map((journal) => journal.file),
      ...runs.flatMap((run) => run.argv.filter((word) => word.endsWith(".journal"))),
    ]);
    const files = readdirSync(folder).filter((name) => name.endsWith(".journal"));
    expect(files.filter((file) => !named.has(file))).toEqual([]);
  });

  it("runs only journals its folder holds", () => {
    const files = new Set(readdirSync(folder));
    const named = runs.flatMap((run) => run.argv.filter((word) => word.endsWith(".journal")));
    expect(named.filter((file) => !files.has(file))).toEqual([]);
  });

  it("gives the explorer a question for every run block, from its source, journals and snapshot", () => {
    const data = buildUseCaseData(readUseCaseInput(useCasesDirectory, slug));
    expect(data.questions.map((question) => question.id)).toEqual(runs.map((run) => run.id));
  });

  it("opens with a short answer and offers just two follow-up reports", () => {
    const data = buildUseCaseData(readUseCaseInput(useCasesDirectory, slug));
    const reports = data.questions.filter((question) => question.section === "Questions");
    expect(reports).toHaveLength(3);
    expect(reports[0]?.status).toBe(0);
    expect(reports[0]?.captionHtml).toMatch(/^<strong>[^<]+<\/strong>/);
  });

  it("says Covered Fully exactly when ledgerlib answers every question it asks", () => {
    const data = buildUseCaseData(readUseCaseInput(useCasesDirectory, slug));
    const asked = data.questions.filter((question) => question.section === "Questions");
    const answered = asked.every((question) => question.status === 0);
    expect(data.covered).toBe(answered ? "Fully" : "Partly");
  });

  it("lays out each shown line as one row's or decoration, and lights only lines its run read", () => {
    expect(
      readSnapshot(folder).runs.flatMap((run) =>
        layoutIssues(run).map((issue) => `${run.id}: ${issue}`),
      ),
    ).toEqual([]);
  });

  it("lights every line a register by posting or a print run read from one row or another", () => {
    expect(
      readSnapshot(folder).runs.flatMap((run) =>
        unlitReads(run).map((range) => `${run.id}: ${range.file} ${String(range.from)}`),
      ),
    ).toEqual([]);
  });

  it("falls back to the whole run's lines for as many rows as it expects", () => {
    const fallbacks = readSnapshot(folder).runs.flatMap((run) =>
      (run.rows ?? []).filter((row) => row.fallback !== undefined),
    );
    expect(fallbacks.length).toBe(expectedFallbacks[slug]);
  });

  it("has a snapshot the formatter leaves as it is, as pnpm use-cases:update writes it", () => {
    expect(formatterAccepts([join(folder, snapshotFile)])).toBe(true);
  });

  it("has a snapshot that equals a fresh run of every block, none missing and none left over", () => {
    expect(readSnapshot(folder).runs).toEqual(fresh.get(slug));
  });
});

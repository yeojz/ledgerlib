import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * The saved outputs' own checks run in the hooks of the test files that use them, and vitest
 * runs no hooks for a file whose every test is skipped, nor for a file that is gone. So this
 * reads those files as text: none may skip, focus or condition a test, and every saved file
 * must belong to exactly one test file that still saves to it.
 */

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

function filesUnder(directory: string, keep: (name: string) => boolean): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      return name === "node_modules" || name === "dist" ? [] : filesUnder(path, keep);
    }
    return keep(name) ? [path] : [];
  });
}

/** A modifier that would stop some of a file's tests, or all of them, from running. */
const disabling = /\b(?:it|test|describe|suite)\s*\.\s*(?:skip|only|todo|skipIf|runIf)\b/u;

/** Each `savedOutputs(join(import.meta.dirname, "<directory>"), "<name>", ...)` in a source. */
const savedCall =
  /savedOutputs\(\s*join\(\s*import\.meta\.dirname,\s*"([^"]+)"\s*\),\s*"([^"]+)"/gu;

type SavedUse = { readonly file: string; readonly saved: string };

/** The saved files a test file writes to, as `<directory>/<name>` relative to the repository. */
function savedUses(file: string, source: string): readonly SavedUse[] {
  return [...source.matchAll(savedCall)].map(([, directory = "", name = ""]) => ({
    file,
    saved: relative(repositoryRoot, join(resolve(dirname(file), directory), name)),
  }));
}

/** The lines of a source that disable a test, with their numbers. */
function disablingLines(source: string): readonly string[] {
  return source
    .split("\n")
    .flatMap((line, index) =>
      disabling.test(line) ? [`${String(index + 1)}: ${line.trim()}`] : [],
    );
}

/** Every saved file's `<directory>/<name>`. */
function savedNames(paths: readonly string[]): readonly string[] {
  return [
    ...new Set(paths.map((path) => relative(repositoryRoot, path).replace(/\.json$/u, ""))),
  ].toSorted();
}

const testFiles = filesUnder(join(repositoryRoot, "packages"), (name) => name.endsWith(".test.ts"));
const thisFile = fileURLToPath(import.meta.url);
const users = testFiles
  .filter((file) => file !== thisFile)
  .map((file) => ({ file, source: readFileSync(file, "utf8") }))
  .filter(({ file, source }) => savedUses(file, source).length > 0);

const savedFiles = readdirSync(join(repositoryRoot, "packages")).flatMap((pkg) => {
  const directory = join(repositoryRoot, "packages", pkg, "test-support", "saved");
  try {
    return filesUnder(directory, (name) => name.endsWith(".json"));
  } catch {
    return [];
  }
});

describe("the files that save outputs", () => {
  it("are found, so the checks below read something", () => {
    expect(users.length).toBeGreaterThanOrEqual(13);
    expect(savedFiles.length).toBeGreaterThanOrEqual(13);
  });

  it.each(users.map(({ file, source }) => [relative(repositoryRoot, file), source] as const))(
    "%s skips, focuses and conditions no test, so its hooks check every saved output",
    (_, source) => {
      expect(disablingLines(source)).toEqual([]);
    },
  );

  it("each save to a saved file that exists, and each saved file has exactly one test file", () => {
    const uses = users.flatMap(({ file, source }) => savedUses(file, source));
    const byName = Map.groupBy(uses, (use) => use.saved);
    const names = savedNames(savedFiles);
    expect([...byName.keys()].toSorted()).toEqual(names);
    for (const [name, found] of byName) {
      expect(
        found.map((use) => relative(repositoryRoot, use.file)),
        name,
      ).toHaveLength(1);
    }
  });
});

describe("the static checks of saved outputs", () => {
  it("find every way to disable a test", () => {
    for (const line of [
      'describe.skip("x", () => {});',
      'it.skip("x", () => {});',
      'it.only("x", () => {});',
      'it.todo("x");',
      'it.skipIf(true)("x", () => {});',
      'test.runIf(false)("x", () => {});',
      'it.skip.each([1])("x %s", () => {});',
      'describe.only("x", () => {});',
    ]) {
      expect(disablingLines(line), line).toHaveLength(1);
    }
    expect(
      disablingLines('it("skips nothing", () => skip());\nit.each([1])("x", () => {});'),
    ).toEqual([]);
  });

  it("name a saved file by its directory and name", () => {
    const file = join(repositoryRoot, "packages/plugins/src/lots/lots-views.test.ts");
    const source =
      'const saved = savedOutputs(\n  join(import.meta.dirname, "../../test-support/saved"),\n  "lots-views",\n);';
    expect(savedUses(file, source)).toEqual([
      { file, saved: "packages/plugins/test-support/saved/lots-views" },
    ]);
    const saved = join(repositoryRoot, "packages/plugins/test-support/saved");
    expect(savedNames([join(saved, "lots-views.json")])).toEqual([
      "packages/plugins/test-support/saved/lots-views",
    ]);
  });
});

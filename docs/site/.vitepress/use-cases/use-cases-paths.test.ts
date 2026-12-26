import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import paths from "../../use-cases/[slug].paths.ts";
import { readUseCaseSource } from "./source.ts";
import { readUseCaseInput, useCaseSlugs, useCasesDirectory } from "./use-case-files.ts";

describe("the explorer's route", () => {
  it("gives each use case a page, with its slug, title and summary", () => {
    const expected = useCaseSlugs(useCasesDirectory).map((slug) => {
      const source = readUseCaseSource(readUseCaseInput(useCasesDirectory, slug).source);
      return { params: { slug, title: source.title, summary: source.summary } };
    });
    expect(paths.paths()).toEqual(expected);
  });
});

describe("useCaseSlugs", () => {
  it("names each source in name order, leaving out the gallery, the route and the folders", () => {
    const directory = mkdtempSync(join(tmpdir(), "use-cases-"));
    try {
      for (const name of ["c.md", "a.md", "index.md", "[slug].md", "[slug].paths.ts", "b.md"]) {
        writeFileSync(join(directory, name), "");
      }
      mkdirSync(join(directory, "a"));
      expect(useCaseSlugs(directory)).toEqual(["a", "b", "c"]);
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});

/*
 * Where the use cases live: each one's source, `docs/site/use-cases/<slug>.md`, and its folder of
 * journals and snapshot beside it. The gallery's `index.md` and the explorer's `[slug].md` route
 * share the folder, so they are not sources.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readSnapshot } from "./snapshot.ts";
import type { UseCaseInput } from "./use-case-data.ts";

export const useCasesDirectory = join(import.meta.dirname, "../../use-cases");

/** The slug of every use case, from its source's file name, in name order, as Node lists a folder. */
export function useCaseSlugs(directory: string): readonly string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".md") && name !== "index.md" && !name.startsWith("["))
    .map((name) => name.replace(/\.md$/, ""));
}

/** A use case's source, journals and snapshot, read from its files. */
export function readUseCaseInput(directory: string, slug: string): UseCaseInput {
  const folder = join(directory, slug);
  return {
    slug,
    source: readFileSync(join(directory, `${slug}.md`), "utf8"),
    journals: Object.fromEntries(
      readdirSync(folder)
        .filter((name) => name.endsWith(".journal"))
        .map((name) => [name, readFileSync(join(folder, name), "utf8")]),
    ),
    snapshot: readSnapshot(folder),
  };
}

/*
 * The pages outside the use cases whose commands are run blocks: each shows its outputs from a
 * snapshot in a folder beside it, named for the page, as a use case does. They carry no lines
 * read, since no explorer reads them.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readUseCaseBlocks } from "./blocks.ts";

// The use cases have their own test and update, and the site's code holds no page.
const skipped = new Set(["use-cases", ".vitepress"]);

function markdownFiles(root: string, folder: string): readonly string[] {
  return readdirSync(join(root, folder)).flatMap((name) => {
    const path = folder === "" ? name : `${folder}/${name}`;
    if (statSync(join(root, path)).isDirectory()) {
      return skipped.has(path) ? [] : markdownFiles(root, path);
    }
    return name.endsWith(".md") ? [path] : [];
  });
}

/** The pages under `site`, as paths from it, that hold a run block or a journal block. */
export function runPages(site: string): readonly string[] {
  return markdownFiles(site, "")
    .filter((page) => {
      const { runs, journals } = readUseCaseBlocks(readFileSync(join(site, page), "utf8"));
      return runs.length + journals.length > 0;
    })
    .toSorted();
}

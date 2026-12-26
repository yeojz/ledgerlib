/*
 * VitePress builds one explorer page for each use case from this route: `/use-cases/<slug>`, from
 * the source `<slug>.md` beside it, which the site does not build as a page of its own.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readUseCaseSource } from "../.vitepress/use-cases/source.ts";
import { useCaseSlugs, useCasesDirectory } from "../.vitepress/use-cases/use-case-files.ts";

export default {
  paths(): { params: { slug: string; title: string; summary: string } }[] {
    return useCaseSlugs(useCasesDirectory).map((slug) => {
      const { title, summary } = readUseCaseSource(
        readFileSync(join(useCasesDirectory, `${slug}.md`), "utf8"),
      );
      return { params: { slug, title, summary } };
    });
  },
};

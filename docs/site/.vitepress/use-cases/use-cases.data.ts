/*
 * VitePress runs this loader at build time and hands the gallery and each explorer page what it
 * returns. It reads only committed files, each use case's source, journals and snapshot, so the
 * site needs no build of the packages for them, and nothing of ledgerlib runs in the browser.
 */
import { buildUseCaseData, type UseCaseData } from "./use-case-data.ts";
import { readUseCaseInput, useCaseSlugs, useCasesDirectory } from "./use-case-files.ts";

export default {
  watch: [
    "../../use-cases/*.md",
    "../../use-cases/*/*.journal",
    "../../use-cases/*/runs.snapshot.json",
  ],
  load(): readonly UseCaseData[] {
    return useCaseSlugs(useCasesDirectory).map((slug) =>
      buildUseCaseData(readUseCaseInput(useCasesDirectory, slug)),
    );
  },
};

// VitePress replaces this module's exports with the data `load` returned.
export declare const data: readonly UseCaseData[];

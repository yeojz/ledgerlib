import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { negativeCases } from "../../../../packages/core/conformance/negative-cases.ts";
import {
  registerEntries,
  sharedRefusalsAnchor,
} from "../../../../packages/core/test-support/compatibility-register.ts";
import { readUseCaseBlocks } from "./blocks.ts";

const site = join(import.meta.dirname, "../..");

/** Every page of the site, as a path from it, leaving out the site's own code. */
function sitePages(): readonly string[] {
  return readdirSync(site, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter((path) => path.endsWith(".md") && !path.startsWith(".vitepress/"));
}

/**
 * The journals a run block written to exit 1 names, as paths from the repository root. A run
 * block's paths are in the folder named for its page, and a `-j name=path` word names one too.
 */
function refusedJournals(): readonly string[] {
  return sitePages()
    .flatMap((page) => {
      const folder = `docs/site/${page.replace(/\.md$/, "")}`;
      return readUseCaseBlocks(readFileSync(join(site, page), "utf8"))
        .runs.filter((run) => run.status === 1)
        .flatMap((run) => run.argv)
        .map((word) => word.slice(word.indexOf("=") + 1))
        .filter((word) => word.endsWith(".journal"))
        .map((journal) => `${folder}/${journal}`);
    })
    .filter((journal, index, all) => all.indexOf(journal) === index)
    .toSorted();
}

const negativeFixtures = new Set(negativeCases.map((negativeCase) => negativeCase.fixture));
const acceptedByLedger = new Set(
  registerEntries
    .filter((entry) => entry.anchor !== sharedRefusalsAnchor)
    .flatMap((entry) => entry.fixtures),
);

describe("a journal a run block shows refused", () => {
  const journals = refusedJournals();

  it("is found on the pages", () => {
    expect(journals).toContain("docs/site/guide/getting-started/unbalanced.journal");
  });

  it.each(journals)("%s is classified as ledger refuses it or accepts it", (journal) => {
    const classified = negativeFixtures.has(journal) || acceptedByLedger.has(journal);
    expect(
      classified,
      `${journal} is refused on its page but not classified. Run it through ledger 3.4.1 (ledger -f ${journal} bal). If ledger refuses it too, list it in packages/core/conformance/negative-cases.ts with ledger's message and under the register's refused-by-both entry; if ledger accepts it, cite it in packages/core/test-support/compatibility-register.ts under the entry that explains why ledgerlib refuses it.`,
    ).toBe(true);
  });
});

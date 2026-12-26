import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listJournalFixtures, repositoryRoot } from "../conformance/journal-fixtures.js";
import { negativeCases } from "../conformance/negative-cases.js";
import {
  registerEntries,
  sectionAnchors,
  sharedRefusalsAnchor,
  sitePath,
} from "../test-support/compatibility-register.js";
import {
  headingAnchors,
  levelThreeSections,
  linkedAnchors,
  linkedPages,
  provenanceRows,
  sectionLines,
  tableBodyRows,
  tableCells,
} from "../test-support/markdown-reading.js";

const siteDirectory = join(repositoryRoot, "docs/site");
const registerPath = "/reference/compatibility";
const differencesTitle = "Differences from ledger";
const register = readFileSync(join(siteDirectory, "reference/compatibility.md"), "utf8");
const rows = provenanceRows(readFileSync(join(repositoryRoot, "PROVENANCE.md"), "utf8"));
/** How a PROVENANCE note opens when its row records a difference from ledger. */
const differenceMarker = /^(Deliberate difference|Known gap): /;

/** Each page of the site by its path, such as `/features/periods`, with its markdown. */
function sitePages(): ReadonlyMap<string, string> {
  const files = readdirSync(siteDirectory, { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".md") &&
      !sitePath(file)
        .split("/")
        .some((part) => part.startsWith(".")),
  );
  return new Map(
    files.map((file) => [sitePath(file), readFileSync(join(siteDirectory, file), "utf8")]),
  );
}

const pages = sitePages();
const entrySections = levelThreeSections(register);
const entryAnchors = entrySections.flatMap((section) => headingAnchors(`### ${section.heading}`));
/** The pages each entry's See paragraph names, by the entry's anchor. */
const seePages = new Map(
  entrySections.map((section) => [
    headingAnchors(`### ${section.heading}`)[0] ?? "",
    linkedPages(
      section.body.split(/\n\s*\n/).find((paragraph) => paragraph.startsWith("See ")) ?? "",
      registerPath,
    ),
  ]),
);
const citedFixtures = new Set(registerEntries.flatMap((entry) => entry.fixtures));
const citedBehaviours = registerEntries.flatMap((entry) => entry.provenanceBehaviours);
const negativeFixtures = negativeCases.map((negativeCase) => negativeCase.fixture);
const invalidFixtures = listJournalFixtures(
  join(repositoryRoot, "packages/core/fixtures/invalid"),
).map((name) => `packages/core/fixtures/invalid/${name}`);

/** The register anchors the page links from its differences section. */
function differenceLinks(page: string, markdown: string): readonly string[] {
  return linkedAnchors(
    (sectionLines(markdown, differencesTitle) ?? []).join("\n"),
    page,
    registerPath,
  );
}

/** Pages whose differences are written as prose, with no table rows to link from. */
const prosePages = [...pages].filter(([, markdown]) => {
  const lines = sectionLines(markdown, differencesTitle);
  return lines !== undefined && tableBodyRows(lines).length === 0;
});

describe("sitePath", () => {
  it("reads a path with Windows separators as the site path", () => {
    expect(sitePath("features\\accounts.md")).toBe("/features/accounts");
  });

  it("reads a path with forward slashes the same way", () => {
    expect(sitePath("features/accounts.md")).toBe("/features/accounts");
  });
});

describe("linkedAnchors", () => {
  it("resolves each relative link against the page that makes it", () => {
    const text = "[a](../reference/compatibility.md#a) and [b](compatibility.md#b)";
    expect(linkedAnchors(text, "/commands/balance", registerPath)).toEqual(["a"]);
    expect(linkedAnchors(text, "/reference/index", registerPath)).toEqual(["a", "b"]);
    expect(linkedAnchors(text, "/commands/mcp-server/reading", registerPath)).toEqual([]);
    expect(
      linkedAnchors(
        "[c](../../reference/compatibility.md#c)",
        "/commands/mcp-server/reading",
        registerPath,
      ),
    ).toEqual(["c"]);
  });

  it("leaves out a link that climbs above the site root", () => {
    expect(
      linkedAnchors("[c](../../reference/compatibility.md#c)", "/commands/balance", registerPath),
    ).toEqual([]);
    expect(linkedPages("[c](../../features/periods.md#c)", "/commands/balance")).toEqual([]);
  });

  it("leaves out a link to another page or one with no anchor", () => {
    const text = "[a](../reference/diagnostics.md#a), [b](../reference/compatibility.md)";
    expect(linkedAnchors(text, "/commands/balance", registerPath)).toEqual([]);
  });
});

describe("linkedPages", () => {
  it("gives the site path of each page section a relative link names", () => {
    const text = "See [a](../features/periods.md#a), [b](lots.md#b) and [c](../commands/index.md).";
    expect(linkedPages(text, "/commands/balance")).toEqual(["/features/periods", "/commands/lots"]);
  });
});

describe("tableCells", () => {
  it("keeps an escaped pipe inside its cell", () => {
    expect(tableCells("| A `\\|` in a pattern | Reads it | Refuses it |")).toEqual([
      "A `\\|` in a pattern",
      "Reads it",
      "Refuses it",
    ]);
  });

  it("keeps a code element with braces whole", () => {
    expect(tableCells("| <code v-pre>{{PRICE}}</code> | Accepts it |")).toEqual([
      "<code v-pre>{{PRICE}}</code>",
      "Accepts it",
    ]);
  });
});

describe("sectionLines", () => {
  it("reads up to the next level-two heading", () => {
    const page = "## Differences from ledger\n\n| A |\n## Next\n| B |";
    expect(sectionLines(page, differencesTitle)).toEqual(["", "| A |"]);
  });

  it("throws on a heading that differs only in level or case", () => {
    expect(() => sectionLines("### Differences From Ledger\n", differencesTitle)).toThrow(
      "should be written",
    );
  });
});

describe("tableBodyRows", () => {
  it("leaves out the header and separator rows", () => {
    expect(tableBodyRows(["| Case | ledger |", "| ---- | ------ |", "| One  | Two    |"])).toEqual([
      "| One  | Two    |",
    ]);
  });
});

describe("the compatibility register", () => {
  it("gives every entry heading an id", () => {
    const withoutId = entrySections
      .map((section) => section.heading)
      .filter((heading) => !/\{#[a-z0-9-]+\}$/.test(heading));
    expect(withoutId).toEqual([]);
  });

  it("has a record of what proves each entry, and each record names an entry", () => {
    const recorded = registerEntries.map((entry) => entry.anchor);
    expect(entryAnchors.filter((id) => !recorded.includes(id))).toEqual([]);
    expect(
      recorded.filter((id) => id !== sharedRefusalsAnchor && !entryAnchors.includes(id)),
    ).toEqual([]);
    expect(headingAnchors(register)).toContain(sharedRefusalsAnchor);
    expect(new Set(recorded).size).toBe(recorded.length);
  });

  it("proves every entry with a fixture or a PROVENANCE row", () => {
    const unproved = registerEntries.filter(
      (entry) => entry.fixtures.length === 0 && entry.provenanceBehaviours.length === 0,
    );
    expect(unproved.map((entry) => entry.anchor)).toEqual([]);
  });

  it("cites only fixtures that exist", () => {
    const missing = [...citedFixtures].filter(
      (fixture) => !existsSync(join(repositoryRoot, fixture)),
    );
    expect(missing).toEqual([]);
  });

  it.each(citedBehaviours)("cites one PROVENANCE row: %s", (behaviour) => {
    expect(
      rows.filter((row) => row.behaviour === behaviour).length,
      "PROVENANCE row changed or was removed; re-read the register entry that cites it",
    ).toBe(1);
  });

  it("covers every fixture ledger refuses on purpose", () => {
    expect(negativeFixtures.filter((fixture) => !citedFixtures.has(fixture))).toEqual([]);
  });

  it("covers every invalid fixture ledger accepts", () => {
    const accepted = invalidFixtures.filter((fixture) => !negativeFixtures.includes(fixture));
    expect(accepted.filter((fixture) => !citedFixtures.has(fixture))).toEqual([]);
  });

  it("covers every PROVENANCE row that records a deliberate difference or a known gap", () => {
    const uncovered = rows
      .filter((row) => differenceMarker.test(row.notes))
      .filter((row) => !citedBehaviours.includes(row.behaviour))
      .map((row) => row.behaviour.slice(0, 80));
    expect(uncovered).toEqual([]);
  });

  it("cites only PROVENANCE rows whose notes open with a difference marker", () => {
    const unmarked = rows
      .filter((row) => citedBehaviours.includes(row.behaviour))
      .filter((row) => !differenceMarker.test(row.notes))
      .map((row) => row.behaviour.slice(0, 80));
    expect(unmarked).toEqual([]);
  });

  it("lists under refused by both only fixtures ledger refuses", () => {
    const shared = registerEntries.find((entry) => entry.anchor === sharedRefusalsAnchor);
    expect(shared?.fixtures.filter((fixture) => !negativeFixtures.includes(fixture))).toEqual([]);
  });

  it.each([...seePages])("names the pages that explain %s", (_anchor, named) => {
    expect(named).not.toEqual([]);
  });

  it.each([...seePages])("is linked back by every page that %s names", (anchor, named) => {
    const notLinking = named.filter(
      (page) => !differenceLinks(page, pages.get(page) ?? "").includes(anchor),
    );
    expect(notLinking).toEqual([]);
  });
});

describe("links to the compatibility register", () => {
  const allowed = new Set([...entryAnchors, ...sectionAnchors]);

  it.each([...pages.keys()])("from %s name an entry or a section", (page) => {
    const anchors = linkedAnchors(pages.get(page) ?? "", page, registerPath);
    expect(anchors.filter((anchor) => !allowed.has(anchor))).toEqual([]);
  });

  it.each([...pages.keys()])("start every row of the differences in %s", (page) => {
    const lines = sectionLines(pages.get(page) ?? "", differencesTitle) ?? [];
    const unlinked = tableBodyRows(lines).filter(
      (row) => linkedAnchors(tableCells(row)[0] ?? "", page, registerPath).length === 0,
    );
    expect(unlinked).toEqual([]);
  });

  it("finds the pages whose differences are prose", () => {
    expect(prosePages.length).toBeGreaterThan(0);
  });

  it.each(prosePages)("appear in the prose differences of %s", (page, markdown) => {
    expect(differenceLinks(page, markdown)).not.toEqual([]);
  });

  it.each([...pages.keys()])("from the differences of %s are named back by each entry", (page) => {
    const unnamed = differenceLinks(page, pages.get(page) ?? "").filter(
      (anchor) => seePages.has(anchor) && !(seePages.get(anchor) ?? []).includes(page),
    );
    expect(unnamed).toEqual([]);
  });
});

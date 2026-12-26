import { join } from "node:path";
import { createMarkdownRenderer } from "vitepress";
import { describe, expect, it } from "vitest";
import config from "../config.mts";
import { absolutePageLink } from "../page-links.ts";
import { useCaseReload } from "./dev-reload.ts";
import { repositoryRoot } from "./runner.ts";
import { useCaseSourceReload } from "./source-reload.ts";
import { useCaseSlugs, useCasesDirectory } from "./use-case-files.ts";

const site = join(repositoryRoot, "docs/site");
const page = "guide/getting-started.md";

async function siteRenderer() {
  const configure = config.markdown?.config;
  if (configure === undefined) {
    throw new Error("The site config gives the Markdown renderer no config.");
  }
  return createMarkdownRenderer(site, { config: configure });
}

type PageData = Parameters<NonNullable<typeof config.transformPageData>>[0];

function pageData(params: Record<string, string> | undefined): PageData {
  return {
    relativePath: "use-cases/a.md",
    filePath: "use-cases/[slug].md",
    title: "",
    description: "",
    frontmatter: {},
    headers: [],
    ...(params === undefined ? {} : { params }),
  };
}

describe("the site config", () => {
  it("renders run and journal blocks, with the dev server's page cache off so a changed snapshot shows", async () => {
    const md = await siteRenderer();
    const shown = "use-cases/everyday-ledger.md";
    const html = md.render("```ledgerlib-journal accounts.journal\n```\n", {
      path: join(site, shown),
      relativePath: shown,
    });
    expect(html.replace(/<[^>]*>/g, "")).toContain("account Assets:Bank:Checking");
    expect(config.markdown?.cache).toBe(false);
  });

  it("gives a relative link to a page as its path from the site root before VitePress renders it", async () => {
    // VitePress resolves the link the same way when it renders, so the parsed link shows the rule ran.
    const md = await siteRenderer();
    const href = "../reference/compatibility.md#dates";
    const tokens = md.parse(`See [x](${href}).\n`, { path: join(site, page), relativePath: page });
    const link = tokens
      .flatMap((token) => token.children ?? [])
      .find((token) => token.type === "link_open");
    expect(link?.attrGet("href")).toBe(absolutePageLink(page, href));
    expect(absolutePageLink(page, href)).toBe("/reference/compatibility.md#dates");
  });

  it("builds no use case's source as a page, leaving the gallery and the explorer's route", () => {
    const slugs = useCaseSlugs(useCasesDirectory);
    expect(slugs.length).toBeGreaterThan(0);
    expect(config.srcExclude).toEqual(slugs.map((slug) => `use-cases/${slug}.md`));
    expect(config.srcExclude).not.toContain("use-cases/index.md");
    expect(config.srcExclude).not.toContain("use-cases/[slug].md");
  });

  it("renders a page again in the dev server when its data changes, and reloads on a source's change", () => {
    const names = (config.vite?.plugins ?? []).map((plugin) =>
      plugin !== null && typeof plugin === "object" && "name" in plugin ? plugin.name : undefined,
    );
    expect(names).toContain(useCaseReload().name);
    expect(names).toContain(useCaseSourceReload(useCasesDirectory).name);
  });

  it("titles an explorer page with its use case's title and summary", async () => {
    const data = pageData({ slug: "a", title: "A shop", summary: "Sales and stock." });
    await config.transformPageData?.(data, { siteConfig: {} as never });
    expect([data.title, data.description]).toEqual(["A shop", "Sales and stock."]);
    const other = pageData(undefined);
    await config.transformPageData?.(other, { siteConfig: {} as never });
    expect([other.title, other.description]).toEqual(["", ""]);
  });
});

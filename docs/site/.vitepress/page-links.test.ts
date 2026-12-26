import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { absolutePageLink, pageLinks } from "./page-links.ts";

describe("absolutePageLink", () => {
  it("gives a relative link to a page as its path from the site root", () => {
    expect(absolutePageLink("commands/balance.md", "register.md")).toBe("/commands/register.md");
    expect(absolutePageLink("commands/balance.md", "./register.md")).toBe("/commands/register.md");
    expect(absolutePageLink("commands/balance.md", "../plugins/balance.md#x")).toBe(
      "/plugins/balance.md#x",
    );
    expect(absolutePageLink("commands/balance.md", "../commands/index.md")).toBe(
      "/commands/index.md",
    );
    expect(absolutePageLink("index.md", "guide/getting-started.md")).toBe(
      "/guide/getting-started.md",
    );
  });

  it("resolves a link from a page in a sub-folder against that folder", () => {
    expect(absolutePageLink("commands/mcp-server/reading.md", "../mcp-server.md#settings")).toBe(
      "/commands/mcp-server.md#settings",
    );
    expect(absolutePageLink("commands/mcp-server/reading.md", "writing.md")).toBe(
      "/commands/mcp-server/writing.md",
    );
    expect(absolutePageLink("commands/mcp-server/reading.md", "../../reference/index.md")).toBe(
      "/reference/index.md",
    );
  });

  it("leaves every other link alone", () => {
    for (const href of [
      "#the-settings",
      "/commands/balance",
      "https://example.com/notes.md",
      "//example.com/notes.md",
      "mailto:owner@example.com",
      "./diagram.svg",
      "../commands/balance",
      "../../reference/index.md",
    ]) {
      expect(absolutePageLink("commands/balance.md", href)).toBeUndefined();
    }
  });
});

describe("pageLinks", () => {
  const markdown = new MarkdownIt().use(pageLinks);

  it("renders a page's relative links to pages by their paths from the site root", () => {
    const html = markdown.render(
      "See [balance](../plugins/balance.md#x), [the commands](index.md) and [b][b].\n\n[b]: register.md\n",
      { relativePath: "commands/balance.md" },
    );
    expect(html).toContain('href="/plugins/balance.md#x"');
    expect(html).toContain('href="/commands/index.md"');
    expect(html).toContain('href="/commands/register.md"');
  });

  it("renders links in a table, a list and a quote the same way", () => {
    const html = markdown.render("| A |\n| --- |\n| [a](a.md) |\n\n- [b](b.md)\n\n> [c](c.md)\n", {
      relativePath: "commands/balance.md",
    });
    expect(html).toContain('href="/commands/a.md"');
    expect(html).toContain('href="/commands/b.md"');
    expect(html).toContain('href="/commands/c.md"');
  });

  it("resolves each link against the page being rendered", () => {
    expect(
      markdown.render("[writing](writing.md)\n", {
        relativePath: "commands/mcp-server/reading.md",
      }),
    ).toContain('href="/commands/mcp-server/writing.md"');
  });

  it("leaves a link alone when the page's path is not known", () => {
    expect(markdown.render("[balance](balance.md)\n", {})).toContain('href="balance.md"');
    expect(markdown.render("[balance](balance.md)\n", { relativePath: 1 })).toContain(
      'href="balance.md"',
    );
  });
});

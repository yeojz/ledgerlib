/*
 * The pages link each other by their relative paths, which work wherever the Markdown is read as
 * files. Rendered as they are, they would depend on the URL the page is opened at: a page served at
 * a URL with a trailing slash would resolve them one folder too deep. This rule gives each one as
 * its path from the site root before VitePress renders it, so the built pages link as they would
 * with site-absolute links, and VitePress still checks each one for a dead link.
 */
import { posix } from "node:path";

// A link to a page by its relative path, such as `../plugins/balance.md#x`: not a URL with a
// scheme, not an absolute or protocol-relative path, and not an anchor on the same page.
const relativePageLink = /^(?![a-z][a-z\d+.-]*:|[/#])([^?#]*\.md)([?#].*)?$/i;

/**
 * The path from the site root, such as `/plugins/balance.md#x`, of a relative link to a page made
 * from the page at `relativePath`, or undefined for any other link and one that leaves the site.
 */
export function absolutePageLink(relativePath: string, href: string): string | undefined {
  const match = relativePageLink.exec(href);
  if (match === null) {
    return undefined;
  }
  const path = posix.normalize(posix.join(posix.dirname(relativePath), match[1] ?? ""));
  return path.startsWith("../") ? undefined : `/${path}${match[2] ?? ""}`;
}

// The parts of markdown-it the rule uses, so it takes the parser VitePress hands its config as
// well as the one the tests build.
type LinkToken = {
  readonly children: readonly LinkToken[] | null;
  attrGet(name: string): string | number | null;
  attrSet(name: string, value: string): void;
};
type CoreState = { readonly tokens: readonly LinkToken[]; readonly env: unknown };
type Markdown = {
  readonly core: { readonly ruler: { push(name: string, rule: (state: CoreState) => void): void } };
};

function pageOf(env: unknown): string | undefined {
  if (typeof env !== "object" || env === null || !("relativePath" in env)) {
    return undefined;
  }
  return typeof env.relativePath === "string" ? env.relativePath : undefined;
}

/** A markdown-it plugin that gives each relative link to a page as its path from the site root. */
export function pageLinks(markdown: Markdown): void {
  markdown.core.ruler.push("page_links", (state) => {
    const page = pageOf(state.env);
    if (page === undefined) {
      return;
    }
    for (const token of state.tokens) {
      for (const child of token.children ?? []) {
        // Of markdown-it's tokens, only a link carries an href.
        const href = child.attrGet("href");
        const absolute = typeof href === "string" ? absolutePageLink(page, href) : undefined;
        if (absolute !== undefined) {
          child.attrSet("href", absolute);
        }
      }
    }
  });
}

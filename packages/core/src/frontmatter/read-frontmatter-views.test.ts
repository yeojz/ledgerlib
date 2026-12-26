import { describe, expect, it, vi } from "vitest";
import { parse } from "../parser/parser.js";
import { createHost } from "../plugin/host.js";
import type * as Views from "../tables/views.js";
import { readFrontmatter } from "./read-frontmatter.js";

// Count every entry view the tables build, by kind.
const { built, counted } = vi.hoisted(() => {
  const record = { views: [] as string[] };
  const countedView = <T extends abstract new (...rest: never[]) => { readonly kind: string }>(
    View: T,
  ): T => {
    // @ts-expect-error A mixin over an abstract constructor; each subclass is concrete.
    return class extends View {
      constructor(...rest: never[]) {
        super(...rest);
        record.views.push(this.kind);
      }
    };
  };
  return { built: record, counted: countedView };
});

vi.mock("../tables/views.js", async (importOriginal) => {
  const views = await importOriginal<typeof Views>();
  return {
    ...views,
    TransactionView: counted(views.TransactionView),
    DirectiveView: counted(views.DirectiveView),
    CommentView: counted(views.CommentView),
    CommentBlockView: counted(views.CommentBlockView),
    InvalidEntryView: counted(views.InvalidEntryView),
  };
});

// Every kind of entry, a ledgerlib line in the frontmatter, a near miss, a late line, an
// indented line, and a ledgerlib line inside a comment block.
const source = [
  "#ledgerlib rule balancing/unbalanced warning",
  "#Ledgerlib rule balancing/unbalanced warning",
  "; an ordinary comment",
  "",
  "comment",
  "#ledgerlib rule balancing/unbalanced error",
  "end comment",
  "",
  "account Assets:Bank:Checking",
  "",
  "2024-01-02 Opening",
  "    Assets:Bank:Checking  100 USD",
  "    #ledgerlib rule balancing/unbalanced off",
  "    Equity:Opening",
  "",
  "#ledgerlib rule balancing/unbalanced off",
  "",
  "2024-01-03",
  "",
].join("\n");

describe("the frontmatter read from the tree", () => {
  it("builds no entry view, and reports every issue in source order", () => {
    const { tables } = parse(source);
    built.views.length = 0;
    const read = readFrontmatter(tables);
    expect(built.views).toEqual([]);
    expect(read.frontmatter.rules).toEqual({ "balancing/unbalanced": "warning" });
    expect(read.issues.map(({ code, span }) => [code, source.slice(span.start, span.end)])).toEqual(
      [
        ["core/frontmatter-near-miss", "#Ledgerlib rule balancing/unbalanced warning"],
        ["core/frontmatter-late-line", "#ledgerlib rule balancing/unbalanced off"],
        ["core/frontmatter-indented-line", "#ledgerlib rule balancing/unbalanced off"],
      ],
    );
  });

  it("builds no entry view in a host run with no plugin", async () => {
    const { tables } = parse(source);
    built.views.length = 0;
    await createHost({ plugins: [] }).run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(built.views).toEqual([]);
  });
});

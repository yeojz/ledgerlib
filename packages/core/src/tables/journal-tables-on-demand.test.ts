import { describe, expect, it, vi } from "vitest";
import { parse } from "../parser/parser.js";
import type * as Views from "./views.js";

// Count the directive and comment block views the tables build, by keyword and argument.
const built = vi.hoisted(() => ({
  directives: [] as string[],
  commentBlocks: [] as number[],
}));

vi.mock("./views.js", async (importOriginal) => {
  const views = await importOriginal<typeof Views>();
  class CountedDirectiveView extends views.DirectiveView {
    constructor(...rest: ConstructorParameters<typeof views.DirectiveView>) {
      super(...rest);
      built.directives.push(this.keyword);
    }
  }
  class CountedCommentBlockView extends views.CommentBlockView {
    constructor(...rest: ConstructorParameters<typeof views.CommentBlockView>) {
      super(...rest);
      built.commentBlocks.push(this.row);
    }
  }
  return {
    ...views,
    DirectiveView: CountedDirectiveView,
    CommentBlockView: CountedCommentBlockView,
  };
});

const source = [
  "account Assets:Bank:Checking",
  "P 2024-01-01 ACME $10.00",
  "account Assets:Brokerage",
  "P 2024-01-02 ACME $11.00",
  "P 2024-01-03 ACME $12.00",
  "account Expenses:Food",
  "",
  "comment about",
  "  first",
  "end comment",
  "",
  "comment other",
  "  second",
  "end comment",
  "",
].join("\n");

describe("journal tables built on demand", () => {
  it("build the views of the asked keyword only, once, in file order", () => {
    const { tables } = parse(source);
    built.directives.length = 0;
    const accounts = tables.directives("account");
    expect(accounts.map((directive) => directive.argument)).toEqual([
      "Assets:Bank:Checking",
      "Assets:Brokerage",
      "Expenses:Food",
    ]);
    expect(tables.directives("account")).toBe(accounts);
    expect(Object.isFrozen(accounts)).toBe(true);
    expect(built.directives).toEqual(["account", "account", "account"]);

    const prices = tables.directives("P");
    expect(prices).toHaveLength(3);
    expect(tables.directives("P")).toBe(prices);
    expect(built.directives.filter((keyword) => keyword === "P")).toHaveLength(3);
  });

  it("give the shared empty array for an unknown keyword or argument, building nothing", () => {
    const { tables } = parse(source);
    built.directives.length = 0;
    built.commentBlocks.length = 0;
    const unknown = tables.directives("commodity");
    expect(unknown).toEqual([]);
    expect(tables.directives("payee")).toBe(unknown);
    expect(tables.commentBlocks("nothing")).toBe(unknown);
    expect(Object.isFrozen(unknown)).toBe(true);
    expect(built.directives).toEqual([]);
    expect(built.commentBlocks).toEqual([]);
  });

  it("build the comment blocks of the asked argument only, once", () => {
    const { tables } = parse(source);
    built.commentBlocks.length = 0;
    const about = tables.commentBlocks("about");
    expect(about).toHaveLength(1);
    expect(tables.commentBlocks("about")).toBe(about);
    expect(built.commentBlocks).toEqual([about[0]?.row]);
  });
});

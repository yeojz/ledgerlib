import { describe, expect, it, vi } from "vitest";
import { parse } from "../parser/parser.js";
import type * as Views from "./views.js";

// Count the views the tables build, by kind.
const built = vi.hoisted(() => ({ kinds: [] as string[] }));

vi.mock("./views.js", async (importOriginal) => {
  const views = await importOriginal<typeof Views>();
  class CountedTransactionView extends views.TransactionView {
    constructor(...rest: ConstructorParameters<typeof views.TransactionView>) {
      super(...rest);
      built.kinds.push(this.kind);
    }
  }
  class CountedDirectiveView extends views.DirectiveView {
    constructor(...rest: ConstructorParameters<typeof views.DirectiveView>) {
      super(...rest);
      built.kinds.push(this.kind);
    }
  }
  class CountedCommentView extends views.CommentView {
    constructor(...rest: ConstructorParameters<typeof views.CommentView>) {
      super(...rest);
      built.kinds.push(this.kind);
    }
  }
  class CountedCommentBlockView extends views.CommentBlockView {
    constructor(...rest: ConstructorParameters<typeof views.CommentBlockView>) {
      super(...rest);
      built.kinds.push(this.kind);
    }
  }
  class CountedInvalidEntryView extends views.InvalidEntryView {
    constructor(...rest: ConstructorParameters<typeof views.InvalidEntryView>) {
      super(...rest);
      built.kinds.push(this.kind);
    }
  }
  return {
    ...views,
    TransactionView: CountedTransactionView,
    DirectiveView: CountedDirectiveView,
    CommentView: CountedCommentView,
    CommentBlockView: CountedCommentBlockView,
    InvalidEntryView: CountedInvalidEntryView,
  };
});

const source = [
  "; opening note",
  "account Assets:Bank:Checking",
  "",
  "2024-01-15 Grocer",
  "    Expenses:Food    $20.00",
  "    Assets:Bank:Checking",
  "",
  "=== not an entry",
  "",
  "2024-01-16 Broker",
  "    Assets:Brokerage    10 ACME @ $20.00",
  "    Assets:Bank:Checking",
  "",
  "comment about",
  "  text",
  "end comment",
  "",
].join("\n");

describe("journal tables' entries built on demand", () => {
  it("build nothing until entries is read, then one view per entry, once", () => {
    built.kinds.length = 0;
    const { tables } = parse(source);
    expect(built.kinds).toEqual([]);
    const { entries } = tables;
    expect(built.kinds).toEqual([
      "transaction",
      "transaction",
      "comment",
      "directive",
      "invalid",
      "comment-block",
    ]);
    built.kinds.length = 0;
    expect(tables.entries).toBe(entries);
    expect(built.kinds).toEqual([]);
  });

  // Sharing is a measured saving (a view carries no identity), so `===` here checks the cache.
  it("share the transaction views of the transactions list, whichever is read first", () => {
    const first = parse(source).tables;
    const transactions = first.transactions;
    built.kinds.length = 0;
    const fromEntries = first.entries.filter((entry) => entry.kind === "transaction");
    expect(built.kinds).not.toContain("transaction");
    expect(fromEntries[0]).toBe(transactions[0]);
    expect(fromEntries[1]).toBe(transactions[1]);

    const second = parse(source).tables;
    const entries = second.entries;
    built.kinds.length = 0;
    expect(second.transactions[1]).toBe(entries[4]);
    expect(built.kinds).toEqual([]);
  });

  it("build directive views by row, leaving the keyword lists to their first call", () => {
    const { tables } = parse(source);
    void tables.entries;
    built.kinds.length = 0;
    const accounts = tables.directives("account");
    expect(built.kinds).toEqual(["directive"]);
    expect(accounts[0]?.row).toBe(tables.entries[1]?.row);
  });
});

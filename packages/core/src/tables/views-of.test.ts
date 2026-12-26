import { describe, expect, it } from "vitest";
import { viewsOf } from "../columns.js";
import { parse } from "../parser/parser.js";

/*
 * What `viewsOf` adds over the views it makes: one object per journal's tables. That each row reads
 * as the view the tables list, and each row check, is pinned in transaction-rows.test.ts,
 * posting-rows.test.ts and comment-rows.test.ts.
 */

const twoPostings = ["2026-01-01 First", "    Assets:A  1 X", "    Assets:B", ""].join("\n");

describe("viewsOf", () => {
  it("gives the same frozen object for one journal's tables, and another for another's", () => {
    const first = parse(twoPostings).tables;
    const second = parse(twoPostings).tables;
    const views = viewsOf(first);
    expect(viewsOf(first)).toBe(views);
    expect(Object.isFrozen(views)).toBe(true);
    expect(Object.keys(views)).toEqual(["transaction", "posting", "comment"]);
    expect(viewsOf(second)).not.toBe(views);
    expect(viewsOf(second).transaction(0).tables).toBe(second);
    expect(views.transaction(0).tables).toBe(first);
  });

  it("counts the rows of a table with several in its message", () => {
    const views = viewsOf(parse(twoPostings).tables);
    expect(() => views.transaction(1)).toThrow(
      new RangeError("Row 1 is not a row of the transactions table, which has 1 row"),
    );
    expect(() => views.posting(2)).toThrow(
      new RangeError("Row 2 is not a row of the postings table, which has 2 rows"),
    );
  });
});

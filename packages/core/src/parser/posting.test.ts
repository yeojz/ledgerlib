import { describe, expect, it } from "vitest";
import { codesAndTexts, readChecked } from "../../test-support/read-checked.js";

describe("posting line boundaries", () => {
  it.each(["", "\n", "\r\n"])(
    "keeps a posting line's text and account exact with ending %j",
    (newline) => {
      const excerpt = "  P 10 \t";
      const source = `; 𠀀\r\n2024-01-05 Shop\r\n${excerpt}${newline}`;
      const { tables, diagnostics } = readChecked(source);
      const transaction = tables.entries[1];
      if (transaction?.kind !== "transaction") {
        throw new Error(`expected a transaction, got ${transaction?.kind}`);
      }
      const [posting] = transaction.postings;
      const start = source.indexOf(excerpt);
      expect(diagnostics).toEqual([]);
      expect(posting?.account).toBe("P 10");
      expect(posting?.amount).toBeUndefined();
      expect(posting?.start).toBe(start);
      expect(posting?.text).toBe(source.slice(start));
    },
  );
});

describe("posting amounts that are not amounts", () => {
  it.each([
    ["a plus sign", "+5 USD", "+5 USD"],
    ["a number ending with a dot", "10. USD", ". USD"],
  ])("refuses %s as unexpected text, reading no amount", (_, amount, unexpected) => {
    const source = `2024-01-05 Shop\n    Expenses:Food    ${amount}\n    Assets:Bank:Checking\n`;
    const { tables, diagnostics } = readChecked(source);
    expect(tables.transactions).toEqual([]);
    expect(tables.entries.map((entry) => entry.kind)).toEqual(["invalid"]);
    expect(codesAndTexts(source, diagnostics)).toEqual([["syntax/unexpected-text", unexpected]]);
  });
});

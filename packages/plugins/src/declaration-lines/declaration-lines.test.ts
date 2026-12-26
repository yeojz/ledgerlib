import { parse } from "@ledgerlib/core";
import type { DirectiveLineView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { commentNote, ledgerArgument } from "./declaration-lines.js";

function firstLine(source: string): DirectiveLineView {
  const entry = parse(source).tables.entries[0];
  const line = entry?.kind === "directive" ? entry.body[0] : undefined;
  if (line === undefined) {
    throw new Error("the source has no sub-directive");
  }
  return line;
}

describe("ledgerArgument", () => {
  it.each([
    ["account Assets:Bank\n    alias checking\n", "checking"],
    ["account Assets:Bank\n    alias checking  ; old name\n", "checking  ; old name"],
    ["account Assets:Bank\n    alias checking ; old name\n", "checking ; old name"],
    ["commodity ACME\n    value 5 USD\t; note\r\n", "5 USD\t; note"],
  ])("reads %j as ledger does", (source, argument) => {
    expect(ledgerArgument(firstLine(source))).toBe(argument);
  });
});

describe("commentNote", () => {
  it("is empty for a line without a comment", () => {
    expect(commentNote(firstLine("account Assets:Bank\n    alias checking\n"))).toBe("");
  });

  it("is empty for a ; joined to the word before it, which ledger applies as part of a payee pattern", () => {
    expect(commentNote(firstLine("account Expenses:Food\n    payee Shop;Cafe\n"))).toBe("");
  });

  it.each(["  ; old name", " ; old name"])("explains a comment written as %j", (comment) => {
    expect(commentNote(firstLine(`account Assets:Bank\n    alias checking${comment}\n`))).toBe(
      ' ledger reads everything after "alias" on this line, comments included, as its argument, so move a comment to a line of its own.',
    );
  });
});

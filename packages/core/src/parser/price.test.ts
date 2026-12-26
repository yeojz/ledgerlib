import { describe, expect, it } from "vitest";
import type { DirectiveView, EntryView } from "../tables/views.js";
import { entryKindsOf, firstEntry, readChecked } from "../../test-support/read-checked.js";

function onlyEntry(source: string): EntryView {
  return firstEntry(readChecked(source).tables);
}

function priceDirective(source: string): DirectiveView {
  const entry = onlyEntry(source);
  if (entry.kind !== "directive") {
    throw new Error(`expected a directive, got ${entry.kind}`);
  }
  return entry;
}

function codesOf(source: string): string[] {
  const { tables, diagnostics } = readChecked(source);
  expect(tables.entries[0]?.kind).toBe("invalid");
  return diagnostics.map((diagnostic) => diagnostic.code);
}

describe("parse a P directive", () => {
  it("reads the date, commodity and price", () => {
    const directive = priceDirective("P 2024-01-15 ACME $20.00\n");
    expect(directive.keyword).toBe("P");
    expect(directive.argument).toBe("2024-01-15 ACME $20.00");
    expect(directive.price?.date).toEqual({ year: 2024, month: 1, day: 15 });
    expect(directive.price?.time).toBeUndefined();
    expect(directive.price?.commodity).toBe("ACME");
    expect(directive.price?.price.value).toEqual({ quantity: 2000n, scale: 2, commodity: "$" });
    expect(directive.price?.price.style.placement).toBe("prefix");
  });

  it("reads a time", () => {
    const directive = priceDirective("P 2024-01-15 09:30:05 ACME $20.00\n");
    expect(directive.price?.time).toEqual({ hour: 9, minute: 30, second: 5 });
    expect(directive.argument).toBe("2024-01-15 09:30:05 ACME $20.00");
  });

  it("reads slash dates, tabs and a suffix price", () => {
    const directive = priceDirective("P\t2024/01/15\tACME\t1,000.50 EUR\n");
    expect(directive.price?.date).toEqual({ year: 2024, month: 1, day: 15 });
    expect(directive.price?.price.value).toEqual({ quantity: 100050n, scale: 2, commodity: "EUR" });
    expect(directive.price?.price.style).toMatchObject({ decimalMark: ".", groupMark: "," });
  });

  it.each([
    ["a bare number", "P 2024-01-15 ACME 20.00\n", ""],
    ["a negative price", "P 2024-01-15 ACME -5 EUR\n", "EUR"],
    ["a sign after the symbol", "P 2024-01-15 ACME $-5\n", "$"],
    ["a zero price", "P 2024-01-15 ACME 0 EUR\n", "EUR"],
    ["the price in its own commodity", "P 2024-01-15 ACME 2 ACME\n", "ACME"],
  ])("accepts %s", (_name, source, commodity) => {
    expect(priceDirective(source).price?.price.value.commodity).toBe(commodity);
  });

  it.each([
    ["one space", "P 2024-01-15 ACME $20.00 ; a note\n", "a note"],
    ["no space", "P 2024-01-15 ACME $20.00;a note\n", "a note"],
    ["a hard separator", "P 2024-01-15 ACME $20.00  ; a note\n", "a note"],
  ])("keeps a note after %s", (_name, source, body) => {
    const directive = priceDirective(source);
    expect(directive.comments.map((comment) => comment.body)).toEqual([body]);
    expect(directive.argument).toBe("2024-01-15 ACME $20.00");
  });

  it.each([
    "P 2024-01-15 ACME $20.00",
    "P 2024-01-15 ACME $20.00\r\n",
    "P\t2024-01-15 \t10:00:00\tACME\t$20.00\t; tabbed note\n",
    "P 2024-01-15 ACME $20.00 ; a note\n\nP 2024-01-16 ACME $21.00\n",
  ])("reads %j with its text unchanged", (source) => {
    const { tables, diagnostics } = readChecked(source);
    expect(diagnostics).toEqual([]);
    expect(tables.entries.every((entry) => entry.kind === "directive")).toBe(true);
    // The blank line between two prices belongs to neither.
    expect(tables.entries.map((entry) => entry.text).join("")).toBe(source.replace("\n\nP", "\nP"));
  });

  it("gives other directives no price", () => {
    expect(priceDirective("commodity ACME\n").price).toBeUndefined();
  });

  it("reads a price whose P has no blank after it", () => {
    const directive = priceDirective("P2024-01-15 ACME $20.00\n");
    expect(directive.keyword).toBe("P");
    expect(directive.price?.date).toEqual({ year: 2024, month: 1, day: 15 });
  });

  it.each(["p 2024-01-15 ACME $20.00\n", "price 2024-01-15 ACME $20.00\n"])(
    "leaves %j an ordinary directive",
    (source) => {
      const directive = priceDirective(source);
      expect(directive.price).toBeUndefined();
    },
  );
});

describe("reject a P directive that is not a price", () => {
  it.each(["  ", "  \n", "  \r\n", "\n", "\r\n"])(
    "reads the blank line %j under a P line as no indented line",
    (blank) => {
      const header = "P 2024-01-15 ACME $20.00\n";
      const { tables, diagnostics } = readChecked(header + blank);
      expect(diagnostics).toEqual([]);
      expect(entryKindsOf(tables)).toEqual(["directive"]);
      expect(tables.entries[0]?.text).toBe(header);
    },
  );

  it.each([
    ["a bare P", "P\n", "syntax/incomplete-price"],
    ["a P with blanks only", "P  \n", "syntax/incomplete-price"],
    ["a missing commodity", "P 2024-01-15\n", "syntax/incomplete-price"],
    ["a missing price", "P 2024-01-15 ACME\n", "syntax/incomplete-price"],
    ["a missing price after a time", "P 2024-01-15 10:00:00 ACME\n", "syntax/incomplete-price"],
    ["a missing commodity after a time", "P 2024-01-15 10:00:00\n", "syntax/incomplete-price"],
    ["a missing price before a note", "P 2024-01-15 ACME ; note\n", "syntax/incomplete-price"],
    ["an impossible date", "P 2024-02-30 ACME $20.00\n", "syntax/invalid-date"],
    ["a word instead of a date", "P soon ACME $20.00\n", "syntax/invalid-date"],
    ["a word starting with P", "Pfoo 2024-01-15 ACME $20.00\n", "syntax/invalid-date"],
    ["the word Price", "Price 2024-01-15 ACME $20.00\n", "syntax/invalid-date"],
    [
      "a control character in the commodity",
      "P 2024-01-15 AC\u0001ME $20.00\n",
      "syntax/invalid-commodity",
    ],
    ["a time without seconds", "P 2024-01-15 10:00 ACME $20.00\n", "syntax/invalid-time"],
    ["an hour past 23", "P 2024-01-15 24:00:00 ACME $20.00\n", "syntax/invalid-time"],
    ["a minute past 59", "P 2024-01-15 10:60:00 ACME $20.00\n", "syntax/invalid-time"],
    ["a second past 59", "P 2024-01-15 10:00:60 ACME $20.00\n", "syntax/invalid-time"],
    ["a quoted commodity", 'P 2024-01-15 "ACME X" $20.00\n', "syntax/invalid-commodity"],
    ["a price expression", "P 2024-01-15 ACME ($20.00 * 2)\n", "syntax/invalid-amount"],
    ["a symbol with no number", "P 2024-01-15 ACME $\n", "syntax/invalid-amount"],
    ["text after the price", "P 2024-01-15 ACME $20.00 extra\n", "syntax/unexpected-text"],
    ["a second amount", "P 2024-01-15 ACME $20.00 $30.00\n", "syntax/unexpected-text"],
  ])("makes %s an invalid entry", (_name, source, code) => {
    expect(codesOf(source)).toEqual([code]);
  });

  it("reports the error on the offending text", () => {
    const source = "P 2024-01-15 ACME $20.00 extra\n";
    const [diagnostic] = readChecked(source).diagnostics;
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("extra");
  });

  it("reports a control character in the commodity on the commodity", () => {
    const source = "P 2024-01-15 AC\u0001ME $20.00\n";
    const [diagnostic] = readChecked(source).diagnostics;
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("AC\u0001ME");
  });

  it("does not take a semicolon inside a word for a note", () => {
    const source = "P 2024-01-15 AC;ME $20.00\n";
    const [diagnostic] = readChecked(source).diagnostics;
    expect(diagnostic?.code).toBe("syntax/invalid-commodity");
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("AC;ME");
  });

  it("cuts an unreadable line at a semicolon that starts a note", () => {
    const source = "P 2024-01-15 ACME ;$20.00\n";
    const [diagnostic] = readChecked(source).diagnostics;
    expect(diagnostic?.code).toBe("syntax/incomplete-price");
  });

  it("reports an impossible date on the date", () => {
    const source = "P 2024-02-30 ACME $20.00\n";
    const [diagnostic] = readChecked(source).diagnostics;
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("2024-02-30");
  });

  it("reports an indented line under a P line on that line", () => {
    const source = "P 2024-01-15 ACME $20.00\n  ; comment\n";
    const { tables, diagnostics } = readChecked(source);
    expect(tables.entries[0]?.kind).toBe("invalid");
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "syntax/indented-price-line",
    ]);
    const [diagnostic] = diagnostics;
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("; comment");
  });

  it.each(["", "\n", "\r\n"])("keeps the indented P-line range exact with ending %j", (newline) => {
    const excerpt = "; note \t";
    const source = `; 𠀀\r\nP 2024-01-15 ACME $20\r\n \t${excerpt}${newline}`;
    const [diagnostic] = readChecked(source).diagnostics;
    const start = source.indexOf(excerpt);
    expect(diagnostic?.code).toBe("syntax/indented-price-line");
    expect(diagnostic?.span).toEqual({ start, end: start + excerpt.length });
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe(excerpt);
  });

  it.each(["", "\n", "\r\n"])(
    "ends an indented P-line range at content without trailing whitespace (%j)",
    (newline) => {
      const excerpt = "; note";
      const source = `P 2024-01-15 ACME $20\r\n  ${excerpt}${newline}`;
      const [diagnostic] = readChecked(source).diagnostics;
      const start = source.indexOf(excerpt);
      expect(diagnostic?.code).toBe("syntax/indented-price-line");
      expect(diagnostic?.span).toEqual({ start, end: start + excerpt.length });
    },
  );

  it("rejects an indented directive line under a P line", () => {
    expect(codesOf("P 2024-01-15 ACME $20.00\n    note x\n")).toEqual([
      "syntax/indented-price-line",
    ]);
  });

  it("keeps the next entry readable after an invalid P line", () => {
    const { tables } = readChecked("P 2024-01-15 ACME\nP 2024-01-16 ACME $2\n");
    expect(entryKindsOf(tables)).toEqual(["invalid", "directive"]);
  });

  it.each([
    "P 2024-01-15 ACME\n",
    "P\n",
    "P 2024-01-15 ACME $20.00\n  ; comment\n",
    "P 2024-01-15 10:00 ACME $20.00\r\n",
  ])("keeps the invalid %j as one invalid entry with its text", (source) => {
    const { tables } = readChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid"]);
    expect(tables.entries[0]?.text).toBe(source);
  });
});

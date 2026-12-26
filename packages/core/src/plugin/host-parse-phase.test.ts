import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { journalTablesKey } from "../tables/journal-tables.js";
import { definePlugin } from "./define-plugin.js";
import { createHost } from "./host.js";
import { defineColumn } from "./keys.js";
import type { JournalSet, Plugin, RunResult } from "./types.js";

/*
 * The parse phase visits every directive of a journal once, in file order, whatever its keyword
 * and whatever lies between: transactions, comments, comment blocks and invalid entries. Each
 * claimed directive goes to its parser and each unclaimed one is reported, so their diagnostics
 * interleave in file order, journal by journal in set order. The phase walks the directive rows,
 * and this pins that order.
 */

/** A journal set of these sources in this order, parsed here alone, the first being the focus. */
function setOf(sources: readonly (readonly [string, string])[]): JournalSet {
  const [first] = sources;
  if (first === undefined) {
    throw new Error("a journal set needs a journal");
  }
  return {
    focus: first[0],
    journals: new Map(sources.map(([name, source]) => [name, parse(source).tables])),
  };
}

/** The span of `text`, the only place it occurs in `source`. */
function spanIn(source: string, text: string): { readonly start: number; readonly end: number } {
  const start = source.indexOf(text);
  if (start === -1 || source.indexOf(text, start + 1) !== -1) {
    throw new Error(`expected ${JSON.stringify(text)} once in the source`);
  }
  return { start, end: start + text.length };
}

const seenRule: Plugin["rules"] = {
  seen: { description: "Reports each directive it parses.", severity: "warning" },
};

/** A plugin that claims `keywords`, recording `<journal or plugin> <keyword> <argument>` and reporting each at its span. */
function recorder(name: string, keywords: readonly string[], seen: string[]): Plugin {
  return definePlugin({
    name,
    rules: seenRule,
    directives: Object.fromEntries(
      keywords.map((keyword) => [
        keyword,
        (directive, { diagnose }) => {
          seen.push(`${name} ${directive.keyword} ${directive.argument}`);
          diagnose("seen", directive, `${directive.keyword} ${directive.argument}`);
        },
      ]),
    ),
  });
}

function reported(result: RunResult): readonly unknown[] {
  return result.diagnostics.map(({ journal, code, message, span }) => ({
    journal,
    code,
    message,
    span,
  }));
}

const source = [
  "account Assets:Bank:Checking",
  "2026-01-01 Opening balance",
  "    Assets:Bank:Checking  100.00 USD",
  "    Equity:Opening",
  "",
  "commodity USD",
  "; a comment between directives",
  "payee Example Shop",
  "2026-13-45 Not a date",
  "    Assets:Bank:Checking  1.00 USD",
  "",
  "comment",
  "account Inside:A:Block",
  "end comment",
  "account Expenses:Food",
  "alias Food=Expenses:Food",
  "",
].join("\n");

/** A directive's span runs to the end of its line, its line break included. */
const spanOf = (line: string) => spanIn(source, `${line}\n`);

describe("the parse phase", () => {
  it("visits every directive once in file order, past every other kind of entry", async () => {
    const seen: string[] = [];
    const parsed = parse(source);
    expect(parsed.diagnostics.map(({ code }) => code)).toContain("syntax/invalid-date");

    const result = await createHost({
      plugins: [recorder("names", ["account", "payee"], seen)],
    }).run(setOf([["main", source]]));

    expect(seen).toEqual([
      "names account Assets:Bank:Checking",
      "names payee Example Shop",
      "names account Expenses:Food",
    ]);
    expect(reported(result)).toEqual([
      {
        journal: "main",
        code: "names/seen",
        message: "account Assets:Bank:Checking",
        span: spanOf("account Assets:Bank:Checking"),
      },
      {
        journal: "main",
        code: "core/unclaimed-directive",
        message: 'No plugin claims the directive "commodity"',
        span: spanOf("commodity USD"),
      },
      {
        journal: "main",
        code: "names/seen",
        message: "payee Example Shop",
        span: spanOf("payee Example Shop"),
      },
      {
        journal: "main",
        code: "names/seen",
        message: "account Expenses:Food",
        span: spanOf("account Expenses:Food"),
      },
      {
        journal: "main",
        code: "core/unclaimed-directive",
        message: 'No plugin claims the directive "alias"',
        span: spanOf("alias Food=Expenses:Food"),
      },
    ]);
  });

  it("visits the journals of a set one after another, in set order", async () => {
    const seen: string[] = [];
    const household = "account Assets:Joint\ncommodity SGD\naccount Expenses:Rent\n";
    const personal = "commodity USD\naccount Assets:Own\n";
    const result = await createHost({ plugins: [recorder("names", ["account"], seen)] }).run(
      setOf([
        ["household", household],
        ["personal", personal],
      ]),
    );

    expect(seen).toEqual([
      "names account Assets:Joint",
      "names account Expenses:Rent",
      "names account Assets:Own",
    ]);
    expect(reported(result).map((found) => JSON.stringify(found))).toEqual(
      [
        ["household", "names/seen", "account Assets:Joint", "account Assets:Joint\n"],
        [
          "household",
          "core/unclaimed-directive",
          'No plugin claims the directive "commodity"',
          "commodity SGD\n",
        ],
        ["household", "names/seen", "account Expenses:Rent", "account Expenses:Rent\n"],
        [
          "personal",
          "core/unclaimed-directive",
          'No plugin claims the directive "commodity"',
          "commodity USD\n",
        ],
        ["personal", "names/seen", "account Assets:Own", "account Assets:Own\n"],
      ].map(([journal, code, message, text = ""]) =>
        JSON.stringify({
          journal,
          code,
          message,
          span: spanIn(journal === "household" ? household : personal, text),
        }),
      ),
    );
  });

  it("visits a directive with indented lines once, at a span that covers them", async () => {
    const seen: string[] = [];
    const block = "account Assets:Bank:Checking\n    note Everyday spending\n    alias checking\n";
    const text = `${block}\ncommodity USD\n    format 1,000.00 USD\n`;
    const result = await createHost({ plugins: [recorder("names", ["account"], seen)] }).run(
      setOf([["main", text]]),
    );

    expect(seen).toEqual(["names account Assets:Bank:Checking"]);
    expect(result.diagnostics.map(({ code, span }) => ({ code, span }))).toEqual([
      { code: "names/seen", span: spanIn(text, block) },
      {
        code: "core/unclaimed-directive",
        span: spanIn(text, "commodity USD\n    format 1,000.00 USD\n"),
      },
    ]);
  });

  it("visits a last directive with no line break after it", async () => {
    const seen: string[] = [];
    const text = "account Assets:Cash\npayee Example Market";
    const result = await createHost({ plugins: [recorder("names", ["account"], seen)] }).run(
      setOf([["main", text]]),
    );

    expect(seen).toEqual(["names account Assets:Cash"]);
    expect(result.diagnostics.map(({ code, span }) => ({ code, span }))).toEqual([
      { code: "names/seen", span: spanIn(text, "account Assets:Cash\n") },
      {
        code: "core/unclaimed-directive",
        span: { start: text.indexOf("payee"), end: text.length },
      },
    ]);
  });

  it("interleaves the parsers of different plugins in file order", async () => {
    const seen: string[] = [];
    const text =
      "payee Example Shop\naccount Assets:Cash\npayee Example Market\naccount Expenses:Food\n";
    const result = await createHost({
      plugins: [recorder("accounts", ["account"], seen), recorder("payees", ["payee"], seen)],
    }).run(setOf([["main", text]]));

    expect(seen).toEqual([
      "payees payee Example Shop",
      "accounts account Assets:Cash",
      "payees payee Example Market",
      "accounts account Expenses:Food",
    ]);
    expect(result.diagnostics.map(({ code }) => code)).toEqual([
      "payees/seen",
      "accounts/seen",
      "payees/seen",
      "accounts/seen",
    ]);
  });

  it("lets a parser annotate its directive, read back by row in annotate", async () => {
    const declaredKey = defineColumn("directive")<string>("names/declared");
    const readBack: (string | undefined)[] = [];
    const plugin = definePlugin({
      name: "names",
      directives: {
        account: (directive, { annotate }) => {
          annotate(directive, declaredKey, directive.argument.toUpperCase());
        },
        // Claimed and left unannotated, so its column reads back as nothing.
        commodity: () => undefined,
      },
      annotate: ({ use, annotation }) => {
        for (const view of use(journalTablesKey).directives("account")) {
          readBack.push(annotation(view, declaredKey));
        }
        for (const view of use(journalTablesKey).directives("commodity")) {
          readBack.push(annotation(view, declaredKey));
        }
      },
    });
    const text = "account Assets:Cash\ncommodity USD\naccount Expenses:Food\n";
    const result = await createHost({ plugins: [plugin] }).run(setOf([["main", text]]));

    expect(result.diagnostics).toEqual([]);
    expect(readBack).toEqual(["ASSETS:CASH", "EXPENSES:FOOD", undefined]);
  });

  it("calls no parser and reports nothing for an empty journal", async () => {
    const seen: string[] = [];
    const result = await createHost({ plugins: [recorder("names", ["account"], seen)] }).run(
      setOf([["main", ""]]),
    );

    expect(seen).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });
});

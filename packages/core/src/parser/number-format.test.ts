import { describe, expect, it } from "vitest";
import { createHost, HostConfigError } from "../plugin/host.js";
import { readIncludeLines } from "./include-lines.js";
import { parseParts, type Part } from "./parse-parts.js";
import { parse } from "./parser.js";

const grocer = "2024-01-02 Grocer\n    Expenses:Food    1.000,50 EUR\n    Assets:Bank:Checking\n";

function amountsOf(source: string, decimalMark?: "." | ","): readonly unknown[] {
  const { tables } = decimalMark === undefined ? parse(source) : parse(source, { decimalMark });
  return tables.transactions.flatMap((transaction) =>
    transaction.postings.flatMap((posting) =>
      posting.amount === undefined ? [] : [posting.amount.value],
    ),
  );
}

function codesOf(source: string, decimalMark?: "." | ","): readonly string[] {
  const { diagnostics } =
    decimalMark === undefined ? parse(source) : parse(source, { decimalMark });
  return diagnostics.map(({ code }) => code);
}

/** The diagnostics a run of the journal gives, by code and the text of the line each is on. */
async function runOf(source: string): Promise<readonly { code: string; line: string }[]> {
  const { tables } = parse(source);
  const result = await createHost({ plugins: [] }).run({
    focus: "main",
    journals: new Map([["main", tables]]),
  });
  return result.diagnostics
    .filter(({ code }) => code !== "core/unclaimed-directive")
    .map(({ code, span }) => ({ code, line: source.slice(span.start, span.end) }));
}

function part(address: string, text: string, ...reads: (readonly Part[])[]): Part {
  const lines = readIncludeLines(text).filter(({ inCommentBlock }) => !inCommentBlock);
  return {
    address,
    text,
    includes: new Map(reads.map((parts, index) => [lines[index]?.span.start ?? -1, parts])),
  };
}

describe("a journal's --decimal-comma line", () => {
  it("reads every amount after it with a decimal comma and full stops between groups", () => {
    const source = `--decimal-comma\n\n${grocer}`;
    expect(codesOf(source)).toEqual([]);
    expect(amountsOf(source)).toEqual([{ quantity: 100050n, scale: 2, commodity: "EUR" }]);
  });

  it("reads a full stop group as a thousand and a lone comma as the decimal mark", () => {
    const source =
      "--decimal-comma\n2024-01-02 Fuel\n    Expenses:Fuel    1.000 EUR\n    Expenses:Fuel    0,125 EUR\n    Expenses:Fuel    1000,000 EUR\n    Assets:Bank:Checking\n";
    expect(codesOf(source)).toEqual([]);
    expect(amountsOf(source)).toEqual([
      { quantity: 1000n, scale: 0, commodity: "EUR" },
      { quantity: 125n, scale: 3, commodity: "EUR" },
      { quantity: 1000000n, scale: 3, commodity: "EUR" },
    ]);
  });

  it("gives each amount's style the journal's marks", () => {
    const { tables } = parse(`--decimal-comma\n${grocer}`);
    expect(tables.transactions[0]?.postings[0]?.amount?.style).toEqual({
      commodity: "EUR",
      placement: "suffix",
      spaced: true,
      decimalMark: ",",
      groupMark: ".",
      precision: 2,
    });
  });

  it("is a directive row of its own, which the core claims", async () => {
    const { tables } = parse(`--decimal-comma   \n${grocer}`);
    const directives = tables.entries.filter((entry) => entry.kind === "directive");
    expect(directives.map((directive) => directive.keyword)).toEqual(["--decimal-comma"]);
    const host = createHost({ plugins: [] });
    const result = await host.run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(result.diagnostics.map(({ code }) => code)).toEqual([]);
  });

  it("refuses a full stop before decimals, a comma between groups and groups of other widths", () => {
    for (const amount of ["12.50 EUR", "1,000.00 EUR", "1234.567 EUR"]) {
      const source = `--decimal-comma\n2024-01-02 Grocer\n    Expenses:Food    ${amount}\n    Assets:Bank:Checking\n`;
      expect(codesOf(source), amount).not.toEqual([]);
    }
  });

  it("is refused after an amount, and the amounts before it keep the full stop", () => {
    const before = "2024-01-01 Before\n    Expenses:Food    1.000 EUR\n    Assets:Bank:Checking\n";
    const source = `${before}\n--decimal-comma\n\n${grocer}`;
    expect(codesOf(source)).toEqual(["syntax/number-format-after-amount"]);
    expect(amountsOf(source)[0]).toEqual({ quantity: 1000n, scale: 3, commodity: "EUR" });
  });

  it("is refused after an include line, by the parser alone", async () => {
    const { diagnostics, tables } = parseParts(
      part("main.journal", `include a.journal\n--decimal-comma\n${grocer}`, [
        { address: "a.journal", text: "; nothing\n" },
      ]),
    );
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/number-format-after-amount"]);
    const result = await createHost({ plugins: [] }).run({
      focus: "main",
      journals: new Map([["main", tables]]),
    });
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("core/frontmatter-late-line");
  });

  it("reads a second identical line as the first, leaving the repeat to the frontmatter", () => {
    expect(codesOf(`--decimal-comma\n--decimal-comma\n${grocer}`)).toEqual([]);
    expect(amountsOf(`--decimal-comma\n--decimal-comma\n${grocer}`)).toEqual([
      { quantity: 100050n, scale: 2, commodity: "EUR" },
    ]);
  });

  it("is refused beside the full-stop line by the parser, on the second, and the first stays", async () => {
    const plain = "2024-01-02 Grocer\n    Expenses:Food    10 EUR\n    Assets:Bank:Checking\n";
    const tagFirst = `#ledgerlib config decimal-mark full-stop\n--decimal-comma\n${plain}`;
    expect(codesOf(tagFirst)).toEqual(["syntax/number-format-conflict"]);
    expect(await runOf(tagFirst)).toEqual([]);
    expect(parse(tagFirst).tables.numberFormat.declaredBy).toBe("tag");
    const lineFirst = `--decimal-comma\n#ledgerlib config decimal-mark full-stop\n${grocer}`;
    expect(
      parse(lineFirst).diagnostics.map(({ code, span }) => [
        code,
        lineFirst.slice(span.start, span.end),
      ]),
    ).toEqual([["syntax/number-format-conflict", "#ledgerlib config decimal-mark full-stop"]]);
    expect(await runOf(lineFirst)).toEqual([]);
    expect(amountsOf(lineFirst)).toEqual([{ quantity: 100050n, scale: 2, commodity: "EUR" }]);
  });

  it("is refused by the parser as late after any other entry, with no amount before it", async () => {
    for (const entry of [
      "account Assets:Bank:Checking\n",
      "commodity EUR\n",
      "commodity EUR\n    format 1.000 EUR\n",
      "2024-01-01 Note\n",
    ]) {
      for (const declaration of ["--decimal-comma", "#ledgerlib config decimal-mark full-stop"]) {
        const source = `${entry}${declaration}\n2024-01-02 Grocer\n    Expenses:Food    10 EUR\n    Assets:Bank:Checking\n`;
        expect(
          parse(source).diagnostics.map(({ code, span }) => [
            code,
            source.slice(span.start, span.end),
          ]),
          `${entry} ${declaration}`,
        ).toEqual([["syntax/number-format-late", declaration]]);
        expect(
          (await runOf(source)).filter(({ code }) => code.startsWith("core/frontmatter")),
          `${entry} ${declaration}`,
        ).toEqual([]);
      }
    }
  });

  it("gives one error, the parser's, for a declaration after an amount, not a late line besides", async () => {
    const before = "2024-01-01 Before\n    Expenses:Food    1.000 EUR\n    Assets:Bank:Checking\n";
    for (const declaration of ["--decimal-comma", "#ledgerlib config decimal-mark full-stop"]) {
      const source = `${before}${declaration}\n2024-01-02 After\n    Expenses:Food    10 EUR\n    Assets:Bank:Checking\n`;
      expect(codesOf(source), declaration).toEqual(["syntax/number-format-after-amount"]);
      expect(await runOf(source), declaration).toEqual([]);
    }
  });

  it("still reports another ledgerlib line after an amount as late", async () => {
    const before = "2024-01-01 Before\n    Expenses:Food    1.000 EUR\n    Assets:Bank:Checking\n";
    const source = `${before}#ledgerlib plugin uses accounts\n`;
    expect((await runOf(source)).map(({ code }) => code)).toContain("core/frontmatter-late-line");
  });

  it("is not late after comments and comment blocks", async () => {
    const source = `; a note\n#ledgerlib rule core/frontmatter-near-miss error\ncomment\nkept\nend comment\n--decimal-comma\n${grocer}`;
    expect(codesOf(source)).toEqual([]);
    expect(parse(source).tables.numberFormat.declaredBy).toBe("line");
  });

  it("is refused a second time after an amount", () => {
    const before = "2024-01-01 Before\n    Expenses:Food    1.000 EUR\n    Assets:Bank:Checking\n";
    expect(codesOf(`--decimal-comma\n${before}--decimal-comma\n`)).toEqual([
      "syntax/number-format-after-amount",
    ]);
  });

  it("is refused in an included part, and carries on into the journal after it as ledger does", () => {
    const after = "2024-01-03 After\n    Expenses:Food    1.000 EUR\n    Assets:Bank:Checking\n";
    const { tables, diagnostics } = parseParts(
      part("main.journal", `include a.journal\n${after}`, [
        { address: "a.journal", text: `--decimal-comma\n${grocer}` },
      ]),
    );
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/number-format-in-part"]);
    expect(tables.transactions.map(({ postings }) => postings[0]?.amount?.value)).toEqual([
      { quantity: 100050n, scale: 2, commodity: "EUR" },
      { quantity: 1000n, scale: 0, commodity: "EUR" },
    ]);
  });

  it("gives a declaration in a part one error, the part's, whatever comes before it there", () => {
    const { diagnostics } = parseParts(
      part("top.journal", "include a.journal\n", [
        { address: "a.journal", text: `account Assets:Bank:Checking\n--decimal-comma\n${grocer}` },
      ]),
    );
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/number-format-in-part"]);
  });

  it("reads a full-stop line in an included part as the comment ledger reads it, changing no mark", () => {
    const { tables, diagnostics } = parseParts(
      part("top.journal", `--decimal-comma\ninclude a.journal\n${grocer}`, [
        {
          address: "a.journal",
          text: "#ledgerlib config decimal-mark full-stop\n",
          includes: new Map(),
        },
      ]),
    );
    expect(diagnostics).toEqual([]);
    expect(tables.numberFormat.declaredBy).toBe("line");
    expect(
      tables.transactions.flatMap((transaction) =>
        transaction.postings.flatMap((posting) =>
          posting.amount === undefined ? [] : [posting.amount.value],
        ),
      ),
    ).toEqual([{ quantity: 100050n, scale: 2, commodity: "EUR" }]);
  });

  it("reads an included part with the root's decimal comma", () => {
    const { tables, diagnostics } = parseParts(
      part("main.journal", "--decimal-comma\ninclude a.journal\n", [
        { address: "a.journal", text: grocer },
      ]),
    );
    expect(diagnostics).toEqual([]);
    expect(tables.numberFormat).toEqual({ decimalMark: ",", groupMark: ".", declaredBy: "line" });
    expect(tables.transactions[0]?.postings[0]?.amount?.value).toEqual({
      quantity: 100050n,
      scale: 2,
      commodity: "EUR",
    });
  });
});

/** A config of no plugin that sets `rules`. */
const config = (rules: Readonly<Record<string, "off" | "warning">>) => ({ plugins: [], rules });

describe("a number format the config cannot loosen", () => {
  it.each([
    "syntax/number-format-late",
    "syntax/number-format-conflict",
    "syntax/number-format-after-amount",
    "syntax/number-format-in-part",
  ])("has no rule %s a config could name", (code) => {
    expect(() => createHost(config({ [code]: "off" }))).toThrow(HostConfigError);
  });

  it("refuses the line beside the full-stop line, which ledger reads as 1001, even with the frontmatter's conflict off", async () => {
    const source = `#ledgerlib config decimal-mark full-stop\n--decimal-comma\n2024-01-02 Grocer\n    Expenses:Food    1.001 EUR\n    Assets:Bank:Checking\n`;
    const { tables, diagnostics } = parse(source);
    expect(diagnostics.map(({ code }) => code)).toEqual(["syntax/number-format-conflict"]);
    const result = await createHost(config({ "core/frontmatter-conflict": "off" })).run({
      focus: "main",
      journals: new Map([["main", tables]]),
    });
    expect(result.diagnostics).toEqual([]);
    expect(diagnostics[0]?.severity).toBe("error");
  });

  it("refuses the line below a format line, which ledger reads with a full stop, even with late lines a warning", async () => {
    const source = `commodity EUR\n    format 1.000 EUR\n--decimal-comma\n2024-01-02 Grocer\n    Expenses:Food    1.000,00 EUR\n    Assets:Bank:Checking\n`;
    const { tables, diagnostics } = parse(source);
    expect(diagnostics.map(({ code, severity }) => [code, severity])).toEqual([
      ["syntax/number-format-late", "error"],
    ]);
    const result = await createHost(config({ "core/frontmatter-late-line": "warning" })).run({
      focus: "main",
      journals: new Map([["main", tables]]),
    });
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("core/frontmatter-late-line");
  });
});

describe("a journal's number format", () => {
  it("is the full stop when nothing declares one", () => {
    const { tables } = parse(
      "2024-01-02 Grocer\n    Expenses:Food    1,000.50 EUR\n    Assets:Bank:Checking\n",
    );
    expect(tables.numberFormat).toEqual({
      decimalMark: ".",
      groupMark: ",",
      declaredBy: "default",
    });
  });

  it("is the caller's default when nothing declares one", () => {
    const { tables, diagnostics } = parse(grocer, { decimalMark: "," });
    expect(diagnostics).toEqual([]);
    expect(tables.numberFormat).toEqual({
      decimalMark: ",",
      groupMark: ".",
      declaredBy: "default",
    });
    expect(amountsOf(grocer, ",")).toEqual([{ quantity: 100050n, scale: 2, commodity: "EUR" }]);
  });

  it("says the line declared it", () => {
    expect(parse(`--decimal-comma\n${grocer}`).tables.numberFormat.declaredBy).toBe("line");
  });

  it("is the full stop a journal's full-stop line states, whatever the caller's default", () => {
    const source =
      "#ledgerlib config decimal-mark full-stop\n2024-01-02 Grocer\n    Expenses:Food    1,000.50 EUR\n    Assets:Bank:Checking\n";
    const { tables, diagnostics } = parse(source, { decimalMark: "," });
    expect(diagnostics).toEqual([]);
    expect(tables.numberFormat).toEqual({ decimalMark: ".", groupMark: ",", declaredBy: "tag" });
    expect(amountsOf(source, ",")).toEqual([{ quantity: 100050n, scale: 2, commodity: "EUR" }]);
  });

  it("refuses an undeclared decimal comma", () => {
    expect(codesOf(grocer)).toEqual(["syntax/unexpected-text"]);
    expect(
      codesOf("2024-01-02 Grocer\n    Expenses:Food    12,5 EUR\n    Assets:Bank:Checking\n"),
    ).toEqual(["syntax/invalid-amount"]);
  });
});

describe("a journal read with a decimal comma it does not declare", () => {
  it("is warned to add the --decimal-comma line", async () => {
    const host = createHost({ plugins: [] });
    const { tables } = parse(grocer, { decimalMark: "," });
    const result = await host.run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(
      result.diagnostics.map(({ code, severity, span }) => ({ code, severity, span })),
    ).toEqual([
      { code: "core/number-format-from-default", severity: "warning", span: { start: 0, end: 0 } },
    ]);
  });

  it("is not warned when it declares its format", async () => {
    const host = createHost({ plugins: [] });
    for (const source of [
      `--decimal-comma\n${grocer}`,
      "#ledgerlib config decimal-mark full-stop\n",
    ]) {
      const { tables } = parse(source, { decimalMark: "," });
      const result = await host.run({ focus: "main", journals: new Map([["main", tables]]) });
      expect(result.diagnostics, source).toEqual([]);
    }
  });
});

describe("the spelling of the --decimal-comma line", () => {
  it("is exactly --decimal-comma, where ledger also reads --decimal-comma=1 and a note after it", () => {
    for (const line of ["--decimal-comma=1", "--decimal-comma ; a note", "--decimal-commas"]) {
      const { tables, diagnostics } = parse(`${line}\n${grocer}`);
      expect(
        diagnostics.map(({ code }) => code),
        line,
      ).toContain("syntax/unexpected-text");
      expect(tables.numberFormat.declaredBy, line).toBe("default");
    }
  });
});

describe("a journal read with the full stop", () => {
  it("is not warned, whether it declares the full stop or not", async () => {
    const host = createHost({ plugins: [] });
    const source =
      "2024-01-02 Grocer\n    Expenses:Food    1,000.50 EUR\n    Assets:Bank:Checking\n";
    const { tables } = parse(source);
    const result = await host.run({ focus: "main", journals: new Map([["main", tables]]) });
    expect(result.diagnostics).toEqual([]);
  });
});

async function codesUnder(source: string, from: "config" | "flag"): Promise<readonly string[]> {
  const host = createHost({ plugins: [] });
  const { tables } = parse(source, { decimalMark: "," });
  const result = await host.run({
    focus: "main",
    journals: new Map([["main", tables]]),
    defaultDecimalMark: { mark: ",", from },
  });
  return result.diagnostics.map(({ code }) => code);
}

describe("the --decimal-comma flag (F7)", () => {
  const fullStop =
    "#ledgerlib config decimal-mark full-stop\n2024-01-02 Grocer\n    Expenses:Food    1,000.50 EUR\n    Assets:Bank:Checking\n";

  it("warns a journal that states the full stop that the flag did not apply to it", async () => {
    expect(await codesUnder(fullStop, "flag")).toEqual(["core/number-format-flag-not-applied"]);
  });

  it("is quiet for a journal that states the full stop under the config's comma", async () => {
    expect(await codesUnder(fullStop, "config")).toEqual([]);
  });

  it("is quiet for a journal that declares the decimal comma itself", async () => {
    expect(await codesUnder(`--decimal-comma\n${grocer}`, "flag")).toEqual([]);
  });
});

describe("the edges of a declaration", () => {
  it("reads a full-stop line with words after it as no declaration, under a comma default", () => {
    const { tables } = parse(`#ledgerlib config decimal-mark full-stop extra\n${grocer}`, {
      decimalMark: ",",
    });
    expect(tables.numberFormat).toEqual({
      decimalMark: ",",
      groupMark: ".",
      declaredBy: "default",
    });
  });

  it("does not warn a full-stop journal when a request's own mark is the full stop", async () => {
    const { tables } = parse(
      "#ledgerlib config decimal-mark full-stop\n2024-01-02 Grocer\n    Expenses:Food    10 EUR\n    Assets:Bank:Checking\n",
    );
    const result = await createHost({ plugins: [] }).run({
      focus: "main",
      journals: new Map([["main", tables]]),
      defaultDecimalMark: { mark: ".", from: "flag" },
    });
    expect(result.diagnostics.map(({ code }) => code)).toEqual([]);
  });

  it("measures an unreadable price line's amount in the mark in force there", () => {
    const declared = "--decimal-comma\nP 2024-01-02 ABC 1.000,50 EUR extra\n";
    const { diagnostics } = parse(declared);
    expect(
      diagnostics.map(({ code, span }) => [code, declared.slice(span.start, span.end)]),
    ).toEqual([["syntax/unexpected-text", "extra"]]);
  });
});

function messagesOf(declaration: string, body: string): readonly string[] {
  const entry = body.startsWith("P ") ? body : `2024-01-02 Broker\n${body}`;
  return parse(`${declaration}${entry}\n`).diagnostics.map(({ message }) => message);
}

describe("a syntax error's example amount", () => {
  const lines: readonly (readonly [string, string, string])[] = [
    ["a price that is no amount", "P 2024-01-02 ABC USD", "$20.00"],
    [
      "a lot price without a commodity",
      "    Assets:Broker    10 ABC {20}\n    Assets:Bank:Checking",
      "{USD 20.00}",
    ],
    [
      "a cost without a commodity",
      "    Assets:Broker    10 ABC @ 20\n    Assets:Bank:Checking",
      "@ USD 20.00",
    ],
    ["empty braces", "    Assets:Broker    10 ABC {}\n    Assets:Bank:Checking", "{USD 20.00}"],
    [
      "a cost marker with no price",
      "    Assets:Broker    10 ABC @\n    Assets:Bank:Checking",
      "@ USD 20.00",
    ],
  ];

  it.each(lines)("is written with the full stop for %s by default", (_, body, example) => {
    expect(messagesOf("", body).some((message) => message.includes(example))).toBe(true);
  });

  it.each(lines)("is written with the journal's decimal comma for %s", (_, body, example) => {
    const messages = messagesOf("--decimal-comma\n", body);
    expect(messages.some((message) => message.includes(example.replace(".", ",")))).toBe(true);
    expect(messages.some((message) => message.includes(example))).toBe(false);
  });
});

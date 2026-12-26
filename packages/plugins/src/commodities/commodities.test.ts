import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { commoditiesPlugin, commodityDeclarationsKey, commodityStylesKey } from "./commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

async function run(source: string) {
  const host = createHost({ plugins: [commoditiesPlugin] });
  const result = await host.run(journalSetOf(parse(source)));
  return { diagnostics: result.diagnostics, declarations: result.use(commodityDeclarationsKey) };
}

describe("commoditiesPlugin", () => {
  it("claims commodity directives, including their format and note sub-directives", async () => {
    const { diagnostics } = await run("commodity USD\n  format 1,000.00 USD\n  note US dollar\n");
    expect(diagnostics).toEqual([]);
  });

  it("finds a declared commodity", async () => {
    const { declarations } = await run("commodity EUR\n");
    expect(declarations.find("EUR")?.keyword).toBe("commodity");
  });

  it("finds nothing for an undeclared commodity", async () => {
    const { declarations } = await run("commodity EUR\n");
    expect(declarations.find("USD")).toBeUndefined();
  });

  it("returns the first declaration when a commodity is declared twice", async () => {
    const { declarations } = await run(
      "commodity USD\n  note first\ncommodity USD\n  note second\n",
    );
    expect(declarations.find("USD")?.body[0]?.argument).toBe("first");
  });

  it("finds a symbol commodity", async () => {
    const { declarations } = await run("commodity $\n");
    expect(declarations.find("$")?.argument).toBe("$");
  });

  it("finds a commodity followed by a comment", async () => {
    const { declarations } = await run("commodity EUR  ; note\n");
    expect(declarations.find("EUR")?.keyword).toBe("commodity");
  });

  it("does not declare a commodity from a sample amount", async () => {
    const { declarations } = await run("commodity 1,000.00 EUR\n");
    expect(declarations.find("EUR")).toBeUndefined();
  });

  it("reports a commodity directive with no name and does not declare it", async () => {
    const { diagnostics, declarations } = await run("commodity\n");
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "commodities/missing-commodity-name",
    ]);
    expect(diagnostics[0]?.message).toBe(
      'A "commodity" directive needs a commodity name. Write it as "commodity EUR".',
    );
    expect(declarations.find("")).toBeUndefined();
  });
});

describe("commodity-alias rule", () => {
  it("refuses an alias line under a commodity declaration", async () => {
    const parsed = parse("commodity USD\n    alias UNIT\n");
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [commoditiesPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "commodities/commodity-alias",
        message:
          'ledger reads amounts written in "UNIT" as "USD" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write those amounts in "USD", or declare "commodity UNIT" if it is a commodity of its own.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });
});

describe("lines ledger does not read under a commodity", () => {
  it("leaves ALIAS, VALUE, Value and Default lines alone", async () => {
    const { diagnostics } = await run(
      "commodity USD\n    ALIAS UNIT\n    VALUE 5 EUR\n    Value 5 EUR\n    Default yes\n",
    );
    expect(diagnostics).toEqual([]);
  });
});

describe("commodity-default rule", () => {
  it("refuses a default line under a commodity declaration", async () => {
    const parsed = parse("commodity ACME\n    default\n");
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [commoditiesPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "commodities/commodity-default",
        message:
          'ledger marks "ACME" as the default commodity because of this line, which changes what -V converts, and ledgerlib does not apply it, so the two would report different values. Remove the line.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });
});

describe("commodity-value rule", () => {
  it("quotes a value with its comment, as ledger reads it", async () => {
    const { diagnostics } = await run("commodity ACME\n    value 5 USD ; note\n");
    expect(diagnostics.map((found) => found.message)).toEqual([
      'ledger values "ACME" by the expression "5 USD ; note" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it. ledger reads everything after "value" on this line, comments included, as its argument, so move a comment to a line of its own.',
    ]);
  });

  it("refuses a value line under a commodity declaration", async () => {
    const parsed = parse("commodity ACME\n    value 5 USD\n");
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [commoditiesPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "commodities/commodity-value",
        message:
          'ledger values "ACME" by the expression "5 USD" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });
});

describe("commoditiesPlugin styles", () => {
  it("infers one style per commodity from the amounts postings write", async () => {
    const host = createHost({ plugins: [commoditiesPlugin] });
    const result = await host.run(
      journalSetOf(
        parse(
          [
            "2024-01-01 Opening",
            "  Assets:Bank:Checking  $1,250.00",
            "  Assets:Broker  10 ACME",
            "  Equity:Opening",
            "",
            "2024-01-02 Coffee",
            "  Expenses:Food  $3.5",
            "  Assets:Bank:Checking",
            "",
          ].join("\n"),
        ),
      ),
    );
    expect(Object.fromEntries(result.use(commodityStylesKey))).toEqual({
      $: {
        commodity: "$",
        placement: "prefix",
        spaced: false,
        decimalMark: ".",
        groupMark: ",",
        precision: 2,
      },
      ACME: {
        commodity: "ACME",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: null,
        precision: 0,
      },
    });
  });

  it("provides no styles for a journal without amounts", async () => {
    const host = createHost({ plugins: [commoditiesPlugin] });
    const result = await host.run(journalSetOf(parse("commodity EUR\n")));
    expect(result.use(commodityStylesKey).size).toBe(0);
  });
});

async function stylesOf(lines: readonly string[]) {
  const host = createHost({ plugins: [commoditiesPlugin] });
  const result = await host.run(journalSetOf(parse(lines.join("\n"))));
  return Object.fromEntries(result.use(commodityStylesKey));
}

async function codesOf(lines: readonly string[]) {
  const { diagnostics } = await run(lines.join("\n"));
  return diagnostics.map((diagnostic) => diagnostic.code);
}

const eurosAtFourPlaces = [
  "2024-01-01 Opening",
  "  Assets:Bank:Checking  1,234.5678 EUR",
  "  Equity:Opening",
  "",
];

describe("commoditiesPlugin styles from postings", () => {
  it("merges the styles of every posting amount in the journal", async () => {
    const styles = await stylesOf([
      "2024-01-01 Gift",
      "  Assets:Bank:Checking  $5.5",
      "  Income:Gifts",
      "",
      "2024-01-02 Gift",
      "  Assets:Bank:Checking  $1,000.25",
      "  Income:Gifts",
      "",
      "2024-01-03 Fee",
      "  Expenses:Fees  3 EUR",
      "  Assets:Bank:Checking",
      "",
    ]);
    expect(styles["$"]).toEqual({
      commodity: "$",
      placement: "prefix",
      spaced: false,
      decimalMark: ".",
      groupMark: ",",
      precision: 2,
    });
    expect(styles["EUR"]?.placement).toBe("suffix");
  });

  it("ignores invalid entries", async () => {
    expect(await stylesOf(["2024-02-30 Gift", "  A  $5", "  B", ""])).toEqual({});
  });

  it("takes no style from the amounts of P directives", async () => {
    const styles = await stylesOf([
      "P 2024-01-15 ACME $20.00",
      "",
      "2024-01-16 Gift",
      "  Assets:Bank:Checking  $200",
      "  Income:Gifts",
      "",
    ]);
    expect(styles["$"]?.precision).toBe(0);
  });

  it("takes no style from the amounts of lot prices and costs", async () => {
    const styles = await stylesOf([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {= SGD 30.00} @ SGD 31.50",
      "  Assets:Cash  USD -300",
      "",
      "2024-01-02 Buy",
      "  Assets:Brokerage  10 ACME @@ EUR 400.000",
      "  Assets:Cash  EUR -400",
      "",
    ]);
    expect(styles["SGD"]).toBeUndefined();
    expect(styles["EUR"]).toMatchObject({ placement: "prefix", spaced: true, precision: 0 });
  });

  it("styles a commodity from its posting amounts when it also appears in a cost", async () => {
    const styles = await stylesOf([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME @ USD 31.567",
      "  Assets:Cash  -315.67 USD",
      "",
    ]);
    expect(styles["USD"]).toMatchObject({ placement: "suffix", precision: 2 });
  });
});

describe("commoditiesPlugin format", () => {
  it("declares every part of the style when it comes before any amount", async () => {
    expect(
      await stylesOf(["commodity EUR", "  format EUR1000.0", "", ...eurosAtFourPlaces]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "prefix",
        spaced: false,
        decimalMark: ".",
        groupMark: null,
        precision: 1,
      },
    });
  });

  it("keeps a declared style when later amounts are written differently", async () => {
    expect(
      await stylesOf([
        "commodity EUR",
        "  format 1000.00 EUR",
        "",
        ...eurosAtFourPlaces,
        "2024-01-02 Refund",
        "  Assets:Bank:Checking  EUR 1.12345",
        "  Equity:Opening",
        "",
      ]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: null,
        precision: 2,
      },
    });
  });

  it("merges with the amounts written before it and ignores those after", async () => {
    expect(
      await stylesOf([
        "2024-01-01 Opening",
        "  Assets:Bank:Checking  1234.5 EUR",
        "  Equity:Opening",
        "",
        "commodity EUR",
        "  format EUR1,000.000",
        "",
        "2024-01-02 Refund",
        "  Assets:Bank:Checking  EUR 1.12345",
        "  Equity:Opening",
        "",
      ]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 3,
      },
    });
  });

  it("declares a style for a commodity no posting writes", async () => {
    expect(
      await stylesOf([
        "commodity SGD",
        "  format 1,000.00 SGD",
        "",
        "P 2024-01-01 ACME 12345.6 SGD",
        "",
      ]),
    ).toEqual({
      SGD: {
        commodity: "SGD",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 2,
      },
    });
  });

  it("uses the first format line under one directive", async () => {
    expect(
      await stylesOf([
        "commodity EUR",
        "  format 1,000.00 EUR",
        "  format EUR1000",
        "",
        ...eurosAtFourPlaces,
      ]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 2,
      },
    });
  });

  it("uses the first format line across directives for one commodity", async () => {
    expect(
      await stylesOf([
        "commodity EUR",
        "  note Euros",
        "commodity EUR",
        "  format EUR1000",
        "commodity EUR",
        "  format 1,000.00 EUR",
        "",
        ...eurosAtFourPlaces,
      ]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "prefix",
        spaced: false,
        decimalMark: ".",
        groupMark: null,
        precision: 0,
      },
    });
  });

  it("ignores the sign of a format", async () => {
    expect(await stylesOf(["commodity EUR", "  format -1,000.00 EUR", ""])).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 2,
      },
    });
  });

  it("accepts a format followed by a comment", async () => {
    expect(await codesOf(["commodity EUR", "  format 1,000.00 EUR  ; two places", ""])).toEqual([]);
  });

  it("declares no style from a format line it refuses", async () => {
    expect(
      await stylesOf([
        "commodity EUR",
        "  format $1,000.00",
        "  format abc",
        "",
        ...eurosAtFourPlaces,
      ]),
    ).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 4,
      },
    });
  });

  it("reports a format written in another commodity", async () => {
    const { diagnostics } = await run("commodity EUR\n  format $1,000.00\n");
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "commodities/format-commodity-mismatch",
    ]);
    expect(diagnostics[0]?.message).toBe(
      'The format "$1,000.00" is not written in EUR, the commodity this directive declares. Write it in EUR, as in "format 1,000.00 EUR".',
    );
  });

  it("reports a format written with no commodity", async () => {
    expect(await codesOf(["commodity EUR", "  format 1,000.00", ""])).toEqual([
      "commodities/format-commodity-mismatch",
    ]);
  });

  it("reports a format that is not an amount", async () => {
    const { diagnostics } = await run("commodity EUR\n  format abc\n");
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "commodities/invalid-format",
    ]);
    expect(diagnostics[0]?.message).toBe(
      'The format "abc" is not an amount. Write one amount in EUR, as in "format 1,000.00 EUR".',
    );
  });

  it.each(["", "1.000,00 EUR", "1,000.00 EUR 3"])(
    "reports the format %j as invalid",
    async (format) => {
      expect(await codesOf(["commodity EUR", `  format ${format}`, ""])).toEqual([
        "commodities/invalid-format",
      ]);
    },
  );

  it("reports every format line it refuses, not only the first", async () => {
    expect(
      await codesOf([
        "commodity EUR",
        "  format 1,000.00 EUR",
        "  format $1",
        "commodity EUR",
        "  format abc",
        "",
      ]),
    ).toEqual(["commodities/format-commodity-mismatch", "commodities/invalid-format"]);
  });

  it("checks no format under a directive that names no commodity", async () => {
    expect(await codesOf(["commodity", "  format 1,000.00 EUR", ""])).toEqual([
      "commodities/missing-commodity-name",
    ]);
  });
});

// Observed on ledger 3.4.1: a periodic posting's amount sets a commodity's style as a posting
// amount does, in file order against a format line, though no report shows the amount itself.
describe("commoditiesPlugin styles from periodic transactions", () => {
  const groceries = ["2024-01-05 Example Grocer", "  Expenses:Food  2500 SGD", "  Assets:Cash", ""];
  const budget = ["~ monthly", "  Expenses:Food  SGD 1,000.000", "  Assets:Cash", ""];
  const format = ["commodity SGD", "  format 1,000.0 SGD", ""];

  it("merges a periodic posting's amount into the style", async () => {
    expect(await stylesOf([...budget, ...groceries])).toEqual({
      SGD: {
        commodity: "SGD",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 3,
      },
    });
  });

  it("merges it whether the periodic transaction comes before or after the postings", async () => {
    expect(await stylesOf([...groceries, ...budget])).toEqual(
      await stylesOf([...budget, ...groceries]),
    );
  });

  it("merges a periodic amount written before a format line into it", async () => {
    expect(await stylesOf([...budget, ...format, ...groceries])).toEqual({
      SGD: {
        commodity: "SGD",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 3,
      },
    });
  });

  it("leaves a format line's style as it is for a periodic amount written after it", async () => {
    expect(await stylesOf([...format, ...budget, ...groceries])).toEqual({
      SGD: {
        commodity: "SGD",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: ",",
        precision: 1,
      },
    });
  });

  it("gives a style to a commodity written only in a periodic transaction", async () => {
    expect(await stylesOf(["~ yearly", "  Expenses:Gifts  10 ACME", "  Assets:Cash", ""])).toEqual({
      ACME: {
        commodity: "ACME",
        placement: "suffix",
        spaced: true,
        decimalMark: ".",
        groupMark: null,
        precision: 0,
      },
    });
  });
});

async function runWith(source: string) {
  const host = createHost({ plugins: [commoditiesPlugin] });
  const result = await host.run(journalSetOf(parse(source)));
  return { diagnostics: result.diagnostics, styles: result.use(commodityStylesKey) };
}

describe("commodity styles in a decimal-comma journal", () => {
  const grocer = "2024-01-02 Grocer\n  Expenses:Food  1.000,50 EUR\n  Assets:Bank:Checking\n";

  it("gives a commodity the journal's marks", async () => {
    const { diagnostics, styles } = await runWith(`--decimal-comma\n${grocer}`);
    expect(diagnostics).toEqual([]);
    expect(Object.fromEntries(styles)).toEqual({
      EUR: {
        commodity: "EUR",
        placement: "suffix",
        spaced: true,
        decimalMark: ",",
        groupMark: ".",
        precision: 2,
      },
    });
  });

  it("reads a format line in the journal's marks, three decimals included", async () => {
    const { diagnostics, styles } = await runWith(
      `--decimal-comma\ncommodity EUR\n  format 1.000,000 EUR\n${grocer}`,
    );
    expect(diagnostics).toEqual([]);
    expect(styles.get("EUR")).toMatchObject({ decimalMark: ",", groupMark: ".", precision: 3 });
  });

  it("refuses a format written in the full stop's marks, with an example in the journal's", async () => {
    const { diagnostics } = await runWith(
      `--decimal-comma\ncommodity EUR\n  format 1,000.00 EUR\n${grocer}`,
    );
    expect(diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: "commodities/invalid-format",
        message:
          'The format "1,000.00 EUR" is not an amount. Write one amount in EUR, as in "format 1.000,00 EUR".',
      },
    ]);
  });
});

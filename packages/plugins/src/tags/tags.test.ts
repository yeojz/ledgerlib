import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { tagsKey, tagsPlugin } from "./tags.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

type RuleSettings = Parameters<typeof createHost>[0]["rules"];

function run(
  source: string,
  plugins: Parameters<typeof createHost>[0]["plugins"],
  rules?: RuleSettings,
) {
  const parsed = parse(source);
  const host = createHost({ plugins, ...(rules ? { rules } : {}) });
  return host.run(journalSetOf(parsed));
}

const withTags = (source: string, rules?: RuleSettings) => run(source, [tagsPlugin], rules);

describe("tag directive", () => {
  it("accepts a declaration without reporting it", async () => {
    expect((await withTags("tag uuid\n")).diagnostics).toEqual([]);
  });

  it("accepts several declarations", async () => {
    const source = ["tag uuid", "tag Receipt", "tag Trip", ""].join("\n");
    expect((await withTags(source)).diagnostics).toEqual([]);
  });

  it("reports core/unclaimed-directive when the plugin is not loaded", async () => {
    const result = await run("tag uuid\n", []);
    expect(result.diagnostics.map((found) => found.code)).toEqual(["core/unclaimed-directive"]);
  });
});

describe("missing-tag-name rule", () => {
  it.each(["tag\n", "tag ; comment\n"])("reports %j as an error", async (source) => {
    const parsed = parse(source);
    const { tables } = parsed;
    const result = await createHost({ plugins: [tagsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "tags/missing-tag-name",
        message: 'A "tag" directive needs a tag name. Write it as "tag UUID".',
        span: {
          start: tables.entries[0]?.start,
          end: tables.entries[0]?.end,
        },
        journal: "main",
      },
    ]);
  });

  it("can be turned off through host rules", async () => {
    expect((await withTags("tag\n", { "tags/missing-tag-name": "off" })).diagnostics).toEqual([]);
  });
});

describe("unrun-check and unrun-assert rules", () => {
  const source = ["tag Trip", "    check value =~ /^m/", '    assert value != "beach"', ""].join(
    "\n",
  );

  it("warns on a check line and refuses an assert line under a declaration", async () => {
    const parsed = parse(source);
    const { tables } = parsed;
    const directive = tables.entries[0];
    const lines = directive?.kind === "directive" ? directive.body : [];
    const result = await createHost({ plugins: [tagsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "tags/unrun-check",
        message:
          'This "check" line is not run: ledgerlib does not evaluate it, while ledger warns when it is false. Check the journal with ledger, then turn off tags/unrun-check in the config file.',
        span: { start: lines[0]?.start, end: lines[0]?.end },
        journal: "main",
      },
      {
        severity: "error",
        code: "tags/unrun-assert",
        message:
          'This "assert" line is not run: ledgerlib does not evaluate it, while ledger refuses the journal when it is false. Check the journal with ledger, then turn off tags/unrun-assert in the config file.',
        span: { start: lines[1]?.start, end: lines[1]?.end },
        journal: "main",
      },
    ]);
  });

  it("turns check lines off without touching assert lines", async () => {
    const result = await withTags(source, { "tags/unrun-check": "off" });
    expect(result.diagnostics.map(({ severity, code }) => [severity, code])).toEqual([
      ["error", "tags/unrun-assert"],
    ]);
  });

  it("can be turned off through host rules", async () => {
    const rules = { "tags/unrun-check": "off", "tags/unrun-assert": "off" } as const;
    expect((await withTags(source, rules)).diagnostics).toEqual([]);
  });
});

function transactionWith(...comments: readonly string[]): string {
  return [
    "2024-01-01 Example Grocer",
    ...comments.map((comment) => `    ; ${comment}`),
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

const neverDeclared = (key: string): string =>
  `The tag "${key}" is used but never declared. Add "tag ${key}" above its first use, or check the tag name for a typo.`;

const postingValueMessage = (value: string): string =>
  `ledger values this posting by the expression "${value}" per unit under -V and -X because of this tag, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the tag; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.`;

async function valuationTagMessages(source: string): Promise<readonly string[]> {
  const result = await withTags(source);
  return result.diagnostics
    .filter((found) => found.code === "tags/valuation-tag")
    .map((found) => found.message);
}

describe("valuation-tag rule", () => {
  it("refuses a VALUE tag on a posting as an error at the tag", async () => {
    const source =
      "2024-01-01 Broker\n    Assets:Broker  10 ACME  ; VALUE:: 300 USD\n    Equity:Opening\n";
    const tag = "VALUE:: 300 USD";
    const result = await withTags(source);
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "tags/valuation-tag",
        message: postingValueMessage("300 USD"),
        span: { start: source.indexOf(tag), end: source.indexOf(tag) + tag.length },
        journal: "main",
      },
    ]);
  });

  it("refuses a VALUE tag on a transaction, which ledger applies to each posting", async () => {
    expect(await valuationTagMessages(transactionWith("Value: 300 USD"))).toEqual([
      'ledger values every posting of this transaction by the expression "300 USD" per unit under -V and -X because of this tag, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the tag; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.',
    ]);
  });

  it.each([
    ["value: 300 USD", "300 USD"],
    ['VALUE:: "300 USD"', "300 USD"],
    ["Value:: 150 USD * 2", "150 USD * 2"],
    ['VALUE:: "  "', "  "],
  ])("refuses %s in any casing and form that has a value", async (tag, value) => {
    const source = `2024-01-01 Broker\n    Assets:Broker  10 ACME  ; ${tag}\n    Equity:Opening\n`;
    expect(await valuationTagMessages(source)).toEqual([postingValueMessage(value)]);
  });

  it("refuses a transaction's VALUE tag when a posting carries an empty quoted one", async () => {
    const source =
      '2024-01-01 Broker\n    ; VALUE: 300 USD\n    Assets:Broker  10 ACME  ; VALUE:: ""\n    Equity:Opening\n';
    expect(await valuationTagMessages(source)).toEqual([
      'ledger values every posting of this transaction by the expression "300 USD" per unit under -V and -X because of this tag, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the tag; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.',
    ]);
  });

  it("refuses a VALUE tag written after an empty one, which ledger values by", async () => {
    const source =
      "2024-01-01 Broker\n    Assets:Broker  10 ACME\n    ; Value:\n    ; VALUE: 300 USD\n    Equity:Opening\n";
    expect(await valuationTagMessages(source)).toEqual([postingValueMessage("300 USD")]);
  });

  it.each([":VALUE:", "VALUE:", 'VALUE:: ""', "VALUE:: ''", "Values: 300 USD"])(
    "accepts %s, which ledger does not value by",
    async (tag) => {
      expect(await valuationTagMessages(transactionWith(tag))).toEqual([]);
    },
  );
});

describe("undeclared-tag rule", () => {
  const strict = { "tags/undeclared-tag": "error" } as const;

  async function undeclared(source: string): Promise<readonly string[]> {
    const result = await withTags(source, strict);
    return result.diagnostics
      .filter((found) => found.code === "tags/undeclared-tag")
      .map((found) => found.message);
  }

  it("is off by default", async () => {
    expect((await withTags(transactionWith("Trip: market"))).diagnostics).toEqual([]);
  });

  it("reports at the configured severity, pointing at the first use", async () => {
    const source = transactionWith("Trip: market");
    const parsed = parse(source);
    const { tables } = parsed;
    const result = await createHost({
      plugins: [tagsPlugin],
      rules: { "tags/undeclared-tag": "warning" },
    }).run(journalSetOf(parsed));
    const entry = tables.entries[0];
    const comment = entry?.kind === "transaction" ? entry.comments[0] : undefined;
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "tags/undeclared-tag",
        message: neverDeclared("Trip"),
        span: comment?.metadata?.span,
        journal: "main",
      },
    ]);
  });

  it("accepts a tag declared before its use", async () => {
    expect(await undeclared("tag Trip\n\n" + transactionWith("Trip: market"))).toEqual([]);
  });

  it("reads every tag form on a transaction", async () => {
    expect(
      await undeclared(transactionWith("Trip: market", ":Food:Fuel:", "Receipt::  42", "Paid:")),
    ).toEqual([
      neverDeclared("Trip"),
      neverDeclared("Food"),
      neverDeclared("Fuel"),
      neverDeclared("Receipt"),
      neverDeclared("Paid"),
    ]);
  });

  it.each([":Trip:", 'Trip:: "market"', "Trip:: 42", "Trip:"])(
    "checks owners whose only comment is %s",
    async (tag) => {
      const source = [
        "2024-01-01 Example Grocer",
        `    ; ${tag}`,
        `    Expenses:Food  10 USD  ; ${tag.replace("Trip", "Receipt")}`,
        "    Assets:Bank:Checking",
        "",
      ].join("\n");
      expect(await undeclared(source)).toEqual([neverDeclared("Trip"), neverDeclared("Receipt")]);
    },
  );

  it("reads the tags of a posting", async () => {
    const source =
      "2024-01-01 Example Grocer\n    Expenses:Food  10 USD  ; Trip: market\n    Assets:Bank:Checking\n";
    expect(await undeclared(source)).toEqual([neverDeclared("Trip")]);
  });

  it("reports each key once, at its first use", async () => {
    const source =
      transactionWith("Trip: market", "Trip: beach") + "\n" + transactionWith("Trip: market");
    expect(await undeclared(source)).toEqual([neverDeclared("Trip")]);
  });

  it("reports a key once in each journal of a set", async () => {
    const main = parse(transactionWith("Trip: market", "Trip: market again"));
    const other = parse(transactionWith("Trip: beach", "Trip: beach again"));
    const result = await createHost({ plugins: [tagsPlugin], rules: strict }).run(
      journalSetOf(
        new Map([
          ["main", main],
          ["other", other],
        ]),
      ),
    );
    expect(result.diagnostics.map(({ journal, message }) => [journal, message])).toEqual([
      ["main", neverDeclared("Trip")],
      ["other", neverDeclared("Trip")],
    ]);
  });

  it("matches a declaration by exact case", async () => {
    expect(await undeclared("tag trip\n\n" + transactionWith("Trip: market"))).toEqual([
      'The tag "Trip" is declared only as "trip", and ledger matches tag declarations by exact case. Add "tag Trip", or write the tag as "trip".',
    ]);
  });

  it.each([
    ["a second line", ["Trip: market", "trip: beach"]],
    ["one colon group", [":Trip:trip:"]],
    ["a flag after a value", ["Trip: market", ":trip:"]],
  ])(
    "checks only the first spelling of a name repeated in another case on %s",
    async (_case, comments) => {
      expect(await undeclared("tag Trip\n\n" + transactionWith(...comments))).toEqual([]);
    },
  );

  // ledger folds only ASCII letters: Ä and ä, or the Kelvin sign and K, are two names to it.
  it.each([
    ["\u00c4", ["\u00c4: market", "\u00e4: beach"], "\u00e4"],
    ["\u00c4", [":\u00c4:\u00e4:"], "\u00e4"],
    ["Kelvin", ["Kelvin: market", "\u212aelvin: beach"], "\u212aelvin"],
  ])(
    "keeps names that differ beyond ASCII casing apart under tag %s",
    async (declared, comments, reported) => {
      expect(await undeclared(`tag ${declared}\n\n` + transactionWith(...comments))).toEqual([
        neverDeclared(reported),
      ]);
    },
  );

  it("checks the first spelling when it is the undeclared one", async () => {
    expect(
      await undeclared("tag Trip\n\n" + transactionWith("trip: beach", "Trip: market")),
    ).toEqual([
      'The tag "trip" is declared only as "Trip", and ledger matches tag declarations by exact case. Add "tag trip", or write the tag as "Trip".',
    ]);
  });

  it("keeps the transaction and each posting apart when collapsing spellings", async () => {
    const source =
      "tag Trip\n\n2024-01-01 Example Grocer\n    ; Trip: market\n    Expenses:Food  10 USD  ; trip: beach\n    Assets:Bank:Checking\n";
    expect(await undeclared(source)).toHaveLength(1);
  });

  it("checks transaction tags before each posting and keeps each owner's first spelling", async () => {
    const source = [
      "2024-01-01 Example Grocer",
      "    ; trip: transaction first",
      "    ; Trip: transaction duplicate",
      "    Expenses:Food  10 USD",
      "    ; Trip: first posting tag",
      "    ; trip: posting duplicate",
      "    Assets:Bank:Checking",
      "    ; Fuel: second posting tag",
      "    ; fuel: second posting duplicate",
      "",
    ].join("\n");
    const parsed = parse(source);
    const result = await createHost({
      plugins: [tagsPlugin],
      rules: strict,
    }).run(journalSetOf(parsed));

    expect(result.diagnostics.map(({ span }) => source.slice(span.start, span.end))).toEqual([
      "trip: transaction first",
      "Trip: first posting tag",
      "Fuel: second posting tag",
    ]);
    expect(result.diagnostics.map(({ message }) => message)).toEqual([
      neverDeclared("trip"),
      neverDeclared("Trip"),
      neverDeclared("Fuel"),
    ]);
  });

  it("keeps diagnostics in order across owners with and without comments", async () => {
    const source = [
      "2024-01-01 Example Grocer",
      "    Expenses:Food  10 USD  ; Trip: posting first",
      "    Assets:Bank:Checking",
      "",
      "2024-01-02 Example Market",
      "    ; Fuel: transaction second",
      "    Expenses:Food  5 USD",
      "    ; Receipt: posting third",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const result = await withTags(source, strict);

    expect(result.diagnostics.map(({ span }) => source.slice(span.start, span.end))).toEqual([
      "Trip: posting first",
      "Fuel: transaction second",
      "Receipt: posting third",
    ]);
    expect(result.diagnostics.map(({ message }) => message)).toEqual([
      neverDeclared("Trip"),
      neverDeclared("Fuel"),
      neverDeclared("Receipt"),
    ]);
  });

  it("reports a use above the declaration", async () => {
    expect(await undeclared(transactionWith("Trip: market") + "\ntag Trip\n")).toEqual([
      'The tag "Trip" is used before its declaration. Move "tag Trip" above its first use: ledger reads a declaration only for what follows it.',
    ]);
  });

  it("accepts the uses after a declaration that sits between them", async () => {
    const source =
      transactionWith("Trip: market") + "\ntag Trip\n\n" + transactionWith("Trip: beach");
    expect(await undeclared(source)).toHaveLength(1);
  });

  it("ignores the metadata of an account directive", async () => {
    expect(await undeclared("account Assets:Bank:Savings\n    ; Trip: market\n")).toEqual([]);
  });
});

describe("tags service", () => {
  const source = [
    "2024-01-01 Example Grocer",
    "    ; trip: market",
    "    ; :food:",
    "    Expenses:Food  10",
    "    ; receipt:: 42",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("gives the tags of every comment of a transaction, in order", async () => {
    const { tables } = parse(source);
    const { tagsOf } = (await run(source, [tagsPlugin])).use(tagsKey);
    const [transaction] = tables.transactions;
    expect(
      transaction && tagsOf(transaction).map(({ key, form, value }) => ({ key, form, value })),
    ).toEqual([
      { key: "trip", form: "value", value: "market" },
      { key: "food", form: "flag", value: "" },
    ]);
  });

  it("gives the tags of a posting", async () => {
    const { tables } = parse(source);
    const { tagsOf } = (await run(source, [tagsPlugin])).use(tagsKey);
    const [transaction] = tables.transactions;
    const posting = transaction?.postings[0];
    expect(
      posting && tagsOf(posting).map(({ key, form, value }) => ({ key, form, value })),
    ).toEqual([{ key: "receipt", form: "expression", value: "42" }]);
  });

  it("gives no tags to an owner without comments", async () => {
    const plain = "2024-01-01 Example Grocer\n    Expenses:Food  10\n    Assets:Bank:Checking\n";
    const { tables } = parse(plain);
    const { tagsOf } = (await run(plain, [tagsPlugin])).use(tagsKey);
    const [transaction] = tables.transactions;
    expect(transaction && tagsOf(transaction)).toEqual([]);
  });
});

import { createHost, parse } from "@ledgerlib/core";
import type { Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { formatPlugin } from "../format/format.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { printPlugin } from "./print.js";

const everyPlugin: readonly Plugin[] = [
  accountsPlugin,
  formatPlugin,
  tagsPlugin,
  uuidPlugin,
  printPlugin,
];

const journal = [
  "; Example household journal",
  "account Assets:Bank:Checking",
  "",
  "2024-01-05 * (101) Example Grocer   ; weekly shop",
  "    ; UUID: 11111111-1111-4111-8111-111111111111",
  "    Expenses:Food        USD 20.00",
  "    Assets:Bank:Checking",
  "",
  "P 2024-01-06 ACME USD 10.00",
  "",
  "",
  "2024-01-20 Example Rail",
  "    Expenses:Transport    USD 5.00",
  "    Assets:Bank:Checking  USD -5.00",
  "",
  "2023-12-31 Example Shop",
  "    Expenses:Food    USD 1.00",
  "    Expenses:Transport    USD 2.00",
  "    Assets:Bank:Checking",
  "",
  "2024-02-01 Example Rail",
  "    Expenses:Transport    USD 7.00",
  "    Assets:Bank:Savings",
].join("\n");

const grocer = [
  "2024-01-05 * (101) Example Grocer   ; weekly shop",
  "    ; UUID: 11111111-1111-4111-8111-111111111111",
  "    Expenses:Food        USD 20.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");
const rail =
  "2024-01-20 Example Rail\n    Expenses:Transport    USD 5.00\n    Assets:Bank:Checking  USD -5.00\n";
const shop =
  "2023-12-31 Example Shop\n    Expenses:Food    USD 1.00\n    Expenses:Transport    USD 2.00\n    Assets:Bank:Checking\n";
const laterRail =
  "2024-02-01 Example Rail\n    Expenses:Transport    USD 7.00\n    Assets:Bank:Savings\n";

async function print(
  source: string,
  args: readonly string[] = [],
  plugins: readonly Plugin[] = everyPlugin,
) {
  const host = createHost({ plugins });
  return (await host.run(journalSetOf(parse(source)))).report("print", args);
}

const payees = (rows: readonly unknown[]) =>
  rows.map((row) => (row as { readonly payee: string }).payee);

// Expected selections are ledger 3.4.1's `print --raw` with the same words on the same journal.
describe("print", () => {
  it("prints every transaction as written in file order, one blank line apart, and nothing else", async () => {
    const { text } = await print(journal);
    expect(text).toBe([grocer, rail, shop, laterRail].join("\n"));
  });

  it("ends the last transaction's line when the journal does not", async () => {
    expect((await print("2024-01-05 Example Shop\n    A  1 X\n    B")).text).toBe(
      "2024-01-05 Example Shop\n    A  1 X\n    B\n",
    );
  });

  it("ends the last transaction's line with the journal's own line ending", async () => {
    const source = "2024-01-05 A\r\n    X  1 U\r\n    Y";
    expect((await print(source)).text).toBe(`${source}\r\n`);
  });

  it("drops a line of only blanks after a transaction, which ledger keeps in its text", async () => {
    const source = [
      "2024-01-01 A\n    Assets:Bank  100 USD\n    Equity:Opening\n  \n",
      "2024-01-02 B\n    Expenses:Food  5 USD\n    Assets:Bank\n\t\n",
    ].join("");
    expect((await print(source)).text).toBe(
      "2024-01-01 A\n    Assets:Bank  100 USD\n    Equity:Opening\n\n2024-01-02 B\n    Expenses:Food  5 USD\n    Assets:Bank\n",
    );
  });

  it("separates transactions with the journal's own line ending", async () => {
    const source =
      "2024-01-05 A\r\n    X  1 U\r\n    Y\r\n\r\n2024-01-06 B\r\n    X  1 U\r\n    Y\r\n";
    expect((await print(source)).text).toBe(source);
  });

  it("prints nothing for a journal with no transactions", async () => {
    const report = await print("account Assets:Cash\n");
    expect(report.text).toBe("");
    expect(report.rows).toEqual([]);
  });

  it("selects whole transactions by account pattern, printing every posting", async () => {
    expect((await print(journal, ["--", "Savings"])).text).toBe(laterRail);
    expect((await print(journal, ["--", "Transport"])).text).toBe(
      [rail, shop, laterRail].join("\n"),
    );
  });

  it("selects whole transactions by payee pattern", async () => {
    expect((await print(journal, ["--", "@Rail"])).text).toBe([rail, laterRail].join("\n"));
  });

  it("selects by an account pattern and a payee pattern joined by and", async () => {
    expect((await print(journal, ["--", "@Rail", "and", "Checking"])).text).toBe(rail);
    expect((await print(journal, ["--", "Transport", "and", "@Shop"])).text).toBe(shop);
    expect((await print(journal, ["--", "Food", "and", "@Rail"])).text).toBe("");
  });

  it("selects by a pattern group in brackets", async () => {
    expect((await print(journal, ["--", "(", "Food", "Savings", ")", "and", "@Rail"])).text).toBe(
      laterRail,
    );
  });

  it("matches an account by the name ledger reports, without empty segments", async () => {
    const source = "2024-01-05 Example Shop\n    Expenses::Food  USD 1.00\n    Assets:Cash\n";
    expect((await print(source, ["--", "Expenses:Food"])).text).toBe(source);
  });

  it("reads -b and -e as transaction dates, the end excluded", async () => {
    expect((await print(journal, ["-b", "2024-01-20", "-e", "2024-02-01"])).text).toBe(rail);
    expect((await print(journal, ["-e", "2024-01-05"])).text).toBe(shop);
  });

  it("reads -p as a span of dates", async () => {
    expect((await print(journal, ["-p", "2024-01"])).text).toBe([grocer, rail].join("\n"));
  });

  it("joins a date span and patterns", async () => {
    expect((await print(journal, ["-b", "2024-01-06", "--", "@Rail"])).text).toBe(
      [rail, laterRail].join("\n"),
    );
  });

  it.each([[["-M"]], [["-p", "monthly in 2024"]], [["--quarterly"]]])(
    "refuses an interval, %j",
    async (args) => {
      await expect(print(journal, args)).rejects.toThrow(
        new ReportArgsError(
          "The print report has no intervals: ledger then prints one summary transaction per period instead of the transactions as written. Use the register with the interval to see totals by period.",
        ),
      );
    },
  );

  it("refuses --depth", async () => {
    await expect(print(journal, ["--depth", "2"])).rejects.toThrow(
      new ReportArgsError(
        "The print report prints whole transactions, so it does not take --depth. Remove it.",
      ),
    );
  });

  it("refuses sorting", async () => {
    await expect(print(journal, ["-S", "date"])).rejects.toThrow(
      new ReportArgsError(
        "The print report prints transactions in journal order and does not sort them, so it does not take -S or --sort. Remove it.",
      ),
    );
  });

  it.each([
    [["-V", "--now", "2024-01-01"]],
    [["-X", "USD", "--now", "2024-01-01"]],
    [["-B"]],
    [["--now", "2024-01-01"]],
  ])("refuses valuation, %j", async (args) => {
    await expect(print(journal, args)).rejects.toThrow(
      new ReportArgsError(
        "The print report prints amounts as written, so it does not take -V, -X, -B or --now. Remove them.",
      ),
    );
  });

  it.each([["--flat"], ["--head"], ["--cleared"]])("refuses %s", async (flag) => {
    await expect(print(journal, [flag])).rejects.toThrow(
      new ReportArgsError(
        `The print report does not take "${flag}". It takes account patterns, payee patterns written @PATTERN, -b, -e, -p and --raw.`,
      ),
    );
  });

  it("leaves out a transaction with no amount other than zero, whatever the pattern, as ledger does", async () => {
    const zeroMatch =
      "2024-05-01 Example Zero\n    Assets:A    0 EUR\n    Assets:B    1 EUR\n    Assets:C   -1 EUR\n";
    const source = [
      zeroMatch,
      "2024-05-02 Example Zeros\n    Assets:A    0 EUR\n    Assets:B    0 USD\n",
      "2024-05-03 Example Elided\n    Assets:A    0.00 EUR\n    Assets:B\n",
      "2024-05-04 Example Empty\n",
      "2024-05-05 Example Cost\n    Assets:A    0 ACME @ 2 EUR\n    Assets:B\n",
    ].join("\n");
    expect((await print(source)).text).toBe(zeroMatch);
    expect((await print(source, ["--", "Assets:A"])).text).toBe(zeroMatch);
    expect((await print(source, ["--", "@Zeros"])).rows).toEqual([]);
  });

  it("reads a word after -- as a pattern, not an option", async () => {
    const source = "2024-01-05 Example Shop\n    -Odd  USD 1.00\n    Assets:Cash\n";
    expect((await print(source, ["--", "-Odd"])).text).toBe(source);
  });

  it("selects by the transaction's date and payee, not a posting's own date or payee, where ledger reads either", async () => {
    const dated = "2024-01-15 A\n    Expenses:Food  5 USD ; [2024-02-01]\n    Assets:Bank\n";
    expect((await print(dated, ["-b", "2024-02-01"])).text).toBe("");
    expect((await print(dated, ["-p", "2024-02"])).text).toBe("");
    expect((await print(dated, ["-p", "2024-01"])).text).toBe(dated);
    const tagged = "2024-01-15 A\n    Expenses:Food  5 USD\n    ; Payee: Market\n    Assets:Bank\n";
    expect((await print(tagged, ["@Market"])).text).toBe("");
    expect((await print(tagged, ["@A"])).text).toBe(tagged);
  });

  it("leaves out periodic transactions, whatever the pattern, as ledger does", async () => {
    const grocerEntry =
      "2024-01-05 Example Grocer\n    Expenses:Food    USD 20.00\n    Assets:Bank:Checking\n";
    const railEntry =
      "2024-01-20 Example Rail\n    Expenses:Transport    USD 5.00\n    Assets:Bank:Checking\n";
    const source = [
      "~ monthly\n    Expenses:Rent    USD 100.00\n    Assets:Bank:Checking\n",
      grocerEntry,
      "~ yearly\n    Expenses:Food    USD 50.00\n    Assets:Bank:Checking\n",
      railEntry,
    ].join("\n");
    const all = await print(source);
    expect(all.text).toBe([grocerEntry, railEntry].join("\n"));
    expect(payees(all.rows)).toEqual(["Example Grocer", "Example Rail"]);
    expect((await print(source, ["--", "Food"])).text).toBe(grocerEntry);
    expect((await print(source, ["--", "@Grocer"])).text).toBe(grocerEntry);
    const rent = await print(source, ["--", "Rent"]);
    expect(rent.text).toBe("");
    expect(rent.rows).toEqual([]);
    const styled = `#ledgerlib option format indent 2\n\n${source}`;
    expect((await print(styled, ["--", "Food"])).text).toBe(
      "2024-01-05 Example Grocer\n  Expenses:Food  USD 20.00\n  Assets:Bank:Checking\n",
    );
  });

  it("does not need the uuid or format plugins", async () => {
    const report = await print(journal, ["--", "Savings"], [accountsPlugin, printPlugin]);
    expect(report.text).toBe(laterRail);
    expect(report.rows).toMatchObject([
      { kind: "printed-transaction", uuid: null, payee: "Example Rail" },
    ]);
  });
});

describe("print with a formatter style", () => {
  const styled = [
    "#ledgerlib option format indent 2",
    "#ledgerlib option format amount-column 30",
    "",
    "2024-01-05   Example Grocer",
    "    Expenses:Food        USD 20.00   ",
    "      ; a note",
    "    Assets:Bank:Checking",
    "",
    "",
    "",
    "2024-01-06 Example Rail",
    "    Expenses:Transport  USD 5.00",
    "    Assets:Bank:Checking",
  ].join("\n");

  it("lays out each transaction in the journal's style", async () => {
    expect((await print(styled)).text).toBe(
      [
        "2024-01-05 Example Grocer",
        "  Expenses:Food      USD 20.00",
        "  ; a note",
        "  Assets:Bank:Checking",
        "",
        "2024-01-06 Example Rail",
        "  Expenses:Transport  USD 5.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
  });

  it("prints each transaction as written with --raw", async () => {
    expect((await print(styled, ["--raw"])).text).toBe(
      [
        "2024-01-05   Example Grocer",
        "    Expenses:Food        USD 20.00   ",
        "      ; a note",
        "    Assets:Bank:Checking",
        "",
        "2024-01-06 Example Rail",
        "    Expenses:Transport  USD 5.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
  });

  it("reads --raw after -- as an account pattern, keeping the style", async () => {
    const source = [
      "#ledgerlib option format indent 2",
      "",
      "2024-01-05 Example Odd",
      "    Expenses:Odd--raw  USD 1.00",
      "    Assets:Cash",
      "",
      "2024-01-06 Example Rail",
      "    Expenses:Transport  USD 5.00",
      "    Assets:Cash",
    ].join("\n");
    expect((await print(source, ["--", "--raw"])).text).toBe(
      "2024-01-05 Example Odd\n  Expenses:Odd--raw  USD 1.00\n  Assets:Cash\n",
    );
  });

  it("prints as written when the format plugin is not loaded", async () => {
    const host = createHost({ plugins: [accountsPlugin, printPlugin] });
    // A journal that names a plugin the config does not load is refused, so this one names none.
    const source =
      "2024-01-06 Example Rail\n    Expenses:Transport  USD 5.00\n    Assets:Bank:Checking\n";
    const report = (await host.run(journalSetOf(parse(source)))).report("print", []);
    expect(report.text).toBe(source);
  });
});

/** A transactions listing row without its place, as the print report gives it. */
function printedOf(row: unknown) {
  const {
    kind: _kind,
    address: _address,
    line: _line,
    includedFrom: _includedFrom,
    ...fields
  } = row as Readonly<Record<string, unknown>>;
  return { kind: "printed-transaction", ...fields };
}

describe("print rows", () => {
  it("gives the fields of each printed transaction's row in the transactions listing, without its place", async () => {
    const host = createHost({ plugins: everyPlugin });
    const run = await host.run(journalSetOf(parse(journal)));
    const listed = run.report("transactions", []).rows;
    const printed = run.report("print", ["--", "@Rail"]).rows;
    expect(payees(printed)).toEqual(["Example Rail", "Example Rail"]);
    expect(printed).toEqual([printedOf(listed[1]), printedOf(listed[3])]);
    // The grocer's uuid line is its identity, so its row lists no tag beyond its fields, as the listing's does.
    expect(run.report("print", []).rows).toEqual(listed.map(printedOf));
    expect(listed[0]).toMatchObject({ beyondFields: [] });
  });

  it("gives every printed transaction row, in file order, with no selection, naming each by uuid alone", async () => {
    const { rows } = await print(journal);
    expect(payees(rows)).toEqual([
      "Example Grocer",
      "Example Rail",
      "Example Shop",
      "Example Rail",
    ]);
    expect(rows[0]).toMatchObject({
      kind: "printed-transaction",
      uuid: "11111111-1111-4111-8111-111111111111",
    });
    for (const row of rows) {
      expect(row).not.toHaveProperty("address");
      expect(row).not.toHaveProperty("line");
      expect(row).not.toHaveProperty("includedFrom");
    }
  });
});

async function paged(
  source: string,
  args: readonly string[],
  page: { readonly offset?: number; readonly limit?: number },
) {
  const host = createHost({ plugins: everyPlugin });
  return (await host.run(journalSetOf(parse(source)))).report("print", args, page);
}

describe("print, a page at a time", () => {
  it("gives no row count without a page, as before", async () => {
    expect(await print(journal)).not.toHaveProperty("rowCount");
  });

  it("counts the rows the patterns select, not every transaction", async () => {
    const page = await paged(journal, ["--", "Transport"], { limit: 1 });
    expect(page.rowCount).toBe(3);
    expect(page.text).toBe(rail);
  });

  it("opens a page after the first with the blank line that parts it from the row before", async () => {
    const page = await paged(journal, [], { offset: 1, limit: 2 });
    expect(page.text).toBe(`\n${rail}\n${shop}`);
  });

  for (const [name, source] of [
    ["LF", journal],
    ["CRLF", journal.replaceAll("\n", "\r\n")],
  ] as const) {
    it.each([1, 2, 3, 4, 9])(
      `gives the whole report back, ${name} line endings, when its pages of %i are joined in order`,
      async (limit) => {
        const whole = await print(source);
        const rows: unknown[] = [];
        let text = "";
        for (let offset = 0; offset < whole.rows.length; offset += limit) {
          const page = await paged(source, [], { offset, limit });
          rows.push(...page.rows);
          text += page.text;
        }
        expect(rows).toEqual(whole.rows);
        expect(text).toBe(whole.text);
      },
    );
  }

  it("gives the last transactions for a negative offset, and an empty page past the end", async () => {
    const whole = await print(journal);
    expect((await paged(journal, [], { offset: -1 })).rows).toEqual(whole.rows.slice(3));
    expect(await paged(journal, [], { offset: 9 })).toEqual({
      text: "",
      rows: [],
      rowCount: 4,
    });
  });
});

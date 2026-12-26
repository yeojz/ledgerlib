import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { balancePlugin } from "./balance.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

type Case = {
  readonly name: string;
  readonly journal: readonly string[];
  readonly expected: readonly string[];
};

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

async function balanceOf(journal: readonly string[]): Promise<string> {
  const source = journal.map((line) => `${line}\n`).join("");
  return (await host.run(journalSetOf(parse(source)))).report("balance", []).text;
}

const asText = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

// Each expected output is the byte-for-byte output of `ledger bal` 3.4.1 on the same journal.
const cases: readonly Case[] = [
  {
    name: "prints amounts without a commodity exactly, without trailing zeros or group marks",
    journal: [
      "2024-03-01 Corner shop",
      "  Expenses:Food  12",
      "  Expenses:Drinks  3.5",
      "  Assets:Cash",
      "",
      "2024-03-02 Market",
      "  Expenses:Food  1,000.50",
      "  Assets:Cash",
    ],
    expected: [
      "               -1016  Assets:Cash",
      "                1016  Expenses",
      "                 3.5    Drinks",
      "              1012.5    Food",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "sums nested accounts under a parent with two children",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank:Checking  1000.00 USD",
      "  Assets:Cash  50.00 USD",
      "  Equity:Opening",
    ],
    expected: [
      "         1050.00 USD  Assets",
      "         1000.00 USD    Bank:Checking",
      "           50.00 USD    Cash",
      "        -1050.00 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "merges a parent without postings into its single child",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank:Checking  1000.00 USD",
      "  Equity:Opening",
      "",
      "2024-01-02 Lunch",
      "  Expenses:Food  20.00 USD",
      "  Assets:Bank:Checking",
    ],
    expected: [
      "          980.00 USD  Assets:Bank:Checking",
      "        -1000.00 USD  Equity:Opening",
      "           20.00 USD  Expenses:Food",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "keeps a parent with postings of its own as a separate line",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  100 USD",
      "  Assets:Bank:Checking  50 USD",
      "  Equity:Opening",
    ],
    expected: [
      "             150 USD  Assets:Bank",
      "              50 USD    Checking",
      "            -150 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "collapses the chain above a parent with postings of its own",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank:Checking  1 USD",
      "  Assets:Bank:Checking:Sub  2 USD",
      "  Equity:Opening  -3 USD",
    ],
    expected: [
      "               3 USD  Assets:Bank:Checking",
      "               2 USD    Sub",
      "              -3 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "collapses only the unbranched levels of a deep chain",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank:Checking  10 USD",
      "  Assets:Cash  5 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              15 USD  Assets",
      "              10 USD    Bank:Checking",
      "               5 USD    Cash",
      "             -15 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "prints a shown parent whose children cancel as zero",
    journal: [
      "2024-01-01 Transfer",
      "  Assets:Bank:Checking  100 USD",
      "  Assets:Bank:Savings  -100 USD",
    ],
    expected: [
      "                   0  Assets:Bank",
      "             100 USD    Checking",
      "            -100 USD    Savings",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "prints a zero parent with postings of its own over cancelling children",
    journal: [
      "2024-01-01 Transfer",
      "  Assets:Bank  5 USD",
      "  Assets:Bank  -5 USD",
      "  Assets:Bank:Checking  10 USD",
      "  Assets:Bank:Savings  -10 USD",
    ],
    expected: [
      "                   0  Assets:Bank",
      "              10 USD    Checking",
      "             -10 USD    Savings",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "keeps a parent whose own postings net to zero apart from its child",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  5 USD",
      "  Assets:Bank  -5 USD",
      "  Assets:Bank:Checking  10 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              10 USD  Assets:Bank",
      "              10 USD    Checking",
      "             -10 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "keeps a parent with a zero amount posting apart from its child",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  0 USD",
      "  Assets:Bank:Checking  10 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              10 USD  Assets:Bank",
      "              10 USD    Checking",
      "             -10 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "hides accounts whose postings sum to zero",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  1 USD",
      "  Equity:Opening",
      "2024-01-02 Reversal",
      "  Assets:Bank  -1 USD",
      "  Equity:Opening",
    ],
    expected: [],
  },
  {
    name: "hides a zero child and collapses the parent into its other child",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank:Checking  10 USD",
      "  Assets:Bank:Savings  5 USD",
      "  Assets:Bank:Savings  -5 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              10 USD  Assets:Bank:Checking",
      "             -10 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "prints nothing when every account is zero",
    journal: [
      "2024-01-01 Nothing",
      "  Assets:Bank  1 USD",
      "  Assets:Bank  -1 USD",
      "  Assets:Bank:Checking  0 USD",
    ],
    expected: [],
  },
  {
    name: "prints one line per commodity with the label on the last, in alphabetical order",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  100 USD",
      "  Equity:Opening  -100 USD",
      "2024-01-02 Exchange",
      "  Assets:Bank  50 EUR",
      "  Assets:Cash  20 SGD",
      "  Equity:Opening",
    ],
    expected: [
      "              50 EUR",
      "              20 SGD",
      "             100 USD  Assets",
      "              50 EUR",
      "             100 USD    Bank",
      "              20 SGD    Cash",
      "             -50 EUR",
      "             -20 SGD",
      "            -100 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "orders commodities by code unit, so uppercase precedes lowercase",
    journal: [
      "2024-01-01 Mixed",
      "  Assets:Bank  1 usd",
      "  Assets:Bank  1 Usd",
      "  Assets:Bank  1 ACME",
      "  Assets:Bank  1 EUR",
      "  Equity:Opening",
    ],
    expected: [
      "              1 ACME",
      "               1 EUR",
      "               1 Usd",
      "               1 usd  Assets:Bank",
      "             -1 ACME",
      "              -1 EUR",
      "              -1 Usd",
      "              -1 usd  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "fills an elided posting with several commodities",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  100 USD",
      "  Equity:Opening  -100 USD",
      "2024-01-02 Mixed",
      "  Assets:Bank  50 AAA",
      "  Equity:Opening  -50 AAA",
      "2024-01-03 Elided",
      "  Assets:Bank  7 ZZZ",
      "  Assets:Bank  8 BBB",
      "  Equity:Opening",
    ],
    expected: [
      "              50 AAA",
      "               8 BBB",
      "             100 USD",
      "               7 ZZZ  Assets:Bank",
      "             -50 AAA",
      "              -8 BBB",
      "            -100 USD",
      "              -7 ZZZ  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "mixes prefix and suffix commodities and negative amounts",
    journal: [
      "2024-01-01 Mixed",
      "  Assets:Bank  $100.00",
      "  Assets:Cash  5.50 EUR",
      "  Expenses:Food  -3 SGD",
      "  Equity:Opening",
    ],
    expected: [
      "             $100.00",
      "            5.50 EUR  Assets",
      "             $100.00    Bank",
      "            5.50 EUR    Cash",
      "            $-100.00",
      "           -5.50 EUR",
      "               3 SGD  Equity:Opening",
      "              -3 SGD  Expenses:Food",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "uses the widest precision written for a commodity",
    journal: [
      "2024-01-01 Opening",
      "  Assets:Bank  1.5 USD",
      "  Assets:Cash  1.25 USD",
      "  Equity:Opening  -2.75 USD",
      "2024-01-02 Exchange",
      "  Assets:Bank  1 EUR",
      "  Equity:Opening",
    ],
    expected: [
      "               1 EUR",
      "            2.75 USD  Assets",
      "               1 EUR",
      "            1.50 USD    Bank",
      "            1.25 USD    Cash",
      "              -1 EUR",
      "           -2.75 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "does not narrow the amount column for long amounts",
    journal: ["2024-01-01 Opening", "  Assets:Bank  1000000000000.00 USD", "  Equity:Opening"],
    expected: [
      "1000000000000.00 USD  Assets:Bank",
      "-1000000000000.00 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "hides accounts that are only declared",
    journal: [
      "account Assets:Zed",
      "account Foo:Bar",
      "",
      "2024-01-01 Opening",
      "  Assets:Bank  1 USD",
      "  Equity:Opening",
    ],
    expected: [
      "               1 USD  Assets:Bank",
      "              -1 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  { name: "prints nothing for a journal without transactions", journal: [], expected: [] },
  {
    name: "keeps nested shown parents apart where their children cancel",
    journal: [
      "2024-01-01 Nested",
      "  Assets:Bank  10 USD",
      "  Assets:Bank:Checking:Sub  5 USD",
      "  Assets:Bank:Checking:Other  -5 USD",
      "  Assets:Cash  3 USD",
      "  Assets:Cash:Wallet:Left  2 USD",
      "  Assets:Cash:Wallet:Right  -2 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              13 USD  Assets",
      "              10 USD    Bank",
      "                   0      Checking",
      "              -5 USD        Other",
      "               5 USD        Sub",
      "               3 USD    Cash",
      "                   0      Wallet",
      "               2 USD        Left",
      "              -2 USD        Right",
      "             -13 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "keeps a parent with postings of its own over a collapsed deep child",
    journal: [
      "2024-01-01 Deep",
      "  Assets  1 USD",
      "  Assets:Bank:Checking:Deep  10 USD",
      "  Equity:Opening",
    ],
    expected: [
      "              11 USD  Assets",
      "              10 USD    Bank:Checking:Deep",
      "             -11 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "writes the group mark in prefix amounts",
    journal: [
      "2024-01-01 Large",
      "  Assets:Bank  $1,234,567.50",
      "  Assets:Cash  $1,000.00",
      "  Equity:Opening",
    ],
    expected: [
      "       $1,235,567.50  Assets",
      "       $1,234,567.50    Bank",
      "           $1,000.00    Cash",
      "      $-1,235,567.50  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
];

// Run through the ledger binary with virtual postings, which ledger accepts without balancing.
const unbalancedCases: readonly Case[] = [
  {
    name: "prints a non-zero total, one line per commodity without a label",
    journal: ["2024-01-01 Unbalanced", "  Assets:Bank  5 USD", "  Assets:Cash  3 EUR"],
    expected: [
      "               3 EUR",
      "               5 USD  Assets",
      "               5 USD    Bank",
      "               3 EUR    Cash",
      "--------------------",
      "               3 EUR",
      "               5 USD",
    ],
  },
  {
    name: "prints no separator or total for a single account line",
    journal: ["2024-01-01 Single", "  Assets:Bank  5 USD"],
    expected: ["               5 USD  Assets:Bank"],
  },
  {
    name: "prints no separator or total for a single account in several commodities",
    journal: ["2024-01-01 Single", "  Assets:Bank  5 USD", "  Assets:Bank  3 EUR"],
    expected: ["               3 EUR", "               5 USD  Assets:Bank"],
  },
  {
    name: "prints the total under a single collapsed account with children",
    journal: [
      "2024-01-01 Unbalanced",
      "  Assets:Bank:Checking  10 USD",
      "  Assets:Bank:Savings  5 USD",
    ],
    expected: [
      "              15 USD  Assets:Bank",
      "              10 USD    Checking",
      "               5 USD    Savings",
      "--------------------",
      "              15 USD",
    ],
  },
  {
    name: "prints the total under a parent with postings of its own and one child",
    journal: ["2024-01-01 Unbalanced", "  Assets:Bank  5 USD", "  Assets:Bank:Checking  3 USD"],
    expected: [
      "               8 USD  Assets:Bank",
      "               3 USD    Checking",
      "--------------------",
      "               8 USD",
    ],
  },
];

describe("balancePlugin identity", () => {
  it("is named balance and requires balancing, accounts, journal-references, prices and commodities", () => {
    expect(balancePlugin.name).toBe("balance");
    expect(balancePlugin.requires).toEqual([
      "balancing",
      "accounts",
      "journal-references",
      "prices",
      "commodities",
    ]);
  });
});

// Ledger pads the amount column by display width and this report by string length, so only the
// leading padding of the lines containing a wide character differs; the rest is compared byte for byte.
const wideCharacterCases: readonly Case[] = [
  {
    name: "orders commodities by code point, not UTF-16 unit",
    journal: [
      "2024-01-01 Letters",
      "  Assets:Bank  5 \ud835\udc00",
      "  Assets:Bank  5 \uff21",
      "  Equity:Opening",
    ],
    expected: [
      "                5 \uff21",
      "                 5 \ud835\udc00  Assets:Bank",
      "               -5 \uff21",
      "                -5 \ud835\udc00  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
  {
    name: "orders accounts by code point, not UTF-16 unit",
    journal: [
      "2024-01-01 Letters",
      "  Assets:\ud835\udc00  1 USD",
      "  Assets:\uff21  2 USD",
      "  Equity:Opening",
    ],
    expected: [
      "               3 USD  Assets",
      "               2 USD    \uff21",
      "               1 USD    \ud835\udc00",
      "              -3 USD  Equity:Opening",
      "--------------------",
      "                   0",
    ],
  },
];

const withoutPadding = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trimStart())
    .join("\n");

describe("balance report", () => {
  it.each(unbalancedCases)("$name", async ({ journal, expected }) => {
    const source = journal.map((line) => `${line}\n`).join("");
    const result = await host.run(journalSetOf(parse(source)));
    expect(result.diagnostics.map((found) => found.code)).toContain("balancing/unbalanced");
    expect(result.report("balance", []).text).toBe(asText(expected));
  });

  it.each(wideCharacterCases)("$name", async ({ journal, expected }) => {
    expect(withoutPadding(await balanceOf(journal))).toBe(withoutPadding(asText(expected)));
  });

  it.each(cases)("$name", async ({ journal, expected }) => {
    expect(await balanceOf(journal)).toBe(asText(expected));
  });

  it("reports an account chain thousands of levels deep without overflowing the stack", async () => {
    const chain = `${"A:".repeat(4999)}B`;
    const journal = ["2024-01-01 Deep", `  ${chain}  1 USD`, "  Equity  -1 USD"];
    expect(await balanceOf(journal)).toBe(
      `${"1 USD".padStart(20)}  ${chain}\n${"-1 USD".padStart(20)}  Equity\n${"-".repeat(20)}\n${"0".padStart(20)}\n`,
    );
  });

  // 150,000 is above the engine's limit on spread arguments, so the size stays; the explicit
  // timeout is because building the report takes seconds and more on a loaded machine.
  it(
    "reports a parent with a very large number of sibling accounts",
    { timeout: 30_000 },
    async () => {
      const siblings = 150_000;
      const postings = Array.from({ length: siblings }, (_, index) => `  Assets:S${index}  1 USD`);
      const report = await balanceOf([
        "2024-01-01 Wide",
        ...postings,
        `  Equity  -${siblings} USD`,
      ]);
      const lines = report.split("\n");
      expect(lines).toHaveLength(siblings + 5);
      expect(lines[0]).toBe(`${"150000 USD".padStart(20)}  Assets`);
      expect(lines.at(-2)).toBe("0".padStart(20));
    },
  );

  it("keeps accounts that differ only by empty segments apart", async () => {
    expect(await balanceOf(["2024-01-01 Empty", "  :A  1 USD", "  Equity  -1 USD"])).toBe(
      asText([
        "               1 USD  :A",
        "              -1 USD  Equity",
        "--------------------",
        "                   0",
      ]),
    );
    expect(
      await balanceOf(["2024-01-01 Empty", "  :A  1 USD", "  A  2 USD", "  Equity  -3 USD"]),
    ).toBe(
      asText([
        "               1 USD  :A",
        "               2 USD  A",
        "              -3 USD  Equity",
        "--------------------",
        "                   0",
      ]),
    );
    expect(
      await balanceOf(["2024-01-01 Empty", "  A::B  1 USD", "  A:B  2 USD", "  Equity  -3 USD"]),
    ).toBe(
      asText([
        "               3 USD  A",
        "               1 USD    :B",
        "               2 USD    B",
        "              -3 USD  Equity",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("ignores directives and comments between transactions", async () => {
    const journal = [
      "; a note",
      "commodity USD",
      "2024-01-01 Opening",
      "  Assets:Bank  1 USD",
      "  Equity:Opening",
    ];
    expect(await balanceOf(journal)).toBe(
      asText([
        "               1 USD  Assets:Bank",
        "              -1 USD  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });
});

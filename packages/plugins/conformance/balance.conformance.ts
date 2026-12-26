import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  accountTreeKey,
  accountsPlugin,
  balancedAmountsKey,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  pricesPlugin,
  summariseBalances,
  balanceQuery,
  tagsPlugin,
} from "../src/index.js";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { ledgerDecimalMarkOf } from "../../core/conformance/ledger-csv.js";
import { compareBalances } from "./compare-balances.js";
import {
  readLedgerBalances,
  readLedgerBalanceText,
  totalOfLedgerBalances,
} from "./ledger-balance.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import { readLedgerValuedBalanceText } from "./ledger-valuation.js";
import {
  knownValuedDifferences,
  ledgerValuationOf,
  ourValuationArgs,
  valuedCasesOf,
} from "./valued-cases.js";
import { loadValuedSet, valuedFixtures } from "./valued-fixtures.js";

const acceptedDirectory = join(import.meta.dirname, "../../core/fixtures/accepted");
// Only the text is compared: ledger's account field collapses empty segments, so the per-account
// comparison would see several accounts under one name.
const emptySegmentsPath = join(import.meta.dirname, "fixtures/empty-account-segments.journal");
const flatAccountsPath = join(import.meta.dirname, "fixtures/flat-accounts.journal");

/**
 * Options and patterns `ledgerlib balance --flat` must print as ledger does on the flat accounts fixture. Sorting by
 * total reads the expenses alone, whose totals are all in one commodity: ledger orders totals in several commodities
 * by its own rule, and sorts by the amounts before valuation.
 * Under `-V` and `-X` the points are worth less than a cent, so their accounts are left out.
 */
const flatCases: readonly {
  readonly options: readonly string[];
  readonly patterns: readonly string[];
}[] = [
  { options: [], patterns: [] },
  { options: ["-S", "total"], patterns: ["Expenses"] },
  { options: ["-S", "-total"], patterns: ["Expenses"] },
  { options: ["-S", "account"], patterns: [] },
  { options: ["-S", "-account"], patterns: [] },
  { options: [], patterns: ["Dining"] },
  { options: [], patterns: ["Bank"] },
  { options: [], patterns: ["@Cafe"] },
  { options: ["-b", "2024-01-04"], patterns: [] },
  { options: ["-e", "2024-01-04"], patterns: [] },
  { options: ["-B"], patterns: [] },
  { options: ["-V", "--now", "2024-02-01"], patterns: [] },
  { options: ["-X", "USD", "--now", "2024-02-01"], patterns: [] },
  { options: ["-V", "--now", "2024-02-01"], patterns: ["Points"] },
  { options: [], patterns: ["Food", "and", "@Cafe"] },
];

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(acceptedDirectory).filter((name) => name.endsWith(".journal"));
const allValuedCases =
  detection.status === "absent" ? [] : valuedCasesOf(runCommand, valuedFixtures);
const valuedCases = allValuedCases.filter((valued) => valued.knownDifference === undefined);
const differingValuedCases = allValuedCases.filter(
  (valued) => valued.knownDifference !== undefined,
);

/**
 * Fixtures whose `ledgerlib bal` text must equal `ledger bal` byte for byte.
 * The semantic comparison covers every fixture; this list opts in to the
 * stricter check.
 */
const byteForByteFixtures: readonly string[] = [
  "01-dates-and-status.journal",
  "02-codes-and-payees.journal",
  "03-transaction-notes.journal",
  "04-posting-notes.journal",
  "05-metadata.journal",
  "06-elided-amounts.journal",
  "07-prefix-symbol-amounts.journal",
  "08-suffix-and-thousands.journal",
  "09-tabs.journal",
  "10-accounts-with-spaces.journal",
  "11-directives.journal",
  "12-comment-lines.journal",
  "13-blank-lines.journal",
  "14-no-final-newline.journal",
  "15-crlf.journal",
  "16-household-mixed.journal",
  "17-prefix-symbol-thousands.journal",
  "18-decimal-places.journal",
  "19-header-metadata.journal",
  "20-empty-payee.journal",
  "21-zero-amounts.journal",
  "22-balance-tree.journal",
  "23-wide-characters.journal",
  "24-bare-amounts.journal",
  "31-price-directives.journal",
  "32-price-directives-crlf.journal",
  "34-lot-annotations-and-costs-tabs.journal",
  "35-lot-annotations-and-costs-crlf.journal",
  "36-weights-at-cost.journal",
  "37-sale-with-basis-and-gain.journal",
  "38-sale-with-elided-gain.journal",
  "39-buy-with-lot-price-and-cost.journal",
  "40-commodity-format.journal",
  "48-decimal-comma-bare-amounts.journal",
];

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

function amount(commodity: string, quantity: bigint, scale = 0) {
  return { commodity, quantity, scale };
}

function ours(name: string) {
  return oursAt(join(acceptedDirectory, name));
}

async function flatTextAt(path: string, options: readonly string[], patterns: readonly string[]) {
  const result = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
  expect(result.diagnostics).toEqual([]);
  return result.report("balance", ["--flat", ...options, "--", ...patterns]).text;
}

async function oursAt(path: string) {
  const parsed = parse(readFileSync(path, "utf8"));
  const { diagnostics } = parsed;
  const result = await host.run(journalSetOf(parsed));
  return {
    diagnostics: [...diagnostics, ...result.diagnostics],
    summary: summariseBalances(
      result.use(journalTablesKey),
      {
        tree: result.use(accountTreeKey),
        balanced: result.use(balancedAmountsKey),
        postings: result.use(journalReferencesKey),
      },
      balanceQuery(),
    ),
    text: result.report("balance", []).text,
  };
}

describe("accepted fixtures", () => {
  it("are found", () => {
    expect(fixtureNames.length).toBeGreaterThan(0);
  });

  it("include every fixture opted in to the byte-for-byte check", () => {
    expect(byteForByteFixtures.filter((name) => !fixtureNames.includes(name))).toEqual([]);
  });
});

describe("compareBalances", () => {
  const checking = { account: "Assets:Checking", amounts: [amount("USD", 100n)] };
  const opening = { account: "Equity:Opening", amounts: [amount("USD", -100n)] };

  it("accepts identical balances", () => {
    expect(compareBalances([checking, opening], [checking, opening])).toEqual([]);
  });

  it("reports an account ledger shows and we do not", () => {
    expect(compareBalances([checking], [checking, opening])).toEqual([
      'missing account "Equity:Opening", ledger shows it',
    ]);
  });

  it("reports an account we show and ledger does not", () => {
    expect(compareBalances([checking, opening], [checking])).toEqual([
      'extra account "Equity:Opening", ledger does not show it',
    ]);
  });

  it("reports accounts in a different order", () => {
    expect(compareBalances([opening, checking], [checking, opening])).toEqual([
      'accounts are in a different order: "Equity:Opening", "Assets:Checking"; ledger "Assets:Checking", "Equity:Opening"',
    ]);
  });

  it("reports an amount that differs", () => {
    const wrong = { account: "Assets:Checking", amounts: [amount("USD", 90n)] };
    expect(compareBalances([wrong], [checking])).toEqual([
      '"Assets:Checking": "USD" amount 90e-0, ledger 100e-0',
    ]);
  });

  it("reports a commodity we are missing", () => {
    const withEuro = {
      account: "Assets:Checking",
      amounts: [amount("USD", 100n), amount("EUR", 5n)],
    };
    expect(compareBalances([checking], [withEuro])).toEqual([
      '"Assets:Checking": no "EUR" amount, ledger 5e-0',
    ]);
  });

  it("reports a commodity ledger does not have", () => {
    const withEuro = {
      account: "Assets:Checking",
      amounts: [amount("USD", 100n), amount("EUR", 5n)],
    };
    expect(compareBalances([withEuro], [checking])).toEqual([
      '"Assets:Checking": extra "EUR" amount 5e-0, ledger has none',
    ]);
  });

  it("ignores the order of commodities", () => {
    const first = {
      account: "Assets:Checking",
      amounts: [amount("EUR", 5n), amount("USD", 100n)],
    };
    const second = {
      account: "Assets:Checking",
      amounts: [amount("USD", 100n), amount("EUR", 5n)],
    };
    expect(compareBalances([first], [second])).toEqual([]);
  });

  it("reports an account listed twice", () => {
    expect(compareBalances([checking, checking, opening], [checking, opening])).toEqual([
      'account "Assets:Checking" is listed more than once',
    ]);
  });

  it("reports a commodity listed twice on one side", () => {
    const twice = {
      account: "Assets:Checking",
      amounts: [amount("USD", 40n), amount("USD", 60n)],
    };
    expect(compareBalances([twice], [checking])).toEqual([
      '"Assets:Checking": we list "USD" more than once',
      '"Assets:Checking": "USD" amount 60e-0, ledger 100e-0',
    ]);
  });

  it("reports a shown parent with no amounts against an amount from ledger", () => {
    const empty = { account: "Assets:Checking", amounts: [] };
    expect(compareBalances([empty], [checking])).toEqual([
      '"Assets:Checking": no "USD" amount, ledger 100e-0',
    ]);
  });

  it("accepts two empty sides", () => {
    expect(compareBalances([], [])).toEqual([]);
  });

  it("reports different values at different scales", () => {
    const cents = { account: "Assets:Checking", amounts: [amount("USD", 10001n, 2)] };
    expect(compareBalances([cents], [checking])).toEqual([
      '"Assets:Checking": "USD" amount 10001e-2, ledger 100e-0',
    ]);
  });

  it("reports a missing account and a differing amount together", () => {
    const wrong = { account: "Assets:Checking", amounts: [amount("USD", 90n)] };
    expect(compareBalances([wrong], [checking, opening])).toEqual([
      'missing account "Equity:Opening", ledger shows it',
      '"Assets:Checking": "USD" amount 90e-0, ledger 100e-0',
    ]);
  });

  it("treats equal values at different scales as equal", () => {
    const scaled = { account: "Assets:Checking", amounts: [amount("USD", 10000n, 2)] };
    expect(compareBalances([scaled], [checking])).toEqual([]);
  });
});

describe.skipIf(detection.status === "absent")("balance report against ledger", () => {
  it.each(fixtureNames)("shows the same balances as ledger for %s", async (name) => {
    const report = await ours(name);
    expect(report.diagnostics).toEqual([]);
    const ourBalances = report.summary.accounts.map((line) => ({
      account: line.account,
      amounts: line.amounts,
    }));
    const path = join(acceptedDirectory, name);
    const ledgerBalances = readLedgerBalances(
      runCommand,
      path,
      ledgerDecimalMarkOf(readFileSync(path, "utf8")),
    );
    expect(compareBalances(ourBalances, ledgerBalances)).toEqual([]);
    // Amounts need not net to zero once a posting has a cost, so the total is ledger's, not zero.
    expect(
      compareBalances(
        [{ account: "Total", amounts: report.summary.total }],
        [{ account: "Total", amounts: totalOfLedgerBalances(ledgerBalances) }],
      ),
    ).toEqual([]);
  });

  it.each(byteForByteFixtures)("prints the same text as ledger for %s", async (name) => {
    expect((await ours(name)).text).toBe(
      readLedgerBalanceText(runCommand, join(acceptedDirectory, name)),
    );
  });

  it.each(byteForByteFixtures)("prints the same flat text as ledger for %s", async (name) => {
    const path = join(acceptedDirectory, name);
    expect(await flatTextAt(path, [], [])).toBe(
      readLedgerBalanceText(runCommand, path, ["--flat"]),
    );
  });

  it.each(flatCases)(
    "prints the same flat text as ledger with $options and $patterns",
    async ({ options, patterns }) => {
      expect(await flatTextAt(flatAccountsPath, options, patterns)).toBe(
        readLedgerBalanceText(runCommand, flatAccountsPath, ["--flat", ...options, ...patterns]),
      );
    },
  );

  it("prints the same flat text as ledger for empty account segments", async () => {
    expect(await flatTextAt(emptySegmentsPath, [], [])).toBe(
      readLedgerBalanceText(runCommand, emptySegmentsPath, ["--flat"]),
    );
  });

  it("prints the same text as ledger for empty account segments", async () => {
    const report = await oursAt(emptySegmentsPath);
    expect(report.diagnostics).toEqual([]);
    expect(report.text).toBe(readLedgerBalanceText(runCommand, emptySegmentsPath));
  });

  it.each(valuedCases)("prints the same valued text as ledger for $title", async (valued) => {
    const { set, parseDiagnostics } = loadValuedSet(valued.fixture);
    const result = await host.run(set);
    expect([...parseDiagnostics, ...result.diagnostics]).toEqual([]);
    expect(result.report("balance", ourValuationArgs(valued)).text).toBe(
      readLedgerValuedBalanceText(runCommand, ledgerValuationOf(valued)),
    );
  });

  it.each(differingValuedCases)(
    "still prints different valued text from ledger for $title, because $knownDifference",
    async (valued) => {
      const { set, parseDiagnostics } = loadValuedSet(valued.fixture);
      const result = await host.run(set);
      expect([...parseDiagnostics, ...result.diagnostics]).toEqual([]);
      expect(result.report("balance", ourValuationArgs(valued)).text).not.toBe(
        readLedgerValuedBalanceText(runCommand, ledgerValuationOf(valued)),
      );
    },
  );

  it.each(knownValuedDifferences)(
    "has a case for the known difference of $fixture $label",
    (known) => {
      expect(
        allValuedCases.filter(
          (valued) =>
            valued.fixture.name === known.fixture && valued.valuation.label === known.label,
        ).length,
      ).toBeGreaterThan(0);
    },
  );
});

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import {
  parseLedgerBalances,
  readLedgerBalances,
  readLedgerBalanceText,
  totalOfLedgerBalances,
} from "./ledger-balance.js";
import { commodityLimit } from "./ledger-commodity-runs.js";
import { sumTotalText } from "./ledger-total-text.js";

const acceptedDirectory = join(import.meta.dirname, "../../core/fixtures/accepted");

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(acceptedDirectory).filter((name) => name.endsWith(".journal"));

warnLedgerAbsent(detection, "balance");

const accountList =
  "Assets\nAssets:Bank:Checking\nAssets:Transfer\nAssets:Transfer:In\nAssets:Transfer:Out\nEquity:Opening\n";

const usdRun = {
  commodity: "USD",
  output:
    '"Assets","USD 985"\n' +
    '"Assets:Bank:Checking","USD 985"\n' +
    '"Assets:Transfer","0"\n' +
    '"Assets:Transfer:In","USD 30"\n' +
    '"Assets:Transfer:Out","USD -30"\n' +
    '"Equity:Opening","USD -1000.50"\n',
};

const eurRun = {
  commodity: "EUR",
  output: '"Assets:Bank:Checking","50.00 EUR"\n"Equity:Opening","-50.00 EUR"\n',
};

describe("parseLedgerBalances", () => {
  it("reads one total per commodity for each listed account", () => {
    const balances = parseLedgerBalances(accountList, [usdRun, eurRun]);
    expect(balances.find((balance) => balance.account === "Equity:Opening")).toEqual({
      account: "Equity:Opening",
      amounts: [
        { commodity: "USD", quantity: -10005n, scale: 1 },
        { commodity: "EUR", quantity: -50n, scale: 0 },
      ],
    });
  });

  it("gives a collapsed parent the total of its only displayed child", () => {
    const balances = parseLedgerBalances(accountList, [usdRun, eurRun]);
    expect(balances.find((balance) => balance.account === "Assets")).toEqual({
      account: "Assets",
      amounts: [
        { commodity: "USD", quantity: 985n, scale: 0 },
        { commodity: "EUR", quantity: 50n, scale: 0 },
      ],
    });
  });

  it("keeps an account whose total is zero with no amounts", () => {
    const balances = parseLedgerBalances(accountList, [usdRun, eurRun]);
    expect(balances.find((balance) => balance.account === "Assets:Transfer")).toEqual({
      account: "Assets:Transfer",
      amounts: [],
    });
  });

  it("lists accounts in the order ledger shows them", () => {
    const balances = parseLedgerBalances(accountList, [usdRun, eurRun]);
    expect(balances.map((balance) => balance.account)).toEqual([
      "Assets",
      "Assets:Bank:Checking",
      "Assets:Transfer",
      "Assets:Transfer:In",
      "Assets:Transfer:Out",
      "Equity:Opening",
    ]);
  });

  it("rejects a row in another commodity than the run asked for", () => {
    expect(() =>
      parseLedgerBalances("Assets\n", [{ commodity: "USD", output: '"Assets","5 EUR"\n' }]),
    ).toThrow('is not in "USD"');
  });

  it("rejects a row with the wrong number of columns", () => {
    expect(() =>
      parseLedgerBalances("Assets\n", [{ commodity: "USD", output: '"Assets","USD","5"\n' }]),
    ).toThrow("expected 2");
  });

  it("rejects a hidden account with several displayed sub-accounts", () => {
    expect(() =>
      parseLedgerBalances("Assets\n", [
        {
          commodity: "USD",
          output: '"Assets:A","USD 1"\n"Assets:B","USD 2"\n',
        },
      ]),
    ).toThrow("several displayed sub-accounts");
  });
});

describe("sumTotalText", () => {
  it("sums one line per lot, whatever the annotation after the amount", () => {
    expect(
      sumTotalText(
        "25 ACME\n10 ACME {=USD 22.00}\n10 ACME {USD 20.00} [2024/01/10] (first lot)",
        "ACME",
      ),
    ).toEqual({ quantity: 45n, scale: 0 });
  });

  it("reads a symbol before the amount, signs and group marks", () => {
    expect(sumTotalText("USD -1,000.50\nUSD 0.25", "USD")).toEqual({
      quantity: -100025n,
      scale: 2,
    });
    expect(sumTotalText("$-5.00", "$")).toEqual({ quantity: -5n, scale: 0 });
  });

  it("reads a total of zero, which prints no commodity", () => {
    expect(sumTotalText("0", "USD")).toEqual({ quantity: 0n, scale: 0 });
  });

  it("reads a total in the null commodity", () => {
    expect(sumTotalText("7", "")).toEqual({ quantity: 7n, scale: 0 });
  });

  it("rejects a line in another commodity", () => {
    expect(() => sumTotalText("5 EUR", "USD")).toThrow('is not in "USD"');
  });
});

describe("commodityLimit", () => {
  it("matches the commodity and its annotated forms", () => {
    expect(commodityLimit("ACME")).toBe("commodity=~/^ACME( |$)/");
  });

  it("writes punctuation as a bracket class, because ledger eats a backslash", () => {
    expect(commodityLimit("$")).toBe("commodity=~/^[$]( |$)/");
  });

  it("keeps the null commodity as an equality", () => {
    expect(commodityLimit("")).toBe('commodity==""');
  });

  it("rejects a symbol that cannot be written in a ledger regex", () => {
    expect(() => commodityLimit("A/B")).toThrow("cannot be written in a ledger regex");
  });
});

describe("totalOfLedgerBalances", () => {
  it("adds the accounts that have no shown ancestor", () => {
    expect(
      totalOfLedgerBalances([
        { account: "Assets", amounts: [{ commodity: "USD", quantity: 150n, scale: 1 }] },
        { account: "Assets:Cash", amounts: [{ commodity: "USD", quantity: 150n, scale: 1 }] },
        { account: "Income", amounts: [{ commodity: "USD", quantity: -5n, scale: 0 }] },
      ]),
    ).toEqual([{ commodity: "USD", quantity: 100n, scale: 1 }]);
  });

  it("drops a commodity that cancels out", () => {
    expect(
      totalOfLedgerBalances([
        { account: "Assets", amounts: [{ commodity: "USD", quantity: 5n, scale: 0 }] },
        { account: "Income", amounts: [{ commodity: "USD", quantity: -5n, scale: 0 }] },
      ]),
    ).toEqual([]);
  });
});

function listing(commodities: string, limits: string[]): CommandRunner {
  return (_command, args) => {
    if (args.includes("commodities")) {
      return commodities;
    }
    if (args.includes("--limit")) {
      limits.push(args[args.indexOf("--limit") + 1] ?? "");
      return "";
    }
    return "Assets\n";
  };
}

describe("readLedgerBalances", () => {
  it("restricts each run to one commodity listed by ledger", () => {
    const limits: string[] = [];
    expect(readLedgerBalances(listing("EUR\nUSD\n", limits), "example.journal")).toEqual([
      { account: "Assets", amounts: [] },
    ]);
    expect(limits).toEqual(["commodity=~/^EUR( |$)/", "commodity=~/^USD( |$)/"]);
  });

  it("keeps the commodity of amounts that have none", () => {
    const limits: string[] = [];
    readLedgerBalances(listing("\nUSD\n", limits), "example.journal");
    expect(limits).toEqual(['commodity==""', "commodity=~/^USD( |$)/"]);
  });

  it.each(['"M&M"', '"ACME 2"'])("names the quoted commodity %s in its error", (listed) => {
    expect(() => readLedgerBalances(listing(`${listed}\nUSD\n`, []), "example.journal")).toThrow(
      `${listed}: quoted commodities are outside the supported grammar`,
    );
  });
});

function amount(commodity: string, quantity: bigint) {
  return { commodity, quantity, scale: 0 };
}

const balanceTreeExpected = [
  {
    account: "Assets",
    amounts: [amount("", 7n), amount("ACME", 10n), amount("EUR", 20n), amount("USD", 1010n)],
  },
  {
    account: "Assets:Bank:Checking:Main",
    amounts: [amount("EUR", -80n), amount("USD", 985n)],
  },
  {
    account: "Assets:Brokerage",
    amounts: [amount("ACME", 10n), amount("EUR", 100n)],
  },
  { account: "Assets:Brokerage:Cash", amounts: [amount("EUR", 100n)] },
  { account: "Assets:Brokerage:Shares", amounts: [amount("ACME", 10n)] },
  { account: "Assets:Cash", amounts: [amount("USD", 25n)] },
  { account: "Assets:Cash:Wallet", amounts: [amount("USD", 5n)] },
  { account: "Assets:Plain", amounts: [amount("", 7n)] },
  { account: "Assets:Transfer", amounts: [] },
  { account: "Assets:Transfer:In", amounts: [amount("USD", 30n)] },
  { account: "Assets:Transfer:Out", amounts: [amount("USD", -30n)] },
  {
    account: "Equity:Opening",
    amounts: [amount("", -7n), amount("ACME", -10n), amount("EUR", -100n), amount("USD", -1025n)],
  },
  {
    account: "Expenses:Travel",
    amounts: [amount("EUR", 80n), amount("USD", 15n)],
  },
  { account: "Expenses:Travel:Fuel", amounts: [amount("USD", 15n)] },
  { account: "Expenses:Travel:Hotel", amounts: [amount("EUR", 80n)] },
];

describe.skipIf(detection.status === "absent")("ledger balance reading", () => {
  it.each(fixtureNames)("reads the balances of %s", (name) => {
    const path = join(acceptedDirectory, name);
    const accounts = readLedgerBalances(runCommand, path).map((balance) => balance.account);
    expect(new Set(accounts).size).toBe(accounts.length);
    expect(readLedgerBalanceText(runCommand, path)).toEqual(expect.any(String));
  });

  it("reads the rolled-up totals of the balance tree fixture", () => {
    const path = join(acceptedDirectory, "22-balance-tree.journal");
    expect(readLedgerBalances(runCommand, path)).toEqual(balanceTreeExpected);
  });
});

import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
  uuidPlugin,
  registerPlugin,
} from "../src/index.js";
import { createHost } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { readLedgerValuedBalanceText, readLedgerValuedRegisterText } from "./ledger-valuation.js";
import { loadValuedSet, valuedFixtures } from "./valued-fixtures.js";

const detection = detectLedger(runCommand);
const now = "2025-01-01";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    balancePlugin,
    tagsPlugin,
    uuidPlugin,
    registerPlugin,
  ],
});

function fixtureNamed(name: string) {
  const fixture = valuedFixtures.find((candidate) => candidate.name === name);
  if (fixture === undefined) {
    throw new Error(`no valued fixture named ${name}`);
  }
  return fixture;
}

type FlagPair = {
  readonly ours: readonly string[];
  readonly ledger: readonly string[];
};

const exchangeSgd: FlagPair = { ours: ["--exchange", "SGD"], ledger: ["-X", "SGD"] };
const market: FlagPair = { ours: ["--market"], ledger: ["-V"] };

async function ourBalanceText(name: string, flags: FlagPair): Promise<string> {
  const { set } = loadValuedSet(fixtureNamed(name));
  const result = await host.run(set);
  return result.report("balance", [...flags.ours, "--now", now]).text;
}

async function ourRegisterText(name: string, flags: FlagPair): Promise<string> {
  const { set } = loadValuedSet(fixtureNamed(name));
  const result = await host.run(set);
  return result.report("register", [...flags.ours, "--now", now]).text;
}

function ledgerBalanceText(name: string, flags: FlagPair): string {
  return readLedgerValuedBalanceText(runCommand, {
    journalPath: fixtureNamed(name).journalPath,
    priceJournalPath: undefined,
    now,
    ledgerFlags: flags.ledger,
  });
}

function ledgerRegisterText(name: string, flags: FlagPair): string {
  return readLedgerValuedRegisterText(
    runCommand,
    {
      journalPath: fixtureNamed(name).journalPath,
      priceJournalPath: undefined,
      now,
      ledgerFlags: flags.ledger,
    },
    [],
  );
}

/** The amount printed on the line that ends with the account's name. */
function amountOnLineOf(text: string, accountName: string): string {
  const line = text.split("\n").find((candidate) => candidate.trimEnd().endsWith(accountName));
  if (line === undefined) {
    throw new Error(`no line for ${accountName} in:\n${text}`);
  }
  return line.slice(0, line.lastIndexOf(accountName)).trim();
}

type BalanceCase = {
  readonly title: string;
  readonly fixture: string;
  readonly flags: FlagPair;
  readonly account: string;
  readonly shown: string;
};

// Each value was observed on ledger 3.4.1 with --now 2025-01-01 before it was written here.
const balanceCases: readonly BalanceCase[] = [
  {
    title: "a fixated lot price under -X SGD",
    fixture: "fixated-lot-price-and-cost.journal",
    flags: exchangeSgd,
    account: "Brokerage",
    shown: "SGD300",
  },
  {
    title: "a fixated lot price under -V",
    fixture: "fixated-lot-price-and-cost.journal",
    flags: market,
    account: "Brokerage",
    shown: "SGD300",
  },
  {
    title: "the same purchase without the fixation under -X SGD",
    fixture: "fixated-lot-price-and-cost-plain.journal",
    flags: exchangeSgd,
    account: "Brokerage",
    shown: "SGD350",
  },
  {
    title: "the same purchase without the fixation under -V",
    fixture: "fixated-lot-price-and-cost-plain.journal",
    flags: market,
    account: "Brokerage",
    shown: "USD 250.00",
  },
  {
    title: "a fixated currency leg under -X SGD",
    fixture: "fixated-currency-leg.journal",
    flags: exchangeSgd,
    account: "Assets:Cash:USD",
    shown: "SGD 260.00",
  },
  {
    title: "a fixated price in USD under -X SGD",
    fixture: "fixated-lot-price-stays.journal",
    flags: exchangeSgd,
    account: "Brokerage",
    shown: "USD 200.00",
  },
];

describe("fixated prices", () => {
  it.each(balanceCases)("$title shows $shown in ours", async (observed) => {
    const text = await ourBalanceText(observed.fixture, observed.flags);
    expect(amountOnLineOf(text, observed.account)).toBe(observed.shown);
  });

  it("shows SGD 260.00 for the fixated currency leg in the register, as ledger does", async () => {
    const flags = exchangeSgd;
    const name = "fixated-currency-leg.journal";
    const row = /Assets:Cash:USD +SGD 260\.00 +SGD 260\.00$/m;
    expect(await ourRegisterText(name, flags)).toMatch(row);
  });
});

describe.skipIf(detection.status === "absent")("fixated prices against ledger", () => {
  it.each(balanceCases)("$title shows $shown in ledger", (observed) => {
    const text = ledgerBalanceText(observed.fixture, observed.flags);
    expect(amountOnLineOf(text, observed.account)).toBe(observed.shown);
  });

  it("shows SGD 260.00 for the fixated currency leg in the ledger register", () => {
    const row = /Assets:Cash:USD +SGD 260\.00 +SGD 260\.00$/m;
    expect(ledgerRegisterText("fixated-currency-leg.journal", exchangeSgd)).toMatch(row);
  });
});

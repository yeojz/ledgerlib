import { createHost, definePlugin, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalTables, Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsKey } from "../lots/lots.js";
import type { Lot, Lots } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";

// Stands in for lots with one lot of the journal's first posting, counting reads of its account,
// which only the index of lots by account reads.
function countedLots(reads: { account: number }): Plugin {
  return definePlugin({
    name: "lots",
    requires: ["accounts", "balancing", "commodities"],
    annotate: (context) => {
      const tables: JournalTables = context.use(journalTablesKey);
      const acquiredBy = tables.transactions[0]?.postings[0];
      if (acquiredBy === undefined) {
        throw new Error("no posting");
      }
      const lot: Lot = {
        get account() {
          reads.account += 1;
          return acquiredBy.account;
        },
        commodity: "SGD",
        quantity: { quantity: 100_000n, scale: 2, commodity: "SGD" },
        price: undefined,
        basis: undefined,
        date: { year: 2026, month: 1, day: 15 },
        note: undefined,
        acquiredBy,
      };
      const lots: Lots = {
        openLots: () => [lot],
        disposals: () => [],
        acquisitions: () => [lot],
        forAccounts: () => lots,
      };
      context.provide(lotsKey, lots);
    },
  });
}

async function run(source: string, reads: { account: number }) {
  const host = createHost({
    plugins: [
      commoditiesPlugin,
      accountsPlugin,
      balancingPlugin,
      pricesPlugin,
      tagsPlugin,
      countedLots(reads),
      instrumentsPlugin,
    ],
  });
  return host.run(journalSetOf(parse(source)));
}

const placement = [
  "2026-01-15 Place",
  "  Assets:Deposits:Term  SGD 1,000.00",
  "  Assets:Bank:Checking",
  "",
];

const deposit = (account: string) => [
  `account ${account}`,
  "  ; instrument: deposit",
  "  ; maturity: 2026-07-15",
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
  "  ; rate: 2026-01-01 3%",
  "",
];

describe("instruments' index of lots, built on demand", () => {
  it("reads no lot when no account is an instrument", async () => {
    const reads = { account: 0 };
    const result = await run(["account Assets:Deposits:Term", "", ...placement].join("\n"), reads);
    expect(result.diagnostics).toEqual([]);
    expect(result.use(instrumentsKey).placements()).toEqual([]);
    expect(reads.account).toBe(0);
  });

  it("indexes the lots once an account is an instrument", async () => {
    const reads = { account: 0 };
    const result = await run(
      [
        "account Assets:Deposits:Term",
        "  ; instrument: deposit",
        "  ; maturity: 2026-07-15",
        "  ; day-count: act/365",
        "  ; compounding: simple",
        "  ; payout: maturity",
        "  ; rate: 2026-01-01 3%",
        "",
        ...placement,
      ].join("\n"),
      reads,
    );
    expect(result.diagnostics).toEqual([]);
    expect(
      result
        .use(instrumentsKey)
        .placements()
        .map(({ account }) => account),
    ).toEqual(["Assets:Deposits:Term"]);
    expect(reads.account).toBeGreaterThan(0);
  });

  it("indexes the lots once in a run, however many accounts are instruments", async () => {
    const reads = { account: 0 };
    const result = await run(
      [...deposit("Assets:Deposits:Term"), ...deposit("Assets:Deposits:Other"), ...placement].join(
        "\n",
      ),
      reads,
    );
    expect(result.diagnostics).toEqual([]);
    expect(reads.account).toBe(1);
  });
});

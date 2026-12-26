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

/*
 * Instruments asks lots for anything only when an account has instrument terms, and then only
 * for those accounts, so a journal with no instrument account books no lots for it.
 */

// Stands in for lots with one lot of the journal's first posting, recording each call.
function recordedLots(calls: string[]): Plugin {
  return definePlugin({
    name: "lots",
    requires: ["accounts", "balancing", "commodities"],
    annotate: (context) => {
      const tables: JournalTables = context.use(journalTablesKey);
      const acquiredBy = tables.transactions[0]?.postings[0];
      if (acquiredBy === undefined) {
        // A journal with no transaction, such as one of prices alone, has no lots.
        const none: Lots = {
          openLots: () => [],
          disposals: () => [],
          acquisitions: () => [],
          forAccounts: () => none,
        };
        context.provide(lotsKey, none);
        return;
      }
      const lot: Lot = {
        account: acquiredBy.account,
        commodity: "SGD",
        quantity: { quantity: 100_000n, scale: 2, commodity: "SGD" },
        price: undefined,
        basis: undefined,
        date: { year: 2026, month: 1, day: 15 },
        note: undefined,
        acquiredBy,
      };
      const of = (accounts: readonly string[]): Lots => ({
        openLots: () => {
          calls.push("openLots");
          return [lot].filter((each) => accounts.includes(each.account));
        },
        disposals: () => {
          calls.push("disposals");
          return [];
        },
        acquisitions: () => {
          calls.push("acquisitions");
          return [lot].filter((each) => accounts.includes(each.account));
        },
        forAccounts: (wanted) => {
          const names = [...wanted];
          calls.push(`forAccounts ${names.join(",")}`);
          return of(names);
        },
      });
      context.provide(lotsKey, of([acquiredBy.account]));
    },
  });
}

async function run(source: string, calls: string[]) {
  const host = createHost({
    plugins: [
      commoditiesPlugin,
      accountsPlugin,
      balancingPlugin,
      pricesPlugin,
      tagsPlugin,
      recordedLots(calls),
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

describe("instruments' lots, asked for on demand", () => {
  it("asks lots for nothing when no account has instrument terms", async () => {
    const calls: string[] = [];
    const result = await run(["account Assets:Deposits:Term", "", ...placement].join("\n"), calls);
    expect(result.diagnostics).toEqual([]);
    expect(result.use(instrumentsKey).placements()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("asks lots for nothing on a journal of prices alone", async () => {
    const calls: string[] = [];
    const host = createHost({
      plugins: [
        commoditiesPlugin,
        accountsPlugin,
        balancingPlugin,
        pricesPlugin,
        tagsPlugin,
        recordedLots(calls),
        instrumentsPlugin,
      ],
    });
    const result = await host.run(
      journalSetOf(
        new Map([
          ["main", parse(placement.join("\n"))],
          ["prices", parse("P 2026-01-15 ACME SGD 10.00\n")],
        ]),
        "main",
      ),
    );
    expect(result.diagnostics).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("asks lots only for the accounts with instrument terms, once", async () => {
    const calls: string[] = [];
    const result = await run(
      [...deposit("Assets:Deposits:Term"), ...deposit("Assets:Deposits:Other"), ...placement].join(
        "\n",
      ),
      calls,
    );
    expect(result.diagnostics).toEqual([]);
    expect(
      result
        .use(instrumentsKey)
        .placements()
        .map(({ account }) => account),
    ).toEqual(["Assets:Deposits:Term"]);
    expect(calls[0]).toBe("forAccounts Assets:Deposits:Other,Assets:Deposits:Term");
    expect(calls.filter((call) => call.startsWith("forAccounts"))).toHaveLength(1);
  });
});

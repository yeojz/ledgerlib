import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { createLotsPlugin, lotsKey } from "./lots.js";

/*
 * Lots books an account when something first reads its lots, except an account where booking can
 * raise a diagnostic, which it books while the journal is checked so every diagnostic is reported.
 */

// Each booking pass, by when it ran and the accounts it booked.
function run(source: string) {
  const passes: string[] = [];
  const host = createHost({
    plugins: [
      accountsPlugin,
      commoditiesPlugin,
      balancingPlugin,
      createLotsPlugin({
        booked: (pass, accounts) => {
          passes.push(`${pass}: ${accounts.join(",")}`);
        },
      }),
    ],
  });
  return { passes, running: host.run(journalSetOf(parse(source))) };
}

const fifoTrades = [
  "2024-01-10 Buy",
  "  Assets:Broker  10 ACME @ USD 20.00",
  "  Assets:Cash  USD -200.00",
  "",
  "2024-02-10 Sell",
  "  Assets:Broker  -4 ACME @ USD 30.00",
  "  Assets:Cash  USD 120.00",
  "",
];

// Three tracked accounts whose postings interleave, with a sale that closes two lots at once.
const threeAccounts = [
  "2024-01-10 Buy",
  "  Assets:Broker  10 ACME @ USD 20.00",
  "  Assets:Cash  USD -200.00",
  "",
  "2024-01-11 Buy",
  "  Assets:Other  2 BETA @ USD 5.00",
  "  Assets:Cash  USD -10.00",
  "",
  "2024-01-12 Buy",
  "  Assets:Broker  5 ACME @ USD 22.00",
  "  Assets:Cash  USD -110.00",
  "",
  "2024-01-13 Buy",
  "  Assets:Spare  3 GAMMA @ USD 7.00",
  "  Assets:Cash  USD -21.00",
  "",
  "2024-02-10 Sell",
  "  Assets:Broker  -12 ACME @ USD 30.00",
  "  Assets:Cash  USD 360.00",
  "",
  "2024-02-11 Sell",
  "  Assets:Other  -1 BETA @ USD 6.00",
  "  Assets:Cash  USD 6.00",
  "",
  "2024-02-12 Sell",
  "  Assets:Spare  -1 GAMMA @ USD 8.00",
  "  Assets:Cash  USD 8.00",
  "",
];

function acquiredBy(lot: { readonly acquiredBy: { readonly row: number } }): {
  readonly row: number;
} {
  return lot.acquiredBy;
}

function forOther(each: { readonly account: string }): boolean {
  return each.account === "Assets:Other";
}

function rows(items: readonly { readonly row: number }[]): readonly number[] {
  return items.map(({ row }) => row);
}

describe("lots booked on first use", () => {
  it("books nothing while the journal is checked when no account can raise a diagnostic", async () => {
    const { passes, running } = run(fifoTrades.join("\n"));
    const result = await running;
    expect(result.diagnostics).toEqual([]);
    expect(passes).toEqual([]);
  });

  it("books the whole journal once, the first time its lots are read", async () => {
    const { passes, running } = run(fifoTrades.join("\n"));
    const lots = (await running).use(lotsKey);
    expect(lots.disposals()).toHaveLength(1);
    expect(lots.openLots()).toHaveLength(1);
    expect(lots.acquisitions()).toHaveLength(1);
    expect(passes).toEqual(["first use: Assets:Broker"]);
  });

  it("books a strict account while the journal is checked, and reports its ambiguous sale", async () => {
    const { passes, running } = run(
      [
        "account Assets:Strict",
        "  ; booking: strict",
        "",
        "2024-01-10 Buy",
        "  Assets:Strict  1 ACME @ USD 20.00",
        "  Assets:Cash  USD -20.00",
        "",
        "2024-01-11 Buy",
        "  Assets:Strict  1 ACME @ USD 21.00",
        "  Assets:Cash  USD -21.00",
        "",
        "2024-02-10 Sell",
        "  Assets:Strict  -1 ACME @ USD 30.00",
        "  Assets:Cash  USD 30.00",
        "",
        ...fifoTrades,
      ].join("\n"),
    );
    const result = await running;
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["lots/ambiguous-sale"]);
    expect(passes).toEqual(["checking: Assets:Strict"]);
  });

  it("books an account with a lot annotation while the journal is checked, and reports its sale of no lot", async () => {
    const { passes, running } = run(
      [
        ...fifoTrades,
        "2024-03-10 Sell",
        "  Assets:Annotated  -1 ACME {USD 99.00} @ USD 30.00",
        "  Assets:Cash",
        "",
      ].join("\n"),
    );
    const result = await running;
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["lots/no-matching-lot"]);
    expect(passes).toEqual(["checking: Assets:Annotated"]);
  });

  // A sale that writes only a lot note, or only a lot date, can name no open lot as well as one
  // that writes a lot price, so each alone books its account while the journal is checked.
  it.each([
    ["a lot note", "(no such lot)"],
    ["a lot date", "[2023-01-01]"],
  ])(
    "books an account whose only annotated sale writes %s while the journal is checked, and reports its sale of no lot",
    async (_, annotation) => {
      const { passes, running } = run(
        [
          ...fifoTrades,
          "2024-03-10 Buy",
          "  Assets:Annotated  10 ACME @ USD 10.00",
          "  Assets:Cash",
          "",
          "2024-04-10 Sell",
          `  Assets:Annotated  -1 ACME ${annotation} @ USD 12.00`,
          "  Assets:Cash",
          "",
        ].join("\n"),
      );
      const result = await running;
      expect(result.diagnostics.map(({ code }) => code)).toEqual(["lots/no-matching-lot"]);
      expect(passes).toEqual(["checking: Assets:Annotated"]);
    },
  );

  it("leaves to first use an account whose only lot annotations are on purchases", async () => {
    const { passes, running } = run(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  10 ACME {USD 20.00} [2024-01-10] @ USD 20.00",
        "  Assets:Cash  USD -200.00",
        "",
        "2024-02-10 Sell",
        "  Assets:Broker  -4 ACME @ USD 30.00",
        "  Assets:Cash  USD 120.00",
        "",
      ].join("\n"),
    );
    const result = await running;
    expect(result.diagnostics).toEqual([]);
    expect(passes).toEqual([]);
    expect(result.use(lotsKey).disposals()).toHaveLength(1);
  });

  it("books only the accounts asked for, once for each set, in the full lists' order", async () => {
    const source = [
      ...fifoTrades,
      "2024-02-11 Buy",
      "  Assets:Other  2 BETA @ USD 5.00",
      "  Assets:Cash  USD -10.00",
      "",
      "2024-02-12 Sell",
      "  Assets:Other  -1 BETA @ USD 6.00",
      "  Assets:Cash  USD 6.00",
      "",
    ].join("\n");
    const { passes, running } = run(source);
    const lots = (await running).use(lotsKey);
    const other = lots.forAccounts(["Assets:Other"]);
    expect(other.acquisitions().map((lot) => lot.account)).toEqual(["Assets:Other"]);
    expect(other.disposals().map((disposal) => disposal.lot.account)).toEqual(["Assets:Other"]);
    expect(other.openLots().map((lot) => lot.account)).toEqual(["Assets:Other"]);
    expect(lots.forAccounts(new Set(["Assets:Other"])).disposals()).toBe(other.disposals());
    expect(passes).toEqual(["accounts: Assets:Other"]);
    expect(other.acquisitions()).toEqual(lots.acquisitions().filter(forOther));
    expect(other.openLots()).toEqual(lots.openLots().filter(forOther));
    expect(other.disposals()).toEqual(
      lots.disposals().filter((disposal) => forOther(disposal.lot)),
    );
    expect(lots.forAccounts([]).acquisitions()).toEqual([]);
    // A set asked of a narrower set stays within it.
    expect(
      other
        .forAccounts(["Assets:Broker", "Assets:Other"])
        .acquisitions()
        .map((lot) => lot.account),
    ).toEqual(["Assets:Other"]);
  });

  it("books each account at most once, however the sets asked for overlap", async () => {
    const { passes, running } = run(threeAccounts.join("\n"));
    const lots = (await running).use(lotsKey);
    expect(rows(lots.forAccounts(["Assets:Other"]).acquisitions().map(acquiredBy))).toEqual([2]);
    const both = lots.forAccounts(["Assets:Broker", "Assets:Other"]);
    expect(both.acquisitions().map((lot) => lot.account)).toEqual([
      "Assets:Broker",
      "Assets:Other",
      "Assets:Broker",
    ]);
    lots.forAccounts(["Assets:Broker"]).disposals();
    lots.forAccounts(["Assets:Other", "Assets:Broker"]).openLots();
    // Only an account no earlier set booked is booked by a later one.
    expect(passes).toEqual(["accounts: Assets:Other", "accounts: Assets:Broker"]);
  });

  it("books on first use only the accounts no set has booked, and answers every later set from the whole booking", async () => {
    const { passes, running } = run(threeAccounts.join("\n"));
    const lots = (await running).use(lotsKey);
    const other = lots.forAccounts(["Assets:Other"]).acquisitions();
    expect(passes).toEqual(["accounts: Assets:Other"]);
    const whole = lots.acquisitions();
    expect(passes).toEqual(["accounts: Assets:Other", "first use: Assets:Broker,Assets:Spare"]);
    // The whole booking keeps the lots the set booked rather than booking them again.
    expect(whole.filter(forOther)).toEqual(other);
    expect(whole.find(forOther)).toBe(other[0]);
    const later = lots.forAccounts(["Assets:Spare", "Assets:Broker"]);
    expect(later.acquisitions()).toEqual(whole.filter((lot) => !forOther(lot)));
    expect(later.disposals()).toEqual(
      lots.disposals().filter((disposal) => !forOther(disposal.lot)),
    );
    expect(later.openLots()).toEqual(lots.openLots().filter((lot) => !forOther(lot)));
    expect(later.openLots()).toHaveLength(2);
    expect(passes).toHaveLength(2);
  });

  it("gives a set's open lots by account then commodity in code-point order, whatever order they were bought in", async () => {
    const source = [
      "2024-01-10 Buy",
      "  Assets:Broker  2 ZETA @ USD 20.00",
      "  Assets:Cash  USD -40.00",
      "",
      "2024-01-11 Buy",
      "  Assets:Broker  3 ACME @ USD 10.00",
      "  Assets:Cash  USD -30.00",
      "",
    ].join("\n");
    const expected = (await run(source).running).use(lotsKey).openLots();
    const asked = (await run(source).running).use(lotsKey).forAccounts(["Assets:Broker"]);
    expect(asked.openLots().map((lot) => lot.commodity)).toEqual(["ACME", "ZETA"]);
    expect(asked.openLots()).toEqual(expected);
  });

  it("gives a set's lists in the whole booking's order, whichever pass booked each account", async () => {
    const strict = [
      "account Assets:Strict",
      "  ; booking: strict",
      "",
      "2024-01-09 Buy",
      "  Assets:Strict  2 ACME @ USD 20.00",
      "  Assets:Cash  USD -40.00",
      "",
      "2024-04-10 Sell",
      "  Assets:Strict  -1 ACME @ USD 30.00",
      "  Assets:Cash  USD 30.00",
      "",
    ];
    const source = [...strict, ...threeAccounts].join("\n");
    const expected = (await run(source).running).use(lotsKey);
    const { passes, running } = run(source);
    const lots = (await running).use(lotsKey);
    const accounts = ["Assets:Strict", "Assets:Other", "Assets:Spare", "Assets:Broker"];
    const asked = lots.forAccounts(accounts.slice(0, 2));
    asked.acquisitions();
    const all = lots.forAccounts(accounts);
    all.acquisitions();
    // The checked pass's account is read from that pass, not booked again.
    expect(passes).toEqual([
      "checking: Assets:Strict",
      "accounts: Assets:Other",
      "accounts: Assets:Broker,Assets:Spare",
    ]);
    expect(all.acquisitions()).toEqual(expected.acquisitions());
    expect(all.disposals()).toEqual(expected.disposals());
    expect(all.openLots()).toEqual(expected.openLots());
    expect(asked.disposals()).toEqual(
      expected
        .disposals()
        .filter(({ lot }) => lot.account === "Assets:Strict" || lot.account === "Assets:Other"),
    );
  });

  it("books only the accounts a lots report's patterns match", async () => {
    const { passes, running } = run(threeAccounts.join("\n"));
    const result = await running;
    const asked = result.report("lots", ["Assets:Other"]);
    expect(passes).toEqual(["accounts: Assets:Other"]);
    expect(asked.text).toContain("Assets:Other");
    expect(asked.text).not.toContain("Assets:Broker");
    const whole = result.report("lots", []);
    expect(passes).toEqual(["accounts: Assets:Other", "first use: Assets:Broker,Assets:Spare"]);
    // Asked again once the whole journal is booked, the report reads the same lots.
    expect(result.report("lots", ["Assets:Other"])).toEqual(asked);
    expect(whole.text).toContain("Assets:Broker");
  });

  it("does not book again on first use the accounts it booked while the journal was checked", async () => {
    const strict = [
      "account Assets:Strict",
      "  ; booking: strict",
      "",
      "2024-01-09 Buy",
      "  Assets:Strict  2 ACME @ USD 20.00",
      "  Assets:Cash  USD -40.00",
      "",
    ];
    const sale = [
      "2024-03-10 Sell",
      "  Assets:Strict  -1 ACME @ USD 30.00",
      "  Assets:Cash  USD 30.00",
      "",
    ];
    const { passes, running } = run([...strict, ...fifoTrades, ...sale].join("\n"));
    const lots = (await running).use(lotsKey);
    expect(passes).toEqual(["checking: Assets:Strict"]);
    const disposalRows = rows(lots.disposals().map((disposal) => disposal.posting));
    const acquisitionRows = rows(lots.acquisitions().map((lot) => lot.acquiredBy));
    expect(passes).toEqual(["checking: Assets:Strict", "first use: Assets:Broker"]);
    // The two passes' lists are merged back into journal order.
    expect(disposalRows).toEqual(disposalRows.toSorted((left, right) => left - right));
    expect(acquisitionRows).toEqual(acquisitionRows.toSorted((left, right) => left - right));
    expect(lots.disposals().map((disposal) => disposal.lot.account)).toEqual([
      "Assets:Broker",
      "Assets:Strict",
    ]);
    expect(lots.openLots().map((lot) => lot.account)).toEqual(["Assets:Broker", "Assets:Strict"]);
  });
});

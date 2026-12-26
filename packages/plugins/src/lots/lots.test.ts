import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AccountPatternError } from "../account-pattern/account-pattern.js";
import { runLots } from "../../test-support/lots-run.js";
import * as plugins from "../index.js";
import { lotsKey, lotsPlugin } from "./lots.js";

const tradeJournal = [
  "account Assets:Broker  ; booking: fifo",
  "account Assets:Cash",
  "account Income:Gains",
  "account Equity:Opening",
  "",
  "2024-01-01 Opening",
  "  Assets:Cash  USD 10,000.00",
  "  Equity:Opening",
  "",
  "2024-01-10 Buy",
  "  Assets:Broker  10 ACME @ USD 20.00",
  "  Assets:Cash",
  "",
  "2024-02-10 Buy",
  "  Assets:Broker  10 ACME @@ USD 300.00",
  "  Assets:Cash",
  "",
  "2024-03-10 Sell",
  "  Assets:Broker  -5 ACME @ USD 40.00",
  "  Assets:Cash",
  "",
  "2024-04-10 Sell",
  "  Assets:Broker  -5 ACME {USD 20.00} @ USD 40.00",
  "  Assets:Cash  USD 200.00",
  "  Income:Gains  USD -100.00",
  "",
  "2024-05-10 Sell",
  "  Assets:Broker  -2 ACME {USD 30.00} [2024-02-10] @ USD 40.00",
  "  Assets:Cash  USD 80.00",
  "  Income:Gains",
  "",
].join("\n");

describe("lotsPlugin", () => {
  it("gives disposals through its service alone, with no column on the closing postings", () => {
    expect(Object.keys(plugins)).not.toContain("disposalsKey");
  });

  it("is named lots and requires the account tree, balancing and commodities", () => {
    expect(lotsPlugin.name).toBe("lots");
    expect(lotsPlugin.requires).toEqual(["accounts", "balancing", "commodities"]);
  });

  it("books an elided posting in a tracked account by the amount balancing fills in", async () => {
    const run = await runLots(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  5 ACME @ USD 20.00",
        "  Assets:Cash  USD -100.00",
        "",
        "2024-02-10 Move",
        "  Assets:Other  5 ACME",
        "  Assets:Broker",
        "",
      ].join("\n"),
    );
    expect(run.rules).toEqual([]);
    expect(run.openLots.filter((lot) => lot.account === "Assets:Broker")).toEqual([]);
    expect(run.disposals.map((disposal) => disposal.quantity)).toEqual([
      { quantity: -5n, scale: 0, commodity: "ACME" },
    ]);
  });

  it("closes lots in every commodity an elided posting fills, under that posting", async () => {
    const run = await runLots(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  5 ACME @ USD 20.00",
        "  Assets:Broker  3 BETA @ USD 10.00",
        "  Assets:Cash  USD -130.00",
        "",
        "2024-02-10 Move",
        "  Assets:Other  5 ACME",
        "  Assets:Other  3 BETA",
        "  Assets:Broker",
        "",
      ].join("\n"),
    );
    expect(run.rules).toEqual([]);
    const move = run.disposals[0]?.posting;
    expect(move).toBeDefined();
    // One elided posting closes lots in both commodities, in the order balancing fills its amounts.
    expect(run.disposals.map((disposal) => disposal.posting.row)).toEqual([move?.row, move?.row]);
    expect(run.disposals.map((disposal) => disposal.quantity.commodity)).toEqual(["ACME", "BETA"]);
  });

  it("books an earlier plain posting in the same transaction as the posting that tracks its pair", async () => {
    const run = await runLots(
      [
        "2024-01-10 Exchange",
        "  Assets:Broker  2 ACME",
        "  Assets:Broker  -2 ACME @ USD 15.00",
        "  Assets:Offset  -2 ACME",
        "  Assets:Cash  USD 30.00",
        "",
      ].join("\n"),
    );
    expect(run.rules).toEqual([]);
    expect(
      run.result
        .use(lotsKey)
        .acquisitions()
        .map((lot) => lot.quantity),
    ).toEqual([{ quantity: 2n, scale: 0, commodity: "ACME" }]);
    expect(run.disposals.map((disposal) => disposal.quantity)).toEqual([
      { quantity: -2n, scale: 0, commodity: "ACME" },
    ]);
    expect(run.openLots).toEqual([]);
  });

  it("tracks only the commodity with a qualifying posting", async () => {
    const run = await runLots(
      [
        "2024-01-10 Exchange",
        "  Assets:Broker  2 ACME @ USD 10.00",
        "  Assets:Cash  USD -20.00",
        "  Assets:Broker  3 BETA",
        "  Assets:Offset  -3 BETA",
        "",
      ].join("\n"),
    );

    expect(run.rules).toEqual([]);
    expect(run.openLots.map((lot) => [lot.account, lot.quantity.commodity])).toEqual([
      ["Assets:Broker", "ACME"],
    ]);
  });

  it("reevaluates account eligibility on each run when declarations change", async () => {
    const untaggedJournal = [
      "2024-01-10 Place",
      "  Assets:Broker  1 ACME",
      "  Equity:Opening  -1 ACME",
      "",
    ].join("\n");
    const taggedJournal = ["account Assets:Broker  ; booking: fifo", "", untaggedJournal].join(
      "\n",
    );

    const initiallyUntagged = await runLots(untaggedJournal);
    const newlyTagged = await runLots(taggedJournal);
    const untaggedAgain = await runLots(untaggedJournal);

    expect(initiallyUntagged.openLots).toEqual([]);
    expect(newlyTagged.openLots.map((lot) => lot.quantity.commodity)).toEqual(["ACME"]);
    expect(untaggedAgain.openLots).toEqual([]);
  });

  it("tracks a plain child-account posting by its inherited booking method", async () => {
    const run = await runLots(
      [
        "account Assets:Broker  ; booking: lifo",
        "",
        "2024-01-10 Place",
        "  Assets:Broker:Child  4 ACME",
        "  Equity:Opening  -4 ACME",
        "",
      ].join("\n"),
    );

    expect(run.rules).toEqual([]);
    expect(run.openLots.map((lot) => [lot.account, lot.quantity])).toEqual([
      ["Assets:Broker:Child", { quantity: 4n, scale: 0, commodity: "ACME" }],
    ]);
  });

  it("tracks a child with an invalid booking tag by its inherited parent method", async () => {
    const run = await runLots(
      [
        "account Assets:Broker  ; booking: lifo",
        "account Assets:Broker:Child  ; booking: average",
        "",
        "2024-01-10 Place",
        "  Assets:Broker:Child  4 ACME",
        "  Equity:Opening  -4 ACME",
        "",
      ].join("\n"),
    );

    expect(run.rules).toEqual(["lots/unknown-booking"]);
    expect(run.openLots.map((lot) => [lot.account, lot.quantity])).toEqual([
      ["Assets:Broker:Child", { quantity: 4n, scale: 0, commodity: "ACME" }],
    ]);
  });

  it("opens a lot for an elided posting in an account with a booking tag", async () => {
    const run = await runLots(
      [
        "account Assets:Broker",
        "  ; booking: lifo",
        "",
        "2024-01-10 Gift",
        "  Equity:Opening  -5 ACME",
        "  Assets:Broker",
        "",
      ].join("\n"),
    );
    expect(run.rules).toEqual([]);
    expect(run.openLots.map((lot) => [lot.account, lot.quantity.quantity])).toEqual([
      ["Assets:Broker", 5n],
    ]);
  });

  describe("instrument accounts", () => {
    const termDeclaration = [
      "account Assets:Deposits:Term",
      "    ; instrument: deposit",
      "    ; maturity: 2026-07-15",
      "",
    ].join("\n");
    const placeTerm = [
      "2024-01-10 Place",
      "  Assets:Deposits:Term  SGD 10,000.00",
      "  Assets:Cash  SGD -10,000.00",
      "",
    ].join("\n");

    it("opens a lot without price or basis for a posting with no cost, dated by its transaction", async () => {
      const run = await runLots(termDeclaration + placeTerm);
      expect(run.rules).toEqual([]);
      expect(run.openLots).toHaveLength(1);
      const [lot] = run.openLots;
      expect(lot?.account).toBe("Assets:Deposits:Term");
      expect(lot?.quantity).toEqual({ quantity: 1000000n, scale: 2, commodity: "SGD" });
      expect(lot?.price).toBeUndefined();
      expect(lot?.basis).toBeUndefined();
      expect(lot?.date).toEqual({ year: 2024, month: 1, day: 10 });
    });

    it("reports the opening quantity after partial and full withdrawals", async () => {
      const run = await runLots(
        termDeclaration +
          placeTerm +
          [
            "2024-02-10 Withdraw",
            "  Assets:Deposits:Term  SGD -4,000.00",
            "  Assets:Cash  SGD 4,000.00",
            "",
            "2024-03-10 Withdraw",
            "  Assets:Deposits:Term  SGD -6,000.00",
            "  Assets:Cash  SGD 6,000.00",
            "",
          ].join("\n"),
      );
      expect(run.rules).toEqual([]);
      expect(run.disposals.map((disposal) => disposal.quantity.quantity)).toEqual([
        -400000n,
        -600000n,
      ]);
      expect(run.openLots).toEqual([]);
      const acquisitions = run.result.use(lotsKey).acquisitions();
      expect(acquisitions.map((lot) => lot.quantity)).toEqual([
        { quantity: 1000000n, scale: 2, commodity: "SGD" },
      ]);
    });

    it("leaves a cash account without the tag untracked", async () => {
      const run = await runLots(termDeclaration + placeTerm);
      expect(run.openLots.map((lot) => lot.account)).toEqual(["Assets:Deposits:Term"]);
      expect(run.result.use(lotsKey).acquisitions()).toHaveLength(1);
    });

    it("does not track a sub-account of an instrument account by inheritance", async () => {
      const run = await runLots(
        [
          termDeclaration,
          "account Assets:Deposits:Term:Rollover",
          "",
          "2024-01-10 Place",
          "  Assets:Deposits:Term:Rollover  SGD 5,000.00",
          "  Assets:Cash  SGD -5,000.00",
          "",
        ].join("\n"),
      );
      expect(run.openLots).toEqual([]);
      expect(run.result.use(lotsKey).acquisitions()).toEqual([]);
    });

    it("tracks an instrument tag whatever its value", async () => {
      const run = await runLots(
        [
          "account Assets:Deposits:Odd",
          "    ; instrument: nonsense",
          "",
          "2024-01-10 Place",
          "  Assets:Deposits:Odd  SGD 1,000.00",
          "  Assets:Cash  SGD -1,000.00",
          "",
        ].join("\n"),
      );
      expect(run.openLots.map((lot) => lot.account)).toEqual(["Assets:Deposits:Odd"]);
    });

    it("lists acquisitions across accounts in journal order", async () => {
      const run = await runLots(
        [
          "account Assets:Deposits:Alpha",
          "    ; instrument: deposit",
          "account Assets:Deposits:Beta",
          "    ; instrument: deposit",
          "",
          "2024-01-10 Place",
          "  Assets:Deposits:Beta  SGD 1,000.00",
          "  Assets:Cash  SGD -1,000.00",
          "",
          "2024-02-10 Place",
          "  Assets:Deposits:Alpha  SGD 2,000.00",
          "  Assets:Cash  SGD -2,000.00",
          "",
          "2024-03-10 Place",
          "  Assets:Deposits:Beta  SGD 3,000.00",
          "  Assets:Cash  SGD -3,000.00",
          "",
        ].join("\n"),
      );
      expect(
        run.result
          .use(lotsKey)
          .acquisitions()
          .map((lot) => [lot.account, lot.quantity.quantity]),
      ).toEqual([
        ["Assets:Deposits:Beta", 100000n],
        ["Assets:Deposits:Alpha", 200000n],
        ["Assets:Deposits:Beta", 300000n],
      ]);
    });
  });

  // Parsing 150,000 transactions dominates; this guards the append of one posting's disposals.
  it("books a lifo liquidation of 150,000 lots", { timeout: 60_000 }, async () => {
    const buys = Array.from(
      { length: 150_000 },
      () => "2024-01-10 Buy\n  Assets:Broker  1 ACME @ USD 20.00\n  Assets:Cash  USD -20.00\n",
    );
    const sale =
      "2024-02-10 Sell\n  Assets:Broker  -150000 ACME @ USD 30.00\n  Assets:Cash  USD 4,500,000.00\n";
    const run = await runLots(
      ["account Assets:Broker\n  ; booking: lifo\n", ...buys, sale].join("\n"),
    );
    expect(run.rules).toEqual([]);
    expect(run.disposals).toHaveLength(150_000);
    expect(run.openLots).toEqual([]);
  });

  it("books the trade journal with the gains ledger shows for the written sales", async () => {
    const run = await runLots(tradeJournal);
    expect(run.rules).toEqual([]);
    const gains = run.disposals.map(
      (disposal) => `${disposal.gain?.commodity} ${disposal.gain?.quantity.numerator}`,
    );
    expect(gains).toEqual(["USD 100", "USD 100", "USD 20"]);
    // Ledger 3.4.1 `bal Income:Gains` on the last two sales alone shows USD -120.00.
    const lastTwo = run.disposals
      .slice(1)
      .reduce((sum, disposal) => sum + (disposal.gain?.quantity.numerator ?? 0n), 0n);
    expect(-lastTwo).toBe(-120n);
  });

  it("gives each closing posting's disposals in journal order", async () => {
    const run = await runLots(tradeJournal);
    const rows = run.disposals.map((disposal) => disposal.posting.row);
    expect(rows).toEqual(rows.toSorted((left, right) => left - right));
    expect(new Set(rows).size).toBe(run.disposals.length);
  });

  it("reports open lots, disposals and the total realised gain", async () => {
    const run = await runLots(tradeJournal);
    expect(run.result.report("lots", []).text).toBe(
      [
        "Open lots",
        "Assets:Broker  ACME",
        "  Lot date       Quantity          Lot price     Cost basis Note",
        "  2024-02-10       8 ACME          USD 30.00     USD 240.00",
        "",
        "Disposals",
        "Date       Account                  Quantity Lot date         Proceeds          Basis           Gain",
        "2024-03-10 Assets:Broker             -5 ACME 2024-01-10     USD 200.00     USD 100.00     USD 100.00",
        "2024-04-10 Assets:Broker             -5 ACME 2024-01-10     USD 200.00     USD 100.00     USD 100.00",
        "2024-05-10 Assets:Broker             -2 ACME 2024-02-10      USD 80.00      USD 60.00      USD 20.00",
        "",
        "Realised gain",
        "                                                                                          USD 220.00",
        "",
      ].join("\n"),
    );
  });

  it("limits the report to accounts that match its arguments", async () => {
    const run = await runLots(tradeJournal);
    expect(run.result.report("lots", ["Nowhere"]).text).toBe(
      "Open lots\n  No open lots.\n\nDisposals\n  No disposals.\n\nRealised gain\n  No realised gain.\n",
    );
  });

  it("refuses a report argument that is not an account pattern", async () => {
    const run = await runLots(tradeJournal);
    expect(() => run.result.report("lots", ["payee"]).text).toThrow(AccountPatternError);
  });
});

describe("lotsPlugin on the treasury bill fixture", () => {
  const fixture = join(
    import.meta.dirname,
    "../../conformance/fixtures/instruments/treasury-bill.journal",
  );

  it("realises the discount as a gain of 10 x (SGD 1,000.00 - SGD 980.00) on the redemption", async () => {
    const run = await runLots(readFileSync(fixture, "utf8"));
    expect(run.rules.filter((rule) => rule.startsWith("lots/"))).toEqual([]);
    expect(run.disposals).toHaveLength(1);
    expect(run.disposals[0]?.gain).toEqual({
      commodity: "SGD",
      quantity: { numerator: 200n, denominator: 1n },
    });
  });
});

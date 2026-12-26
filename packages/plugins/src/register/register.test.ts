import { createHost, parse } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { AccountPatternError, createAccountMatcher } from "../account-pattern/account-pattern.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { postingQuery, registerKey, registerPlugin } from "./register.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    uuidPlugin,
    registerPlugin,
  ],
});

const source = [
  "2024-01-01 Opening",
  "  Assets:Checking  1000.00 USD",
  "  Equity:Opening",
  "",
  "2024-01-02 Lunch",
  "  Expenses:Food  12.50 USD",
  "  Assets:Checking",
  "",
  "2024-01-03 Groceries",
  "  Expenses:Food  30.00 USD",
  "  Assets:Cash",
  "",
].join("\n");

const run = () => host.run(journalSetOf(parse(source)));

// Expected text is the output of `ledger reg -y %Y-%m-%d` 3.4.1 on the same journal.
describe("registerPlugin", () => {
  // The uuid plugin is optional: the report reads uuids only when it is loaded.
  it("is named register and requires balancing, accounts, journal-references, prices and commodities", () => {
    expect(registerPlugin.name).toBe("register");
    expect(registerPlugin.requires).toEqual([
      "balancing",
      "accounts",
      "journal-references",
      "prices",
      "commodities",
    ]);
  });

  it("runs without the uuid plugin, giving every posting row a null uuid and the same text", async () => {
    const withoutUuid = createHost({
      plugins: [
        commoditiesPlugin,
        balancingPlugin,
        accountsPlugin,
        unresolvedJournalReferencesPlugin,
        tagsPlugin,
        pricesPlugin,
        registerPlugin,
      ],
    });
    const tagged = source.replace(
      "2024-01-01 Opening\n",
      "2024-01-01 Opening\n  ; UUID: opening-1\n",
    );
    const withUuids = (await host.run(journalSetOf(parse(tagged)))).report("register", []);
    const without = (await withoutUuid.run(journalSetOf(parse(tagged)))).report("register", []);
    expect(withUuids.rows.some((row) => row["uuid"] === "opening-1")).toBe(true);
    expect(without.rows.map((row) => row["uuid"])).toEqual(withUuids.rows.map(() => null));
    expect(without.text).toBe(withUuids.text);
  });

  it("prints every posting with its running total", async () => {
    expect((await run()).report("register", []).text).toBe(
      [
        "2024-01-01 Opening              Assets:Checking         1000.00 USD  1000.00 USD",
        "                                Equity:Opening         -1000.00 USD            0",
        "2024-01-02 Lunch                Expenses:Food             12.50 USD    12.50 USD",
        "                                Assets:Checking          -12.50 USD            0",
        "2024-01-03 Groceries            Expenses:Food             30.00 USD    30.00 USD",
        "                                Assets:Cash              -30.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("filters case-insensitively and totals over the shown rows only", async () => {
    expect((await run()).report("register", ["CHECKING"]).text).toBe(
      [
        "2024-01-01 Opening              Assets:Checking         1000.00 USD  1000.00 USD",
        "2024-01-02 Lunch                Assets:Checking          -12.50 USD   987.50 USD",
        "",
      ].join("\n"),
    );
  });

  it("prints amounts without a commodity exactly, without trailing zeros or group marks", async () => {
    const bare = [
      "2024-03-01 Corner shop",
      "  Expenses:Food  12",
      "  Expenses:Drinks  3.5",
      "  Assets:Cash",
      "",
      "2024-03-02 Market",
      "  Expenses:Food  1,000.50",
      "  Assets:Cash",
      "",
    ].join("\n");
    expect((await host.run(journalSetOf(parse(bare)))).report("register", []).text).toBe(
      [
        "2024-03-01 Corner shop          Expenses:Food                    12           12",
        "                                Expenses:Drinks                 3.5         15.5",
        "                                Assets:Cash                   -15.5            0",
        "2024-03-02 Market               Expenses:Food                1000.5       1000.5",
        "                                Assets:Cash                 -1000.5            0",
        "",
      ].join("\n"),
    );
  });

  it("rejects a query word as an account pattern", async () => {
    const result = await run();
    expect(() => result.report("register", ["not"]).text).toThrow(AccountPatternError);
  });

  // A running total keeps one amount per commodity, so most of each row's total is the row before's.
  const holdings = [
    "2024-01-01 Buy",
    "  Assets:Broker  1 AAA",
    "  Equity:Opening",
    "",
    "2024-01-02 Buy",
    "  Assets:Broker  2 BBB",
    "  Equity:Opening",
    "",
    "2024-02-01 Buy",
    "  Assets:Broker  3 BBB",
    "  Equity:Opening",
    "",
  ].join("\n");

  type TotalRow = { readonly total: readonly { readonly commodity: string }[] };

  function totalsOf(rows: readonly unknown[]): readonly TotalRow[] {
    return rows as readonly TotalRow[];
  }

  it("gives a commodity the running total leaves unchanged one shared, frozen row amount", async () => {
    const result = await host.run(journalSetOf(parse(holdings)));
    const [first, second, third] = totalsOf(result.report("register", ["Broker"]).rows);
    expect(second?.total[0]).toBe(first?.total[0]);
    expect(third?.total[0]).toBe(first?.total[0]);
    expect(third?.total[1]).not.toBe(second?.total[1]);
    expect(third?.total[1]).toEqual({ commodity: "BBB", quantity: "5" });
    for (const row of [first, second, third]) {
      for (const amount of row?.total ?? []) {
        expect(Object.isFrozen(amount)).toBe(true);
      }
    }
  });

  it("shares a period row's unchanged running total amounts the same way", async () => {
    const result = await host.run(journalSetOf(parse(holdings)));
    const [january, february] = totalsOf(
      result.report("register", ["--monthly", "Broker"]).rows,
    ).filter((row) => row.total.length > 0);
    expect(february?.total[0]).toBe(january?.total[0]);
    expect(Object.isFrozen(february?.total[0])).toBe(true);
  });

  it("freezes the exact fraction of a running total amount whose decimals never end", async () => {
    const thirds = [
      "P 2024-01-01 AAA 3 BBB",
      "",
      "2024-01-01 Cash",
      "  Assets:Cash  1.00 AAA",
      "  Equity:Opening",
      "",
      "2024-01-02 Buy",
      "  Assets:Broker  1 BBB",
      "  Equity:Opening",
      "",
    ].join("\n");
    const result = await host.run(journalSetOf(parse(thirds)));
    const { rows } = result.report("register", ["-X", "AAA", "--now", "2025-01-01", "Broker"]);
    const [row] = rows as unknown as readonly {
      readonly total: readonly { readonly fraction?: object }[];
    }[];
    const fraction = row?.total[0]?.fraction;
    expect(fraction).toEqual({ numerator: "1", denominator: "3" });
    expect(Object.isFrozen(fraction)).toBe(true);
  });

  it("carries a running total amount to the decimals cap the config sets", async () => {
    const thirds = [
      "P 2024-01-01 AAA 3 BBB",
      "",
      "2024-01-01 Cash",
      "  Assets:Cash  1.00 AAA",
      "  Equity:Opening",
      "",
      "2024-01-02 Buy",
      "  Assets:Broker  1 BBB",
      "  Equity:Opening",
      "",
    ].join("\n");
    const args = ["-X", "AAA", "--now", "2025-01-01", "Broker"];
    for (const [decimalsMax, quantity] of [
      [2, "0.33"],
      [8, "0.33333333"],
    ] as const) {
      const capped = createHost({ plugins: host.plugins, decimalsMax });
      const { rows } = (await capped.run(journalSetOf(parse(thirds)))).report("register", args);
      const [row] = rows as unknown as readonly {
        readonly total: readonly { readonly quantity: string }[];
      }[];
      expect(row?.total[0]?.quantity).toBe(quantity);
    }
  });

  // Expected text is the output of `ledger reg -y %Y-%m-%d --depth 1 Assets` 3.4.1 on the same journal.
  it("leaves out a folded row whose fixated amounts cancel, when it does not value", async () => {
    const swap = [
      "2024-01-01 Opening",
      "  Assets:Broker:B  1 ACME {=12 USD} @ 12 USD",
      "  Equity:Opening  -12 USD",
      "",
      "2024-01-02 Swap",
      "  Assets:Broker:A  1 ACME {=10 USD} @ 10 USD",
      "  Assets:Broker:B  -1 ACME {=12 USD} @ 12 USD",
      "  Equity:Opening  2 USD",
      "",
    ].join("\n");
    const output = (await host.run(journalSetOf(parse(swap)))).report("register", [
      "--depth",
      "1",
      "Assets",
    ]);
    expect(output.text).toBe(
      "2024-01-01 Opening              Assets                       1 ACME       1 ACME\n",
    );
    expect(output.rows).toHaveLength(1);
  });

  it("gives the same rows when every amount is made afresh", async () => {
    const result = await host.run(journalSetOf(parse(holdings)));
    const { rows } = result.report("register", ["Broker"]);
    expect(structuredClone(rows)).toEqual(rows);
  });

  it("lets a host read the rows without rendering them", async () => {
    const result = await run();
    const rows = result
      .use(registerKey)
      .postings(postingQuery({ accounts: createAccountMatcher(["cash"]) }));
    expect(rows.map((row) => row.posting.account)).toEqual(["Assets:Cash"]);
  });
});

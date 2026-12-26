import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin, commodityStylesKey } from "../commodities/commodities.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { renderBalance } from "./render.js";
import { summariseBalances, balanceQuery } from "./summarise.js";
import type { BalanceQuery } from "./summarise.js";

const shared = "Assets:Shared:Household";
const contributed = "Equity:Contributions:Personal";

const remoteAccounts = new Map([
  ["contribution", contributed],
  ["groceries", "Expenses:Food"],
]);

/** A posting line followed by the metadata line that links it to a remote account. */
function linked(account: string, amount: string, link: string): readonly string[] {
  return [`  ${account}  ${amount}`, `    ; link: ${link}`];
}

async function balanceOf(source: readonly string[]) {
  return queriedBalanceOf(source, balanceQuery());
}

async function queriedBalanceOf(source: readonly string[], query: BalanceQuery) {
  const parsed = parse(source.map((line) => `${line}\n`).join(""));
  const result = await createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(remoteAccounts),
    ],
  }).run(journalSetOf(parsed));
  const tables = result.use(journalTablesKey);
  const summary = summariseBalances(
    tables,
    {
      tree: result.use(accountTreeKey),
      balanced: result.use(balancedAmountsKey),
      postings: result.use(journalReferencesKey),
    },
    query,
  );
  return {
    summary,
    text: renderBalance(summary, result.use(commodityStylesKey), "."),
  };
}

describe("summariseBalances with resolved journal postings", () => {
  it("shows a resolved amount as a child of its local account and rolls it up", async () => {
    const { summary, text } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Assets:Bank:Checking  -100 SGD",
      "",
      "2024-01-06 Deposit",
      `  ${shared}  30 SGD`,
      "  Assets:Bank:Checking  -30 SGD",
    ]);
    expect(summary.accounts.map((line) => [line.account, line.label, line.depth])).toEqual([
      ["Assets", "Assets", 0],
      ["Assets:Bank:Checking", "Bank:Checking", 1],
      [shared, "Shared:Household", 1],
      [`${shared}:@:${contributed}`, `@:${contributed}`, 2],
    ]);
    expect(text).toBe(
      [
        "                   0  Assets",
        "            -130 SGD    Bank:Checking",
        "             130 SGD    Shared:Household",
        "             100 SGD      @:Equity:Contributions:Personal",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("merges a parent with no postings of its own and one remote child into Parent:@:Remote", async () => {
    const { summary, text } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Assets:Bank:Checking  -100 SGD",
    ]);
    expect(summary.accounts.map((line) => [line.account, line.label, line.depth])).toEqual([
      ["Assets", "Assets", 0],
      ["Assets:Bank:Checking", "Bank:Checking", 1],
      [`${shared}:@:${contributed}`, `Shared:Household:@:${contributed}`, 1],
    ]);
    expect(text).toContain(
      "             100 SGD    Shared:Household:@:Equity:Contributions:Personal\n",
    );
  });

  it("merges all the way up when the resolved account is the only one", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      `  ${contributed}  -100 SGD`,
    ]);
    expect(summary.accounts.map((line) => [line.account, line.label, line.depth])).toEqual([
      [`${shared}:@:${contributed}`, `Assets:Shared:Household:@:${contributed}`, 0],
      [contributed, contributed, 0],
    ]);
  });

  it("keeps unresolved amounts on the account itself next to a resolved child", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
      "",
      "2024-01-06 Deposit",
      `  ${shared}  30 SGD`,
      "  Equity:Opening  -30 SGD",
    ]);
    const household = summary.accounts.filter((line) => line.account.startsWith(shared));
    expect(household.map((line) => [line.account, line.depth, line.amounts])).toEqual([
      [shared, 0, [{ quantity: 130n, scale: 0, commodity: "SGD" }]],
      [`${shared}:@:${contributed}`, 1, [{ quantity: 100n, scale: 0, commodity: "SGD" }]],
    ]);
  });

  it("tells two identical postings apart by the link on one of them", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Deposit",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
      "",
      "2024-01-05 Deposit",
      `  ${shared}  100 SGD`,
      "  Equity:Opening  -100 SGD",
    ]);
    expect(
      summary.accounts
        .filter((line) => line.account.startsWith(shared))
        .map((line) => [line.account, line.amounts]),
    ).toEqual([
      [shared, [{ quantity: 200n, scale: 0, commodity: "SGD" }]],
      [`${shared}:@:${contributed}`, [{ quantity: 100n, scale: 0, commodity: "SGD" }]],
    ]);
  });

  it("lists several remote accounts under one local account as separate children in code point order", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Groceries",
      ...linked(shared, "-40 SGD", "groceries"),
      "  Equity:Opening  40 SGD",
      "",
      "2024-01-06 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
    ]);
    expect(summary.accounts.map((line) => [line.label, line.depth])).toEqual([
      ["Assets:Shared:Household", 0],
      ["@:Equity:Contributions:Personal", 1],
      ["@:Expenses:Food", 1],
      ["Equity:Opening", 0],
    ]);
  });

  it("lists remote children after the sub-accounts of the local account", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
      "",
      "2024-01-06 Savings",
      `  ${shared}:Savings  20 SGD`,
      "  Equity:Opening  -20 SGD",
      "",
      "2024-01-07 Interest",
      `  ${shared}:Zebra  5 SGD`,
      "  Equity:Opening  -5 SGD",
    ]);
    expect(
      summary.accounts
        .filter((line) => line.account.startsWith(shared))
        .map((line) => line.account),
    ).toEqual([shared, `${shared}:Savings`, `${shared}:Zebra`, `${shared}:@:${contributed}`]);
  });

  it("shows a resolved posting to a sub-account under that sub-account", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(`${shared}:Savings`, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
    ]);
    expect(summary.accounts.map((line) => line.account)).toContain(
      `${shared}:Savings:@:${contributed}`,
    );
  });

  it("prints the sub-account name, not the declared account, in front of the marker", async () => {
    const { text } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(`${shared}:Savings`, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
    ]);
    expect(text).toContain(
      "             100 SGD  Assets:Shared:Household:Savings:@:Equity:Contributions:Personal\n",
    );
  });

  it("merges the one shown sub-account into its parent when the remote child cancels", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
      "",
      "2024-01-06 Contribution",
      ...linked(shared, "-100 SGD", "contribution"),
      "  Equity:Opening  100 SGD",
      "",
      "2024-01-07 Savings",
      `  ${shared}:Savings  20 SGD`,
      "  Equity:Opening  -20 SGD",
    ]);
    expect(
      summary.accounts
        .filter((line) => line.account.startsWith(shared))
        .map((line) => [line.account, line.label, line.depth]),
    ).toEqual([[`${shared}:Savings`, "Assets:Shared:Household:Savings", 0]]);
  });

  it("counts resolved amounts once in the grand total", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -60 SGD",
      "  Expenses:Fees  -40 SGD",
    ]);
    expect(summary.total).toEqual([]);
  });

  it("hides a remote child whose amounts cancel", async () => {
    const { summary } = await balanceOf([
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Equity:Opening  -100 SGD",
      "",
      "2024-01-06 Contribution",
      ...linked(shared, "-100 SGD", "contribution"),
      "  Equity:Opening  100 SGD",
    ]);
    expect(summary.accounts).toEqual([]);
  });

  describe("at a depth", () => {
    const source = [
      "2024-01-05 Contribution",
      ...linked(shared, "100 SGD", "contribution"),
      "  Assets:Bank:Checking  -100 SGD",
      "",
      "2024-01-06 Savings",
      ...linked(`${shared}:Savings`, "30 SGD", "contribution"),
      "  Assets:Bank:Checking  -30 SGD",
      "",
      "2024-01-07 Groceries",
      ...linked(shared, "20 SGD", "groceries"),
      "  Assets:Bank:Checking  -20 SGD",
    ];
    const linesAt = async (depth: number) =>
      (await queriedBalanceOf(source, { ...balanceQuery(), depth })).summary.accounts
        .filter((line) => line.account.startsWith(shared))
        .map((line) => [line.account, line.label, line.depth]);

    it("folds a resolved amount into its local account when the depth reaches only the @ marker", async () => {
      expect(await linesAt(4)).toEqual([
        [shared, "Shared:Household", 1],
        [`${shared}:Savings`, "Savings", 2],
      ]);
    });

    it("cuts the remote account to the segments left after the @ marker and merges what folds together", async () => {
      expect(await linesAt(5)).toEqual([
        [shared, "Shared:Household", 1],
        [`${shared}:Savings`, "Savings", 2],
        [`${shared}:@:Equity`, "@:Equity", 2],
        [`${shared}:@:Expenses`, "@:Expenses", 2],
      ]);
      expect((await queriedBalanceOf(source, { ...balanceQuery(), depth: 5 })).text).toBe(
        [
          "                   0  Assets",
          "            -150 SGD    Bank:Checking",
          "             150 SGD    Shared:Household",
          "              30 SGD      Savings",
          "             100 SGD      @:Equity",
          "              20 SGD      @:Expenses",
          "--------------------",
          "                   0",
          "",
        ].join("\n"),
      );
    });

    it("folds each resolved name as the register does", async () => {
      expect(await linesAt(6)).toEqual([
        [shared, "Shared:Household", 1],
        [`${shared}:Savings:@:Equity`, "Savings:@:Equity", 2],
        [`${shared}:@:Equity:Contributions`, "@:Equity:Contributions", 2],
        [`${shared}:@:Expenses:Food`, "@:Expenses:Food", 2],
      ]);
    });
  });

  it("lists a resolved amount flat by its displayed name, after its local account's sub-accounts", async () => {
    const { summary, text } = await queriedBalanceOf(
      [
        "2024-01-05 Contribution",
        ...linked(shared, "100 SGD", "contribution"),
        "  Assets:Bank:Checking  -100 SGD",
        "",
        "2024-01-06 Deposit",
        `  ${shared}  30 SGD`,
        "  Assets:Bank:Checking  -30 SGD",
        "",
        "2024-01-07 Split",
        `  ${shared}:Food  5 SGD`,
        "  Assets:Bank:Checking  -5 SGD",
      ],
      { ...balanceQuery(), flat: true },
    );
    expect(summary.accounts.map((line) => [line.account, line.label, line.depth])).toEqual([
      ["Assets:Bank:Checking", "Assets:Bank:Checking", 0],
      [shared, shared, 0],
      [`${shared}:Food`, `${shared}:Food`, 0],
      [`${shared}:@:${contributed}`, `${shared}:@:${contributed}`, 0],
    ]);
    expect(text).toBe(
      [
        "            -135 SGD  Assets:Bank:Checking",
        "             135 SGD  Assets:Shared:Household",
        "               5 SGD  Assets:Shared:Household:Food",
        "             100 SGD  Assets:Shared:Household:@:Equity:Contributions:Personal",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });
});

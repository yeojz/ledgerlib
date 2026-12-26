import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { Amount } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { summariseBalances, balanceQuery } from "./summarise.js";
import type { BalanceSummary } from "./summarise.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

async function summaryWithCodes(source: string): Promise<{
  readonly summary: BalanceSummary;
  readonly codes: readonly string[];
}> {
  const parsed = parse(source);
  const result = await createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      unresolvedJournalReferencesPlugin,
    ],
  }).run(journalSetOf(parsed));
  const summary = summariseBalances(
    result.use(journalTablesKey),
    {
      tree: result.use(accountTreeKey),
      balanced: result.use(balancedAmountsKey),
      postings: result.use(journalReferencesKey),
    },
    balanceQuery(),
  );
  return { summary, codes: result.diagnostics.map((found) => found.code) };
}

const summaryOf = async (source: string): Promise<BalanceSummary> =>
  (await summaryWithCodes(source)).summary;

const usd = (quantity: bigint, scale: number): Amount => ({ quantity, scale, commodity: "USD" });
const eur = (quantity: bigint, scale: number): Amount => ({ quantity, scale, commodity: "EUR" });

describe("summariseBalances", () => {
  it("rolls sub-accounts up into a parent and indents the children", async () => {
    const summary = await summaryOf(
      [
        "2024-01-01 Opening",
        "  Assets:Bank:Checking  100.00 USD",
        "  Assets:Cash  50.00 USD",
        "  Equity:Opening",
        "",
      ].join("\n"),
    );
    expect(summary.accounts).toEqual([
      { account: "Assets", label: "Assets", depth: 0, amounts: [usd(15000n, 2)] },
      {
        account: "Assets:Bank:Checking",
        label: "Bank:Checking",
        depth: 1,
        amounts: [usd(10000n, 2)],
      },
      { account: "Assets:Cash", label: "Cash", depth: 1, amounts: [usd(5000n, 2)] },
      { account: "Equity:Opening", label: "Equity:Opening", depth: 0, amounts: [usd(-15000n, 2)] },
    ]);
    expect(summary.total).toEqual([]);
  });

  it("names the deepest account of a collapsed chain", async () => {
    const summary = await summaryOf(
      "2024-01-01 Opening\n  Assets:Bank:Checking  1 USD\n  Equity:Opening\n",
    );
    expect(summary.accounts.map((line) => [line.account, line.label])).toEqual([
      ["Assets:Bank:Checking", "Assets:Bank:Checking"],
      ["Equity:Opening", "Equity:Opening"],
    ]);
  });

  it("gives a shown parent whose children cancel an empty amount list", async () => {
    const summary = await summaryOf(
      "2024-01-01 Transfer\n  Assets:Bank:Checking  1 USD\n  Assets:Bank:Savings  -1 USD\n",
    );
    expect(summary.accounts[0]).toEqual({
      account: "Assets:Bank",
      label: "Assets:Bank",
      depth: 0,
      amounts: [],
    });
  });

  it("lists commodities in code-unit order and keeps only non-zero ones", async () => {
    const summary = await summaryOf(
      [
        "2024-01-01 Mixed",
        "  Assets:Bank  1 USD",
        "  Assets:Bank  2 EUR",
        "  Assets:Bank  3 SGD",
        "  Assets:Bank  -3 SGD",
        "  Equity:Opening",
        "",
      ].join("\n"),
    );
    expect(summary.accounts[0]?.amounts).toEqual([eur(2n, 0), usd(1n, 0)]);
  });

  it("returns the non-zero grand total of an unbalanced journal", async () => {
    const { summary, codes } = await summaryWithCodes(
      "2024-01-01 Unbalanced\n  Assets:Bank  5 USD\n  Assets:Cash  3 EUR\n",
    );
    expect(codes).toContain("balancing/unbalanced");
    expect(summary.total).toEqual([eur(3n, 0), usd(5n, 0)]);
  });

  it("ignores directives and accounts that have no postings", async () => {
    const summary = await summaryOf("account Assets:Spare\n");
    expect(summary).toEqual({ accounts: [], total: [] });
  });
});

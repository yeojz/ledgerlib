import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import type { AccountMatcher } from "../account-pattern/account-pattern.js";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin, commodityStylesKey } from "../commodities/commodities.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { formatDate } from "../calendar-date/format-date.js";
import { rowFieldsOf } from "../report-rows/amount-fields.js";
import { postingOutput } from "./register-rows.js";
import { postingQuery, listRegister } from "./register-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

// The decimals cap a config sets when it sets none.
const decimalsMax = 5;
const everything: AccountMatcher = () => true;
const drinks: AccountMatcher = (account) => account.includes("Drinks");

async function renderOf(source: string, matches: AccountMatcher): Promise<string> {
  const parsed = parse(source);
  const result = await createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      unresolvedJournalReferencesPlugin,
    ],
  }).run(journalSetOf(parsed));
  const tables = result.use(journalTablesKey);
  const rows = listRegister(
    tables,
    {
      tree: result.use(accountTreeKey),
      balanced: result.use(balancedAmountsKey),
      postings: result.use(journalReferencesKey),
    },
    postingQuery({ accounts: matches }),
  );
  const styles = result.use(commodityStylesKey);
  const output = postingOutput(rows, styles, ".", () => undefined, decimalsMax);
  // The rows must come from the same values as the text the case checks.
  expect(output.rows).toEqual(
    rows.map((row) => ({
      kind: "posting",
      date: formatDate(row.transaction.date),
      payee: row.transaction.payee,
      uuid: null,
      account: row.account,
      amounts: row.amounts.map((amount) => rowFieldsOf(amount, styles, decimalsMax)),
      total: row.total.map((amount) => rowFieldsOf(amount, styles, decimalsMax)),
    })),
  );
  return output.text;
}

// Each expected output is what ledger 3.4.1 prints for `reg -y %Y-%m-%d` on the same journal.
describe("postingOutput", () => {
  it("prints nothing when there are no rows", () => {
    expect(postingOutput([], new Map(), ".", () => undefined, decimalsMax)).toEqual({
      text: "",
      rows: [],
    });
  });

  it("prints two transactions, the second posting leaving date and payee blank", async () => {
    const source = [
      "2024-01-05 Corner Shop",
      "    Expenses:Food    12.50 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-01-06 Salary",
      "    Assets:Bank:Checking    1000.00 USD",
      "    Income:Salary",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Corner Shop          Expenses:Food             12.50 USD    12.50 USD",
        "                                Assets:Bank:Checking     -12.50 USD            0",
        "2024-01-06 Salary               Assets:Bank:Checking    1000.00 USD  1000.00 USD",
        "                                Income:Salary          -1000.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints slash dates printed with dashes", async () => {
    const source = [
      "2024/03/05 Corner Shop",
      "    Expenses:Food    5.00 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-03-05 Corner Shop          Expenses:Food              5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints an empty payee", async () => {
    const source = ["2024-01-05", "    Expenses:Food    5.00 USD", "    Assets:Cash", ""].join(
      "\n",
    );
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 <Unspecified payee>  Expenses:Food              5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints a long payee truncated with dots", async () => {
    const source = [
      "2024-01-05 Neighbourhood Hardware and Garden Supplies",
      "    Expenses:Food    5.00 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Neighbourhood Hard.. Expenses:Food              5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints and abbreviates an account without its empty segments", async () => {
    const source = [
      "2024-01-05 Card Payment",
      "    Liabilities:::CreditCardAccounts    5.00 USD",
      "    ::Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Card Payment         Lia:CreditCardAccounts     5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints a two-segment account abbreviated", async () => {
    const source = [
      "2024-01-05 Card Payment",
      "    Liabilities:CreditCardAccounts    5.00 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Card Payment         Lia:CreditCardAccounts     5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints extra lines for a multi-commodity running total, ending at zero", async () => {
    const source = [
      "2024-01-05 Trade",
      "    Assets:Broker    10 ACME",
      "    Assets:Cash    -100.00 USD",
      "",
      "2024-01-06 Deposit",
      "    Assets:Cash    100.00 USD",
      "    Income:Gift    -100.00 USD",
      "",
      "2024-01-07 Sell",
      "    Assets:Broker    -10 ACME",
      "    Income:Trade    10 ACME",
      "",
      "2024-01-08 Settle",
      "    Assets:Cash    100.00 USD",
      "    Assets:Broker    -10 ACME",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Trade                Assets:Broker               10 ACME      10 ACME",
        "                                Assets:Cash             -100.00 USD      10 ACME",
        "                                                                     -100.00 USD",
        "2024-01-06 Deposit              Assets:Cash              100.00 USD      10 ACME",
        "                                Income:Gift             -100.00 USD      10 ACME",
        "                                                                     -100.00 USD",
        "2024-01-07 Sell                 Assets:Broker              -10 ACME  -100.00 USD",
        "                                Income:Trade                10 ACME      10 ACME",
        "                                                                     -100.00 USD",
        "2024-01-08 Settle               Assets:Cash              100.00 USD      10 ACME",
        "                                Assets:Broker              -10 ACME            0",
        "",
      ].join("\n"),
    );
  });

  it("prints an elided posting filled in two commodities", async () => {
    const source = [
      "2024-01-05 Swap",
      "    Assets:Cash    10 ACME",
      "    Assets:Cash    5.00 USD",
      "    Equity:Opening",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Swap                 Assets:Cash                 10 ACME      10 ACME",
        "                                Assets:Cash                5.00 USD      10 ACME",
        "                                                                        5.00 USD",
        "                                Equity:Opening             -10 ACME     5.00 USD",
        "                                Equity:Opening            -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints a filtered register whose first shown posting is not the first of its transaction", async () => {
    const source = [
      "2024-01-05 Corner Shop",
      "    Expenses:Food    12.50 USD",
      "    Expenses:Drinks    3.00 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, drinks)).toBe(
      ["2024-01-05 Corner Shop          Expenses:Drinks            3.00 USD     3.00 USD", ""].join(
        "\n",
      ),
    );
  });

  it("prints a wide amount pushing the total right", async () => {
    const source = [
      "2024-01-05 Big Sale",
      "    Assets:Bank:Checking    123456789012.50 USD",
      "    Income:Sales",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Big Sale             Assets:Bank:Checking   123456789012.50 USD 123456789012.50 USD",
        "                                Income:Sales           -123456789012.50 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints a negative amount with a prefix symbol", async () => {
    const source = [
      "2024-01-05 Corner Shop",
      "    Expenses:Food    $12.50",
      "    Assets:Cash    $-12.50",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Corner Shop          Expenses:Food                $12.50       $12.50",
        "                                Assets:Cash                 $-12.50            0",
        "",
      ].join("\n"),
    );
  });

  it("prints precision taken from the widest written amount", async () => {
    const source = [
      "2024-01-05 Corner Shop",
      "    Expenses:Food    10 USD",
      "    Assets:Cash",
      "",
      "2024-01-06 Corner Shop",
      "    Expenses:Food    1.255 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Corner Shop          Expenses:Food            10.000 USD   10.000 USD",
        "                                Assets:Cash             -10.000 USD            0",
        "2024-01-06 Corner Shop          Expenses:Food             1.255 USD    1.255 USD",
        "                                Assets:Cash              -1.255 USD            0",
        "",
      ].join("\n"),
    );
  });

  it("prints an extra total line wider than 12 still ending at column 80", async () => {
    const source = [
      "2024-01-05 Trade",
      "    Assets:Broker    10 ACME",
      "    Assets:Cash    -123456789012.00 USD",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Trade                Assets:Broker               10 ACME      10 ACME",
        "                                Assets:Cash            -123456789012.00 USD      10 ACME",
        "                                                            -123456789012.00 USD",
        "",
      ].join("\n"),
    );
  });

  it("prints a wide posting amount moving only the first total line", async () => {
    const source = [
      "2024-01-05 Trade",
      "    Assets:Broker    10 ACME",
      "    Assets:Cash    -100.00 USD",
      "",
      "2024-01-06 Mint",
      "    Assets:Vault    123456789012 BETA",
      "    Income:Gift",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 Trade                Assets:Broker               10 ACME      10 ACME",
        "                                Assets:Cash             -100.00 USD      10 ACME",
        "                                                                     -100.00 USD",
        "2024-01-06 Mint                 Assets:Vault           123456789012 BETA      10 ACME",
        "                                                               123456789012 BETA",
        "                                                                     -100.00 USD",
        "                                Income:Gift            -123456789012 BETA      10 ACME",
        "                                                                     -100.00 USD",
        "",
      ].join("\n"),
    );
  });

  it("prints wide-character payees truncated and padded by display width", async () => {
    const source = [
      "2024-01-05 商店",
      "    Expenses:Food    5.00 USD",
      "    Assets:Cash",
      "",
      "2024-01-06 日本語の大きな商店街の市場の会計",
      "    Expenses:Food    5.00 USD",
      "    Assets:Cash",
      "",
    ].join("\n");
    expect(await renderOf(source, everything)).toBe(
      [
        "2024-01-05 商店                 Expenses:Food              5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "2024-01-06 日本語の大きな商店.. Expenses:Food              5.00 USD     5.00 USD",
        "                                Assets:Cash               -5.00 USD            0",
        "",
      ].join("\n"),
    );
  });
});

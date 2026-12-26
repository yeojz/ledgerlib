import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { createAccountMatcher } from "../account-pattern/account-pattern.js";
import { anyPayee } from "../account-pattern/account-pattern.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { compareAmountLists } from "../report-sort/sort-keys.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { registerKey, registerPlugin } from "./register.js";
import type { PostingQuery } from "./register.js";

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

/**
 * Amounts a double cannot tell apart, the same value written at two scales, amounts of several
 * commodities folded into one row and a folded row whose amounts cancel: each is ordered by its
 * exact value, as `compareAmountLists` orders it, and rows that tie keep journal order.
 */
const source = [
  "2024-01-01 Example A",
  "    Assets:Bank:Savings  USD 1000000000.000000002",
  "    Equity:Opening",
  "",
  "2024-01-02 Example B",
  "    Assets:Bank:Savings  USD 1000000000.000000001",
  "    Equity:Opening",
  "",
  "2024-01-03 Example C",
  "    Assets:Bank:Savings  USD 1.10",
  "    Equity:Opening",
  "",
  "2024-01-04 Example D",
  "    Assets:Bank:Savings  USD 1.1",
  "    Equity:Opening",
  "",
  "2024-01-05 Example E",
  "    Assets:Bank:Savings  EUR 1000000000.000000001",
  "    Equity:Opening",
  "",
  "2024-01-06 Example F",
  "    Assets:Bank:Savings  USD 2.00",
  "    Assets:Bank:Checking  EUR 3.00",
  "    Equity:Opening",
  "",
  "2024-01-07 Example G",
  "    Assets:Bank:Savings  USD 5.00",
  "    Assets:Bank:Checking  USD -5.00",
  "",
  // The exact order is I then J; their values as doubles order them J then I.
  "2024-01-09 Example J",
  "    Assets:Bank:Savings  USD 3006053473.6294897",
  "    Equity:Opening",
  "",
  "2024-01-10 Example I",
  "    Assets:Bank:Savings  USD 3006053473.62948964",
  "    Equity:Opening",
  "",
  "2024-01-08 Example H",
  "    Assets:Bank:Savings  USD -0.000000000001",
  "    Equity:Opening",
  "",
].join("\n");

async function sortedAmounts(depth: number | undefined, descending: boolean) {
  const run = await host.run(journalSetOf(parse(source)));
  const query: PostingQuery = {
    selection: {
      span: { begin: undefined, end: undefined },
      payees: anyPayee,
      accounts: createAccountMatcher([]),
    },
    depth,
    sort: [{ name: "amount", descending }],
    measure: "amount",
  };
  return run.use(registerKey).postings(query);
}

describe("a register sorted by amount", () => {
  it.each([
    [undefined, false],
    [undefined, true],
    [2, false],
    [2, true],
  ] as const)(
    "orders rows by their exact amounts at depth %s, descending %s, ties in journal order",
    async (depth, descending) => {
      const rows = await sortedAmounts(depth, descending);
      expect(rows.length).toBeGreaterThan(8);
      for (let index = 1; index < rows.length; index += 1) {
        const left = rows[index - 1];
        const right = rows[index];
        if (left === undefined || right === undefined) {
          continue;
        }
        const order = compareAmountLists(left.amounts, right.amounts);
        expect(descending ? -order : order).toBeLessThanOrEqual(0);
        if (order === 0) {
          expect(left.transaction.row).toBeLessThanOrEqual(right.transaction.row);
        }
      }
    },
  );

  it("tells apart amounts no double can, or that doubles order wrongly, and orders one value at two scales by journal order", async () => {
    const payees = (await sortedAmounts(undefined, false))
      .filter((row) => row.account === "Assets:Bank:Savings")
      .map((row) => row.transaction.payee);
    expect(payees.indexOf("Example B")).toBeLessThan(payees.indexOf("Example A"));
    expect(payees.indexOf("Example C")).toBeLessThan(payees.indexOf("Example D"));
    expect(payees.indexOf("Example I")).toBeLessThan(payees.indexOf("Example J"));
  });
});

import { singleAmountOf } from "../../test-support/register-rows.js";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { Amount, JournalTables } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import type { AccountMatcher } from "../account-pattern/account-pattern.js";
import { formatAmount } from "../amount/format-amount.js";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import { balancedAmountsKey, balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin, commodityStylesKey } from "../commodities/commodities.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import type { ReportServices } from "../resolved-account/resolved-account.js";
import { anyPayee } from "../account-pattern/account-pattern.js";
import {
  postingQuery,
  periodQuery,
  createRegister,
  listRegister,
  listUnvaluedRegister,
} from "./register-service.js";
import type { RegisterPosting } from "./register-service.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

type RowProjection = {
  readonly account: string;
  readonly amount: string;
  readonly total: readonly string[];
};

async function inputsOf(source: string): Promise<{
  readonly tables: JournalTables;
  readonly services: ReportServices;
  readonly show: (amount: Amount) => string;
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
  const tables = result.use(journalTablesKey);
  const styles = result.use(commodityStylesKey);
  const show = (amount: Amount): string => formatAmount(amount, styles);
  return {
    tables,
    services: {
      tree: result.use(accountTreeKey),
      balanced: result.use(balancedAmountsKey),
      postings: result.use(journalReferencesKey),
    },
    show,
  };
}

async function rowsOf(source: string, matches: AccountMatcher): Promise<readonly RowProjection[]> {
  const { tables, services, show } = await inputsOf(source);
  return listRegister(tables, services, postingQuery({ accounts: matches })).map((row) => ({
    account: row.account,
    amount: show(singleAmountOf(row)),
    total: row.total.map(show),
  }));
}

const everything: AccountMatcher = () => true;
const expensesOnly: AccountMatcher = (account) => account.startsWith("Expenses");

describe("listUnvaluedRegister", () => {
  // A fixated amount keeps a running total apart from the rest of its commodity, which only valuing reads.
  const fixated = [
    "2024-01-01 Buy",
    "  Assets:Broker  2 ACME {=10 USD}",
    "  Assets:Bank  -20 USD",
    "",
    "2024-01-02 Buy",
    "  Assets:Broker  1 ACME",
    "  Equity:Opening",
    "",
  ].join("\n");

  it("gives the rows listRegister gives, without the running total kept for valuing", async () => {
    const { tables, services } = await inputsOf(fixated);
    const query = postingQuery({ accounts: everything });
    const valued = listRegister(tables, services, query);
    const unvalued = listUnvaluedRegister(tables, services, query);
    expect(valued.some((row) => row.measuredTotal.length > 0)).toBe(true);
    expect(unvalued.map((row) => row.measuredTotal)).toEqual(valued.map(() => []));
    expect(unvalued).toEqual(valued.map((row) => ({ ...row, measuredTotal: [] })));
  });
});

describe("listRegister", () => {
  it("lists rows in journal order, not date order", async () => {
    const rows = await rowsOf(
      [
        "2024-03-01 Later date first",
        "  Expenses:Food  10 USD",
        "  Assets:Cash",
        "",
        "2024-01-01 Earlier date second",
        "  Expenses:Rent  20 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
      everything,
    );
    expect(rows.map((row) => row.account)).toEqual([
      "Expenses:Food",
      "Assets:Cash",
      "Expenses:Rent",
      "Assets:Cash",
    ]);
  });

  it("gives every posting a row and a running total when everything matches", async () => {
    const rows = await rowsOf(
      "2024-01-01 Lunch\n  Expenses:Food  10 USD\n  Assets:Cash\n",
      everything,
    );
    expect(rows).toEqual([
      { account: "Expenses:Food", amount: "10 USD", total: ["10 USD"] },
      { account: "Assets:Cash", amount: "-10 USD", total: [] },
    ]);
  });

  it("totals only the postings that match", async () => {
    const rows = await rowsOf(
      [
        "2024-01-01 Lunch",
        "  Expenses:Food  10 USD",
        "  Assets:Cash",
        "",
        "2024-01-02 Dinner",
        "  Expenses:Food  15 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
      expensesOnly,
    );
    expect(rows).toEqual([
      { account: "Expenses:Food", amount: "10 USD", total: ["10 USD"] },
      { account: "Expenses:Food", amount: "15 USD", total: ["25 USD"] },
    ]);
  });

  it("lists an elided posting's filled commodities in code point order, whatever was written first", async () => {
    const written = ["  Expenses:Food  10 USD", "  Expenses:Fun  5 EUR"];
    for (const lines of [written, written.toReversed()]) {
      const rows = await rowsOf(
        ["2024-01-01 Mixed", ...lines, "  Assets:Cash", ""].join("\n"),
        (account) => account === "Assets:Cash",
      );
      expect(rows.map((row) => row.amount)).toEqual(["-5 EUR", "-10 USD"]);
    }
  });

  it("gives an elided posting one row per filled commodity", async () => {
    const rows = await rowsOf(
      "2024-01-01 Mixed\n  Expenses:Food  10 USD\n  Expenses:Fun  5 EUR\n  Assets:Cash\n",
      (account) => account === "Assets:Cash",
    );
    expect(rows).toEqual([
      { account: "Assets:Cash", amount: "-5 EUR", total: ["-5 EUR"] },
      { account: "Assets:Cash", amount: "-10 USD", total: ["-5 EUR", "-10 USD"] },
    ]);
  });

  it("sorts the total by code point across uppercase, lowercase and symbol commodities", async () => {
    const rows = await rowsOf(
      [
        "2024-01-01 Mixed",
        "  Assets:Wallet  1 acme",
        "  Assets:Wallet  2 USD",
        "  Assets:Wallet  $3",
        "  Equity:Opening",
        "",
      ].join("\n"),
      (account) => account === "Assets:Wallet",
    );
    expect(rows.at(-1)?.total).toEqual(["$3", "2 USD", "1 acme"]);
  });

  it("gives an empty total once a commodity returns to zero", async () => {
    const rows = await rowsOf(
      [
        "2024-01-01 In",
        "  Assets:Cash  10 USD",
        "  Equity:Opening",
        "",
        "2024-01-02 Out",
        "  Assets:Cash  -10 USD",
        "  Equity:Opening",
        "",
      ].join("\n"),
      (account) => account === "Assets:Cash",
    );
    expect(rows.map((row) => row.total)).toEqual([["10 USD"], []]);
  });

  it("skips zero amounts, including a transaction made only of them", async () => {
    const rows = await rowsOf(
      [
        "2024-01-01 Nothing",
        "  Assets:Cash  0 USD",
        "  Equity:Opening  0 USD",
        "",
        "2024-01-02 Something",
        "  Assets:Cash  4 USD",
        "  Equity:Opening",
        "",
      ].join("\n"),
      everything,
    );
    expect(rows.map((row) => [row.account, row.amount])).toEqual([
      ["Assets:Cash", "4 USD"],
      ["Equity:Opening", "-4 USD"],
    ]);
  });

  it("matches a parent account only by its own name", async () => {
    const rows = await rowsOf(
      "2024-01-01 Move\n  Assets:Bank  5 USD\n  Assets:Bank:Checking  -5 USD\n",
      (account) => account === "Assets:Bank",
    );
    expect(rows).toEqual([{ account: "Assets:Bank", amount: "5 USD", total: ["5 USD"] }]);
  });

  it("names each row's account as ledger reports it, without empty segments above the last", async () => {
    const rows = await rowsOf("2024-01-01 Move\n  Aa::Bb  5 USD\n  Zz::\n", everything);
    expect(rows.map((row) => row.account)).toEqual(["Aa:Bb", "Zz:"]);
  });

  it("matches an account by the name ledger reports", async () => {
    const rows = await rowsOf(
      "2024-01-01 Move\n  ::Yy  5 USD\n  Cash\n",
      (account) => account === "Yy",
    );
    expect(rows).toEqual([{ account: "Yy", amount: "5 USD", total: ["5 USD"] }]);
  });

  it("asks the matcher once per account a posting uses, not per posting", async () => {
    const { tables, services } = await inputsOf(
      "2024-01-01 A\n  Assets:Cash  1 USD\n  Equity:Opening\n\n2024-01-02 B\n  Assets:Cash  2 USD\n  Equity:Opening\n",
    );
    const asked: string[] = [];
    listRegister(
      tables,
      services,
      postingQuery({
        accounts: (account) => {
          asked.push(account);
          return true;
        },
      }),
    );
    expect(asked.toSorted()).toEqual(["Assets:Cash", "Equity:Opening"]);
  });

  it("gives no row to an elided posting that fills to zero", async () => {
    const rows = await rowsOf(
      "2024-01-01 Even\n  Assets:Cash  5 USD\n  Assets:Bank  -5 USD\n  Expenses:Food\n",
      everything,
    );
    expect(rows.map((row) => row.account)).toEqual(["Assets:Cash", "Assets:Bank"]);
  });

  it("gives no rows for a posting with no amounts", async () => {
    const rows = await rowsOf(
      "2024-01-01 Unfillable\n  Assets:Cash\n  Equity:Opening\n",
      everything,
    );
    expect(rows).toEqual([]);
  });

  it("gives no rows when the matcher matches nothing", async () => {
    expect(
      await rowsOf("2024-01-01 Lunch\n  Expenses:Food  10 USD\n  Assets:Cash\n", () => false),
    ).toEqual([]);
  });

  it("gives no rows for a journal without transactions", async () => {
    expect(await rowsOf("account Assets:Cash\n", everything)).toEqual([]);
  });
});

describe("the query builders", () => {
  it("builds a posting query of every posting to the matched accounts, unsorted, by amount", () => {
    expect(postingQuery({ accounts: expensesOnly })).toEqual({
      selection: {
        span: { begin: undefined, end: undefined },
        payees: anyPayee,
        accounts: expensesOnly,
      },
      depth: undefined,
      sort: [],
      measure: "amount",
    });
  });

  it("builds a period query as the posting query added up per interval", () => {
    expect(periodQuery({ accounts: expensesOnly, interval: "month" })).toEqual({
      ...postingQuery({ accounts: expensesOnly }),
      interval: "month",
    });
  });

  it("lists the periods of a built period query", async () => {
    const { tables, services, show } = await inputsOf(
      "2024-01-01 Lunch\n  Expenses:Food  10 USD\n  Assets:Cash\n\n2024-01-20 Dinner\n  Expenses:Food  15 USD\n  Assets:Cash\n\n2024-02-03 Lunch\n  Expenses:Food  5 USD\n  Assets:Cash\n",
    );
    const periods = createRegister(tables, services).periods(
      periodQuery({ accounts: expensesOnly, interval: "month" }),
    );
    expect(
      periods.map((period) => [period.begin, period.account, period.amounts.map(show)]),
    ).toEqual([
      [{ year: 2024, month: 1, day: 1 }, "Expenses:Food", ["25 USD"]],
      [{ year: 2024, month: 2, day: 1 }, "Expenses:Food", ["5 USD"]],
    ]);
  });
});

describe("createRegister", () => {
  it("returns the same rows as listRegister", async () => {
    const { tables, services, show } = await inputsOf(
      "2024-01-01 Lunch\n  Expenses:Food  10 USD\n  Assets:Cash\n",
    );
    const fromService: readonly RegisterPosting[] = createRegister(tables, services).postings(
      postingQuery({ accounts: expensesOnly }),
    );
    expect(fromService).toEqual(
      listRegister(tables, services, postingQuery({ accounts: expensesOnly })),
    );
    expect(
      fromService.map((row) => [
        row.posting.account,
        show(singleAmountOf(row)),
        row.total.map(show),
      ]),
    ).toEqual([["Expenses:Food", "10 USD", ["10 USD"]]]);
  });
});

import { definePlugin, journalTablesKey } from "@ledgerlib/core";
import type { Plugin } from "@ledgerlib/core";
import { createAccountMatcher, createPayeeMatcher } from "../account-pattern/account-pattern.js";
import { commodityStylesKey } from "../commodities/commodities.js";
import { formatDate } from "../calendar-date/format-date.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { accountTreeKey } from "../accounts/accounts.js";
import { balancedAmountsKey } from "../balancing/balancing.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { measuredCommodities, nonZeroByCommodity } from "../commodity-totals/commodity-totals.js";
import { splitFilterArgs } from "../report-args/filter-args.js";
import { splitPayeePatterns } from "../report-args/payee-patterns.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { parseSortKeys } from "../report-sort/sort-keys.js";
import {
  splitValuationRequest,
  valuedReportBasis,
  valueShownTotals,
} from "../valuation/valuation.js";
import type { ValuationRequest } from "../valuation/valuation.js";
import { balanceRows } from "./balance-rows.js";
import { renderBalance } from "./render.js";
import { balanceFoldsKey, createBalanceFolds } from "./balance-folds.js";
import { everyAccount, foldBalances, summariseFoldedBalances } from "./summarise.js";
import type { BalanceQuery, BalanceSortKey, TotalsView } from "./summarise.js";

export { renderBalance } from "./render.js";
export { summariseBalances, balanceQuery } from "./summarise.js";
export type { AccountBalance, BalanceQuery, BalanceSortKey, BalanceSummary } from "./summarise.js";
export type { AccountReportRow, TotalReportRow } from "./balance-rows.js";

const sortKeys: readonly BalanceSortKey[] = ["total", "account"];

/**
 * Takes `--flat` out of the words before `--`, which ledger reads however many times it is given. It runs once the
 * filter flags have taken their values, so a `--flat` after `-S` stays the sort's and gets the sort's message.
 */
function splitFlatFlag(args: readonly string[]): {
  readonly flat: boolean;
  readonly rest: readonly string[];
} {
  const stop = args.indexOf("--");
  const options = stop === -1 ? args : args.slice(0, stop);
  const after = stop === -1 ? [] : args.slice(stop);
  const rest = options.filter((arg) => arg !== "--flat");
  return { flat: rest.length < options.length, rest: [...rest, ...after] };
}

/**
 * What names a balance fold: the query's period, payee patterns as written and measure, which pick
 * the postings and what each adds. Account patterns, depth, sort and a flat list are applied after the fold, and
 * valuation to the totals it rolls up, so they are no part of it.
 */
function selectionOf(query: BalanceQuery, payees: readonly string[]): string {
  const { begin, end } = query.selection.span;
  return JSON.stringify([
    begin === undefined ? null : formatDate(begin),
    end === undefined ? null : formatDate(end),
    payees,
    query.measure,
  ]);
}

function readBalanceArgs(args: readonly string[]): {
  readonly query: BalanceQuery;
  readonly selection: string;
  readonly valuation: ValuationRequest | undefined;
} {
  const { filters, rest: unfiltered } = splitFilterArgs(args);
  const { flat, rest } = splitFlatFlag(unfiltered);
  if (filters.interval !== undefined) {
    throw new ReportArgsError(
      "The balance report has no intervals, as in ledger, which ignores one. Use the register with the interval to see totals by period.",
    );
  }
  if (flat && filters.depth !== undefined) {
    throw new ReportArgsError(
      'The balance report takes "--flat" or "--depth", not both: ledger then hides the accounts deeper than the depth rather than folding them, so the lines no longer add up to the total. Remove one of them.',
    );
  }
  const { valuation, basis, rest: patterns } = splitValuationRequest(rest);
  const { accounts, payees } = splitPayeePatterns(patterns);
  const query: BalanceQuery = {
    selection: {
      span: filters.span,
      accounts: createAccountMatcher(accounts),
      payees: createPayeeMatcher(payees),
    },
    depth: filters.depth,
    sort: filters.sort === undefined ? [] : parseSortKeys(filters.sort, sortKeys, "balance report"),
    measure: basis ? "basis" : "amount",
    flat,
  };
  return { query, selection: selectionOf(query, payees), valuation };
}

export const balancePlugin: Plugin = definePlugin({
  name: "balance",
  requires: ["balancing", "accounts", "journal-references", "prices", "commodities"],
  // Nothing is folded here: each journal's folds are worked out by the requests that need them.
  annotate: ({ provide }) => {
    provide(balanceFoldsKey, createBalanceFolds());
  },
  reports: {
    balance: ({ use, args, decimalsMax }) => {
      const { query, selection, valuation } = readBalanceArgs(args);
      const tables = use(journalTablesKey);
      const folds = use(balanceFoldsKey);
      const services = {
        tree: use(accountTreeKey),
        balanced: use(balancedAmountsKey),
        postings: use(journalReferencesKey),
      };
      const { fold, commodities } = folds.answer({
        selection,
        measure: query.measure,
        matching: () => foldBalances(tables, services, query.selection, query.measure),
        whole: () =>
          foldBalances(
            tables,
            services,
            { ...query.selection, accounts: everyAccount },
            query.measure,
          ),
        commodities: () => measuredCommodities(tables, services.balanced, query.measure),
      });
      // A weight or a fixed price can be in a commodity no posting amount is written in.
      const { decimalMark } = tables.numberFormat;
      const postedStyles = withDefaultStyles(use(commodityStylesKey), commodities, decimalMark);
      const summarise = (view: TotalsView) =>
        summariseFoldedBalances(services.tree, fold, query, view);
      if (valuation === undefined) {
        const summary = summarise(nonZeroByCommodity);
        return {
          text: renderBalance(summary, postedStyles, decimalMark),
          rows: balanceRows(summary, postedStyles, decimalsMax),
        };
      }
      const { table, styles } = valuedReportBasis(postedStyles, { use });
      const summary = summarise((totals) =>
        valueShownTotals(totals.values(), valuation.mode, valuation.now, table, styles),
      );
      return {
        text: renderBalance(summary, styles, decimalMark),
        rows: balanceRows(summary, styles, decimalsMax),
      };
    },
  },
});

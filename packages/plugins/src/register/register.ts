import { definePlugin, journalTablesKey } from "@ledgerlib/core";
import type {
  CommodityStyle,
  DecimalMark,
  Plugin,
  ReportContext,
  ReportOutput,
  ReportPage,
} from "@ledgerlib/core";
import { commodityStylesKey } from "../commodities/commodities.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { createAccountMatcher, createPayeeMatcher } from "../account-pattern/account-pattern.js";
import { accountTreeKey } from "../accounts/accounts.js";
import { balancedAmountsKey } from "../balancing/balancing.js";
import { journalReferencesKey } from "../journal-references/journal-references-service.js";
import { measuredCommodities } from "../commodity-totals/commodity-totals.js";
import type { PostingMeasure } from "../commodity-totals/commodity-totals.js";
import { splitFilterArgs } from "../report-args/filter-args.js";
import { splitPayeePatterns } from "../report-args/payee-patterns.js";
import type { ReportSelection } from "../report-selection/report-selection.js";
import { parseSortKeys } from "../report-sort/sort-keys.js";
import { transactionUuidsKey } from "../uuid/uuid-service.js";
import type { ReportServices } from "../resolved-account/resolved-account.js";
import { splitValuationRequest, valuedReportBasis } from "../valuation/valuation.js";
import type { ValuationRequest } from "../valuation/valuation.js";
import { pageSpanOf } from "../report-rows/report-page.js";
import type { MeasuredTotal } from "../commodity-totals/commodity-totals.js";
import {
  createRegister,
  listUnvaluedRegister,
  periodSource,
  postingSource,
  registerKey,
  withAmounts,
  withPeriodTotal,
  withPostingTotal,
} from "./register-service.js";
import type {
  PeriodGroup,
  PeriodQuery,
  PeriodSortKey,
  PostingQuery,
  PostingSortKey,
  RegisterPeriod,
  RegisterPosting,
  RegisterSource,
  RowGroup,
} from "./register-service.js";
import {
  buildRegisterIndex,
  createRegisterPages,
  registerIndexKey,
  registerPageRows,
  registerPagesKey,
} from "./register-pages.js";
import type { RegisterPageRows } from "./register-pages.js";
import { periodOutput, postingOutput } from "./register-rows.js";
import { valuePeriodRows, valueRegisterRows } from "./value-rows.js";

export {
  periodQuery,
  postingQuery,
  listPeriods,
  listRegister,
  registerKey,
} from "./register-service.js";
export type {
  PeriodQuery,
  RegisterPeriod,
  PeriodSortKey,
  PostingQuery,
  PostingSortKey,
  Register,
  RegisterPosting,
} from "./register-service.js";
export type { PeriodReportRow, PostingReportRow } from "./register-rows.js";

const postingSortKeys: readonly PostingSortKey[] = ["date", "amount", "payee", "account"];
const periodSortKeys: readonly PeriodSortKey[] = ["amount", "account"];

type RegisterArgs = {
  readonly selection: ReportSelection;
  readonly depth: number | undefined;
  readonly sort: string | undefined;
  readonly interval: PeriodQuery["interval"] | undefined;
  readonly valuation: ValuationRequest | undefined;
  readonly measure: PostingMeasure;
};

function readRegisterArgs(args: readonly string[]): RegisterArgs {
  const { filters, rest } = splitFilterArgs(args);
  const { valuation, basis, rest: patterns } = splitValuationRequest(rest);
  const { accounts, payees } = splitPayeePatterns(patterns);
  return {
    selection: {
      span: filters.span,
      accounts: createAccountMatcher(accounts),
      payees: createPayeeMatcher(payees),
    },
    depth: filters.depth,
    sort: filters.sort,
    interval: filters.interval,
    valuation,
    measure: basis ? "basis" : "amount",
  };
}

// A weight or a fixed price can be in a commodity no posting amount is written in.
function postedStyles(
  { use, page }: ReportContext,
  measure: PostingMeasure,
): ReadonlyMap<string, CommodityStyle> {
  const work = () => measuredCommodities(use(journalTablesKey), use(balancedAmountsKey), measure);
  // A page reads the commodities kept for the run, as its index is; a whole register works them out as before.
  const commodities =
    page === undefined ? work() : use(registerPagesKey).commoditiesFor(measure, work);
  return withDefaultStyles(
    use(commodityStylesKey),
    commodities,
    use(journalTablesKey).numberFormat.decimalMark,
  );
}

/** The journal's decimal mark, which an amount without a commodity prints in. */
function markOf({ use }: ReportContext): DecimalMark {
  return use(journalTablesKey).numberFormat.decimalMark;
}

const noUuid = (): undefined => undefined;

// The plugin services the register plugin service is built from, which the report reads as well.
function reportServices({ use }: ReportContext): ReportServices {
  return {
    tree: use(accountTreeKey),
    balanced: use(balancedAmountsKey),
    postings: use(journalReferencesKey),
  };
}

const noTotals: ReadonlyMap<string, MeasuredTotal> = new Map();

/**
 * A page of a register, from the index the register keeps for its request, built by this request
 * when none is kept: the index's row count, the page's rows and the row before them.
 */
function pageOf<Row extends { readonly measuredAmounts: readonly MeasuredTotal[] }, Shown>(
  context: ReportContext,
  page: ReportPage,
  source: () => RegisterSource<Row>,
  finish: (row: Row, totals: ReadonlyMap<string, MeasuredTotal>) => Shown | undefined,
): RegisterPageRows<Shown> & { readonly rowCount: number } {
  const shows = (row: Row): boolean => finish(row, noTotals) !== undefined;
  const made = (row: Row, totals: ReadonlyMap<string, MeasuredTotal>): Shown => {
    const shown = finish(row, totals);
    if (shown === undefined) {
      throw new Error("A register row the index counts as shown is not shown.");
    }
    return shown;
  };
  const index = context
    .use(registerPagesKey)
    .indexFor(registerIndexKey(context.args, context.decimalsMax), () =>
      buildRegisterIndex(source(), shows),
    );
  const { start, end } = pageSpanOf(index.rowCount, page);
  return { ...registerPageRows(index, start, end, shows, made), rowCount: index.rowCount };
}

function postingRegister(context: ReportContext, args: RegisterArgs): ReportOutput {
  const query: PostingQuery = {
    selection: args.selection,
    depth: args.depth,
    sort: args.sort === undefined ? [] : parseSortKeys(args.sort, postingSortKeys, "register"),
    measure: args.measure,
  };
  const styles = postedStyles(context, args.measure);
  // A uuid is read only when the uuid plugin is loaded; otherwise every row's uuid is null.
  const uuidOf = context.useIfProvided(transactionUuidsKey)?.uuidOf ?? noUuid;
  const { page } = context;
  if (page !== undefined) {
    const source = () =>
      postingSource(context.use(journalTablesKey), reportServices(context), query, "places");
    if (args.valuation === undefined) {
      // Without valuation a row whose amounts cancel to nothing is not shown, as `withAmounts` leaves it out.
      const paged = pageOf(context, page, source, (group: RowGroup, totals) =>
        group.amounts.length > 0 ? withPostingTotal(group, totals, false) : undefined,
      );
      return pagedOutput(
        postingOutput(
          paged.rows,
          styles,
          markOf(context),
          uuidOf,
          context.decimalsMax,
          paged.before,
        ),
        paged.rowCount,
      );
    }
    const valuation = args.valuation;
    const { table, styles: valuedStyles } = valuedReportBasis(styles, context);
    const paged = pageOf(
      context,
      page,
      source,
      (group: RowGroup, totals): RegisterPosting | undefined =>
        valueRegisterRows(
          [withPostingTotal(group, totals, true)],
          valuation.mode,
          table,
          valuedStyles,
        )[0],
    );
    return pagedOutput(
      postingOutput(
        paged.rows,
        valuedStyles,
        markOf(context),
        uuidOf,
        context.decimalsMax,
        paged.before,
      ),
      paged.rowCount,
    );
  }
  if (args.valuation === undefined) {
    const rows = listUnvaluedRegister(
      context.use(journalTablesKey),
      reportServices(context),
      query,
    );
    return postingOutput(withAmounts(rows), styles, markOf(context), uuidOf, context.decimalsMax);
  }
  const rows = context.use(registerKey).postings(query);
  const { table, styles: valuedStyles } = valuedReportBasis(styles, context);
  const valued = valueRegisterRows(rows, args.valuation.mode, table, valuedStyles);
  return postingOutput(valued, valuedStyles, markOf(context), uuidOf, context.decimalsMax);
}

function periodRegister(
  context: ReportContext,
  args: RegisterArgs,
  interval: PeriodQuery["interval"],
): ReportOutput {
  const query: PeriodQuery = {
    selection: args.selection,
    depth: args.depth,
    sort:
      args.sort === undefined ? [] : parseSortKeys(args.sort, periodSortKeys, "register by period"),
    measure: args.measure,
    interval,
  };
  const styles = postedStyles(context, args.measure);
  const { page } = context;
  if (page !== undefined) {
    const source = () =>
      periodSource(context.use(journalTablesKey), reportServices(context), query, "places");
    if (args.valuation === undefined) {
      const paged = pageOf(context, page, source, (row: PeriodGroup, totals) =>
        row.amounts.length > 0 ? withPeriodTotal(row, totals) : undefined,
      );
      return pagedOutput(
        periodOutput(paged.rows, styles, markOf(context), context.decimalsMax, paged.before),
        paged.rowCount,
      );
    }
    const valuation = args.valuation;
    const { table, styles: valuedStyles } = valuedReportBasis(styles, context);
    const paged = pageOf(
      context,
      page,
      source,
      (row: PeriodGroup, totals): RegisterPeriod | undefined =>
        valuePeriodRows([withPeriodTotal(row, totals)], valuation.mode, table, valuedStyles)[0],
    );
    return pagedOutput(
      periodOutput(paged.rows, valuedStyles, markOf(context), context.decimalsMax, paged.before),
      paged.rowCount,
    );
  }
  const rows = context.use(registerKey).periods(query);
  if (args.valuation === undefined) {
    return periodOutput(withAmounts(rows), styles, markOf(context), context.decimalsMax);
  }
  const { table, styles: valuedStyles } = valuedReportBasis(styles, context);
  return periodOutput(
    valuePeriodRows(rows, args.valuation.mode, table, valuedStyles),
    valuedStyles,
    markOf(context),
    context.decimalsMax,
  );
}

/** A page's text and rows, with the row count of the whole register. */
function pagedOutput(output: ReportOutput, rowCount: number): ReportOutput {
  return { ...output, rowCount };
}

export const registerPlugin: Plugin = definePlugin({
  name: "register",
  requires: ["balancing", "accounts", "journal-references", "prices", "commodities"],
  annotate: (context) => {
    context.provide(
      registerKey,
      createRegister(context.use(journalTablesKey), {
        tree: context.use(accountTreeKey),
        balanced: context.use(balancedAmountsKey),
        postings: context.use(journalReferencesKey),
      }),
    );
    // Nothing is indexed here: a register's first page for each request builds its index, kept for the run.
    context.provide(registerPagesKey, createRegisterPages());
  },
  reports: {
    register: (context) => {
      const args = readRegisterArgs(context.args);
      return args.interval === undefined
        ? postingRegister(context, args)
        : periodRegister(context, args, args.interval);
    },
  },
});

// The API the host hands a plugin factory: the core's runtime exports a plugin may use, the core's
// columns and the built-in plugins' keys and helpers, and the core's version. A plugin imported
// from a config file takes all of these from here, never from a copy of its own, so it shares
// the host's keys, views and brands wherever it is installed. What only a program embedding the
// host needs is left out: building a host or a config, reading one plugin's options without a
// host, the errors a host throws, and the built-in plugins themselves.
import {
  coreVersion,
  defineColumn,
  defineOptions,
  definePlugin,
  defineService,
  frontmatterKey,
  isLedgerlibLine,
  journalTablesKey,
  ledgerlibPrefix,
  locate,
  numberMarksOf,
  parse,
  parseAmount,
  parseAmountStyle,
  parseCalendarDate,
  parseClockTime,
  parseParts,
  periodicTransactionsOf,
  readFrontmatter,
  readIncludeLines,
} from "@ledgerlib/core";
import * as columns from "@ledgerlib/core/columns";
import type { Columns } from "@ledgerlib/core/columns";
import { AccountPatternError } from "./account-pattern/account-pattern.js";
import { addAmounts, compareAmounts, negateAmount } from "./amount/amount-arithmetic.js";
import { formatAmount } from "./amount/format-amount.js";
import { accountTreeKey } from "./accounts/accounts.js";
import { balanceQuery, summariseBalances } from "./balance/balance.js";
import { balancedAmountsKey, filledAmountsKey } from "./balancing/balancing.js";
import { commodityDeclarationsKey, commodityStylesKey } from "./commodities/commodities.js";
import { formatJournal } from "./format/format-journal.js";
import { formatStyleKey } from "./format/format-style.js";
import { readFormatStyle } from "./format/format.js";
import { instrumentsKey, statementOf } from "./instruments/instruments.js";
import { journalReferencesKey } from "./journal-references/journal-references-service.js";
import { lotsKey } from "./lots/lots.js";
import { priceOptionsKey } from "./prices/price-options.js";
import { priceTableKey } from "./prices/price-table.js";
import { periodQuery, postingQuery, registerKey } from "./register/register.js";
import { ReportArgsError } from "./report-args/report-args-error.js";
import { ReportTooLongError } from "./report-args/report-too-long-error.js";
import { tagsKey } from "./tags/tags.js";
import { assignUuids } from "./uuid/assign-uuids.js";
import { transactionUuidsKey } from "./uuid/uuid.js";

/**
 * The type of the API a plugin factory takes. A plugin package names it with `import type`, which
 * leaves no import at run time: `export default (ledgerlib: Ledgerlib) => ...`. The API also
 * carries `columns`, the tables' layout, which this type leaves out because that layout may change
 * in any release: a plugin that reads it adds `{ readonly columns: Columns }`, with `Columns` from
 * `@ledgerlib/core/columns`.
 */
export type Ledgerlib = {
  readonly defineColumn: typeof defineColumn;
  readonly defineOptions: typeof defineOptions;
  readonly definePlugin: typeof definePlugin;
  readonly defineService: typeof defineService;
  readonly frontmatterKey: typeof frontmatterKey;
  readonly isLedgerlibLine: typeof isLedgerlibLine;
  readonly journalTablesKey: typeof journalTablesKey;
  readonly ledgerlibPrefix: typeof ledgerlibPrefix;
  readonly locate: typeof locate;
  readonly numberMarksOf: typeof numberMarksOf;
  readonly parse: typeof parse;
  readonly parseAmount: typeof parseAmount;
  readonly parseAmountStyle: typeof parseAmountStyle;
  readonly parseCalendarDate: typeof parseCalendarDate;
  readonly parseClockTime: typeof parseClockTime;
  readonly parseParts: typeof parseParts;
  readonly periodicTransactionsOf: typeof periodicTransactionsOf;
  readonly readFrontmatter: typeof readFrontmatter;
  readonly readIncludeLines: typeof readIncludeLines;
  /** The built-in plugins' keys and helpers, as `@ledgerlib/plugins` exports them. */
  readonly plugins: {
    readonly AccountPatternError: typeof AccountPatternError;
    readonly ReportArgsError: typeof ReportArgsError;
    readonly ReportTooLongError: typeof ReportTooLongError;
    readonly accountTreeKey: typeof accountTreeKey;
    readonly addAmounts: typeof addAmounts;
    readonly assignUuids: typeof assignUuids;
    readonly balanceQuery: typeof balanceQuery;
    readonly balancedAmountsKey: typeof balancedAmountsKey;
    readonly commodityDeclarationsKey: typeof commodityDeclarationsKey;
    readonly commodityStylesKey: typeof commodityStylesKey;
    readonly compareAmounts: typeof compareAmounts;
    readonly filledAmountsKey: typeof filledAmountsKey;
    readonly formatAmount: typeof formatAmount;
    readonly formatJournal: typeof formatJournal;
    readonly formatStyleKey: typeof formatStyleKey;
    readonly instrumentsKey: typeof instrumentsKey;
    readonly journalReferencesKey: typeof journalReferencesKey;
    readonly lotsKey: typeof lotsKey;
    readonly negateAmount: typeof negateAmount;
    readonly periodQuery: typeof periodQuery;
    readonly postingQuery: typeof postingQuery;
    readonly priceOptionsKey: typeof priceOptionsKey;
    readonly priceTableKey: typeof priceTableKey;
    readonly readFormatStyle: typeof readFormatStyle;
    readonly registerKey: typeof registerKey;
    readonly statementOf: typeof statementOf;
    readonly summariseBalances: typeof summariseBalances;
    readonly tagsKey: typeof tagsKey;
    readonly transactionUuidsKey: typeof transactionUuidsKey;
  };
  /** The version of the host's @ledgerlib/core, or "source" when it runs from its sources. */
  readonly version: string;
};

/**
 * The API as built, typed by what it holds. `ledgerlib` gives it the `Ledgerlib` type, and a
 * type-level test holds that type equal to this object without its columns, so neither can gain
 * a member the other lacks.
 */
export const api = Object.freeze({
  defineColumn,
  defineOptions,
  definePlugin,
  defineService,
  frontmatterKey,
  isLedgerlibLine,
  journalTablesKey,
  ledgerlibPrefix,
  locate,
  numberMarksOf,
  parse,
  parseAmount,
  parseAmountStyle,
  parseCalendarDate,
  parseClockTime,
  parseParts,
  periodicTransactionsOf,
  readFrontmatter,
  readIncludeLines,
  version: coreVersion,
  columns: Object.freeze({ ...columns }) satisfies Columns,
  plugins: Object.freeze({
    AccountPatternError,
    ReportArgsError,
    ReportTooLongError,
    accountTreeKey,
    addAmounts,
    assignUuids,
    balanceQuery,
    balancedAmountsKey,
    commodityDeclarationsKey,
    commodityStylesKey,
    compareAmounts,
    filledAmountsKey,
    formatAmount,
    formatJournal,
    formatStyleKey,
    instrumentsKey,
    journalReferencesKey,
    lotsKey,
    negateAmount,
    periodQuery,
    postingQuery,
    priceOptionsKey,
    priceTableKey,
    readFormatStyle,
    registerKey,
    statementOf,
    summariseBalances,
    tagsKey,
    transactionUuidsKey,
  }),
});

/**
 * What the host passes a plugin factory, once, when it loads the plugin an import line names. A
 * factory takes everything it uses from here: `ledgerlib.definePlugin`, `ledgerlib.plugins` for
 * the built-in plugins' keys and helpers, and `ledgerlib.columns` for the tables' layout.
 */
export const ledgerlib: Ledgerlib = api;

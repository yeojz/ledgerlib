import { definePlugin, journalTablesKey } from "@ledgerlib/core";
import { commodityStylesKey } from "../commodities/commodities.js";
import type {
  AnnotateContext,
  CalendarDate,
  DecimalMark,
  DirectiveView,
  JournalTables,
  Plugin,
} from "@ledgerlib/core";
import { createAccountMatcher } from "../account-pattern/account-pattern.js";
import { accountTreeKey } from "../accounts/accounts.js";
import { formatDate } from "../calendar-date/format-date.js";
import { compareCodePoints } from "../collation/collation.js";
import { lotsKey } from "../lots/lots-service.js";
import type { Disposal, Lot, Lots } from "../lots/lots-service.js";
import type { PriceTable } from "../prices/price-table.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import {
  splitValuationRequest,
  valueExactAmount,
  valuedReportBasis,
} from "../valuation/valuation.js";
import type { ValuationRequest } from "../valuation/valuation.js";
import type { ExactAmount } from "../rational/rational.js";
import type { InstrumentTerms } from "./instrument-terms.js";
import { instrumentsKey } from "./instruments-service.js";
import type { Placement, PlacementStatement } from "./instruments-service.js";
import { renderInstruments } from "./render.js";
import type { InstrumentsReport } from "./render.js";
import { instrumentsReportRows } from "./instruments-rows.js";
import { transactionUuidsKey } from "../uuid/uuid-service.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import { statementOf } from "./statement.js";
import { readInstrumentTerms } from "./terms.js";

export type {
  Compounding,
  DayCount,
  DiscountTerms,
  Frequency,
  InstrumentKind,
  InstrumentTerms,
  InterestTerms,
  Payout,
  RateStep,
} from "./instrument-terms.js";
export { instrumentsKey } from "./instruments-service.js";
export type { Instruments, Placement, PlacementStatement } from "./instruments-service.js";
export { renderInstruments } from "./render.js";
export { statementOf } from "./statement.js";

type PlacementRule =
  | "placement-after-maturity"
  | "placement-before-rate"
  | "bill-without-cost"
  | "overdrawn";

type PlacementLineIssue = { readonly rule: PlacementRule; readonly message: string };

function overdrawnIssue(lot: Lot): PlacementLineIssue | undefined {
  if (lot.quantity.quantity >= 0n) {
    return undefined;
  }
  return {
    rule: "overdrawn",
    message: `A withdrawal took more ${lot.commodity} out of "${lot.account}" than the account held. Withdraw no more than the account holds, or place the missing amount in it first.`,
  };
}

function afterMaturityIssue(lot: Lot, terms: InstrumentTerms): PlacementLineIssue | undefined {
  if (compareDates(lot.date, terms.maturity) <= 0) {
    return undefined;
  }
  return {
    rule: "placement-after-maturity",
    message: `The ${lot.commodity} placed in "${lot.account}" is dated ${formatDate(lot.date)}, after the account's maturity ${formatDate(terms.maturity)}, so it cannot earn anything. Date it on or before the maturity date, or place it in an account that matures later.`,
  };
}

function beforeRateIssue(lot: Lot, terms: InstrumentTerms): PlacementLineIssue | undefined {
  if (terms.kind === "bill") {
    return undefined;
  }
  const firstStart = terms.rates[0]?.from;
  if (firstStart === undefined || compareDates(lot.date, firstStart) >= 0) {
    return undefined;
  }
  return {
    rule: "placement-before-rate",
    message: `The ${lot.commodity} placed in "${lot.account}" is dated ${formatDate(lot.date)}, before the first rate starts on ${formatDate(firstStart)}, so no rate applies to it. Add a rate that starts on or before ${formatDate(lot.date)}, or write the rate without a date.`,
  };
}

/** A bill's price in its face's commodity, written in the journal's decimal mark. */
const examplePrices: Readonly<Record<DecimalMark, string>> = { ".": "980.00", ",": "980,00" };

function billCostIssue(
  lot: Lot,
  terms: InstrumentTerms,
  decimalMark: DecimalMark,
): PlacementLineIssue | undefined {
  if (terms.kind !== "bill" || lot.basis?.commodity === terms.face.commodity) {
    return undefined;
  }
  return {
    rule: "bill-without-cost",
    message: `The ${lot.commodity} placed in "${lot.account}" on ${formatDate(lot.date)} has no cost in ${terms.face.commodity}, so its discount cannot be worked out. Write the price paid in ${terms.face.commodity}, such as @ ${terms.face.commodity} ${examplePrices[decimalMark]}.`,
  };
}

function issueOf(
  lot: Lot,
  terms: InstrumentTerms,
  decimalMark: DecimalMark,
): PlacementLineIssue | undefined {
  return (
    overdrawnIssue(lot) ??
    afterMaturityIssue(lot, terms) ??
    beforeRateIssue(lot, terms) ??
    billCostIssue(lot, terms, decimalMark)
  );
}

function groupedBy<Key, Item>(
  items: readonly Item[],
  keyOf: (item: Item) => Key,
): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [item]);
    } else {
      group.push(item);
    }
  }
  return groups;
}

type LotsIndex = {
  readonly acquisitionsByAccount: ReadonlyMap<string, readonly Lot[]>;
  /** Keyed by the posting row of the lot's acquiring posting, which is unique only within one journal's tables. */
  readonly disposalsByAcquiringRow: ReadonlyMap<number, readonly Disposal[]>;
};

// Returns at the first posting of tables other than `tables`.
function spansJournals(lots: Lots, tables: JournalTables): boolean {
  for (const lot of lots.acquisitions()) {
    if (lot.acquiredBy.tables !== tables) {
      return true;
    }
  }
  for (const disposal of lots.disposals()) {
    if (disposal.posting.tables !== tables || disposal.lot.acquiredBy.tables !== tables) {
      return true;
    }
  }
  return false;
}

// Rows of two journals collide, so an index keyed by row refuses lots from another journal.
function requireOneJournal(lots: Lots, tables: JournalTables): void {
  if (spansJournals(lots, tables)) {
    throw new Error(
      "The lots service gave instruments lots of more than one journal, whose posting rows would collide.",
    );
  }
}

// Placements and their diagnostics are this journal's, so a declaration must be one of its rows.
function requireOwnDeclaration(
  declaration: DirectiveView | undefined,
  tables: JournalTables,
): void {
  if (declaration !== undefined && declaration.tables !== tables) {
    throw new Error(
      "The account tree gave instruments a declaration of another journal, whose rows would be read as this journal's.",
    );
  }
}

function indexLots(lots: Lots): LotsIndex {
  return {
    acquisitionsByAccount: groupedBy(lots.acquisitions(), (lot) => lot.account),
    disposalsByAcquiringRow: groupedBy(lots.disposals(), (disposal) => disposal.lot.acquiredBy.row),
  };
}

function disposalsOf(lot: Lot, index: LotsIndex): readonly Disposal[] {
  return (index.disposalsByAcquiringRow.get(lot.acquiredBy.row) ?? []).filter(
    (disposal) => disposal.lot.commodity === lot.commodity,
  );
}

function placementsOfAccount(
  context: AnnotateContext,
  index: LotsIndex,
  account: string,
  terms: InstrumentTerms,
): readonly Placement[] {
  const { decimalMark } = context.use(journalTablesKey).numberFormat;
  return (index.acquisitionsByAccount.get(account) ?? []).flatMap((lot) => {
    const issue = issueOf(lot, terms, decimalMark);
    if (issue !== undefined) {
      context.diagnose(issue.rule, lot.acquiredBy, issue.message);
      return [];
    }
    return [{ account, terms, lot, disposals: disposalsOf(lot, index) }];
  });
}

function comparePlacements(left: Placement, right: Placement): number {
  return (
    compareDates(left.terms.maturity, right.terms.maturity) ||
    compareCodePoints(left.account, right.account) ||
    compareDates(left.lot.date, right.lot.date)
  );
}

function placementsOfJournal(context: AnnotateContext): readonly Placement[] {
  const tables = context.use(journalTablesKey);
  // The account tree gives the order diagnostics are reported in; its names are the declared names.
  const readings = context
    .use(accountTreeKey)
    .walk()
    .flatMap((treeAccount) => {
      const declaration = treeAccount.declaration;
      requireOwnDeclaration(declaration, tables);
      const reading =
        declaration === undefined
          ? undefined
          : readInstrumentTerms(treeAccount.fullName, declaration);
      return reading === undefined ? [] : [{ account: treeAccount.fullName, reading }];
    });
  // Lots are asked for only the accounts with terms, so a journal with none books no lots here.
  const instrumentAccounts = readings
    .filter(({ reading }) => reading.terms !== undefined)
    .map(({ account }) => account);
  let index: LotsIndex | undefined;
  if (instrumentAccounts.length > 0) {
    const lots = context.use(lotsKey).forAccounts(instrumentAccounts);
    requireOneJournal(lots, tables);
    index = indexLots(lots);
  }
  // Each account's reading issues, then its placements' issues, in the tree's order.
  const placements = readings.flatMap(({ account, reading }) => {
    for (const issue of reading.issues) {
      context.diagnose(issue.rule, issue.span, issue.message);
    }
    return reading.terms === undefined || index === undefined
      ? []
      : placementsOfAccount(context, index, account, reading.terms);
  });
  // Array sorts are stable, so equal keys stay in journal order.
  return placements.toSorted(comparePlacements);
}

function fixationOf(lot: Lot, amount: ExactAmount): Lot["price"] {
  return lot.price?.fixated === true && amount.commodity === lot.commodity ? lot.price : undefined;
}

function valuedStatement(
  statement: PlacementStatement,
  valuation: ValuationRequest,
  table: PriceTable,
): PlacementStatement {
  const valued = (amount: ExactAmount): ExactAmount =>
    valueExactAmount(
      amount,
      fixationOf(statement.placement.lot, amount),
      valuation.mode,
      valuation.now,
      table,
    );
  return {
    ...statement,
    principal: valued(statement.principal),
    accrued: valued(statement.accrued),
    value: valued(statement.value),
    maturityValue: valued(statement.maturityValue),
    earned: valued(statement.earned),
  };
}

function readReportArgs(args: readonly string[]): {
  readonly asOf: CalendarDate;
  readonly valuation: ValuationRequest | undefined;
  readonly patterns: readonly string[];
} {
  const { valuation, basis, now, rest } = splitValuationRequest(args);
  if (basis) {
    throw new ReportArgsError(
      '"-B" does not apply to instruments, which report accrued interest and not weights. Remove -B; -V or -X value the amounts shown.',
    );
  }
  if (now === undefined) {
    throw new ReportArgsError(
      'The instruments report needs the date to report at. Add --now with a date, such as "--now 2024-01-15".',
    );
  }
  return { asOf: now.date, valuation, patterns: rest };
}

const noUuid = (): undefined => undefined;

export const instrumentsPlugin: Plugin = definePlugin({
  name: "instruments",
  requires: ["accounts", "balancing", "lots", "prices", "commodities"],
  rules: {
    "unknown-kind": {
      description: "An account tags instrument with a kind that is not deposit, bill or bond.",
      severity: "warning",
    },
    "invalid-terms": {
      description:
        "An instrument account leaves out a term it needs or gives one a value that cannot be read.",
      severity: "warning",
    },
    "placement-after-maturity": {
      description: "A lot is dated after the maturity of the instrument account it is placed in.",
      severity: "warning",
    },
    "placement-before-rate": {
      description:
        "A lot is dated before the first dated rate of the instrument account it is placed in.",
      severity: "warning",
    },
    "bill-without-cost": {
      description: "A bill is placed without a cost in the commodity of its face value.",
      severity: "warning",
    },
    overdrawn: {
      description: "A withdrawal takes more out of an instrument account than it held.",
      severity: "warning",
    },
  },
  annotate: (context) => {
    const placements = placementsOfJournal(context);
    context.provide(instrumentsKey, { placements: () => placements });
  },
  reports: {
    instruments: ({ use, useIfProvided, args, decimalsMax }) => {
      const { asOf, valuation, patterns } = readReportArgs(args);
      const matches = createAccountMatcher(patterns);
      const statements = use(instrumentsKey)
        .placements()
        .filter(
          (placement) => matches(placement.account) && compareDates(placement.lot.date, asOf) <= 0,
        )
        .map((placement) => statementOf(placement, asOf));
      const postedStyles = use(commodityStylesKey);
      const { decimalMark } = use(journalTablesKey).numberFormat;
      // A uuid is read only when the uuid plugin is loaded; otherwise every row's uuid is null.
      const uuidOf = useIfProvided(transactionUuidsKey)?.uuidOf ?? noUuid;
      const output = (report: InstrumentsReport, styles: typeof postedStyles) => ({
        text: renderInstruments(report, styles, decimalMark),
        rows: instrumentsReportRows(report, styles, decimalMark, uuidOf, decimalsMax),
      });
      if (valuation === undefined) {
        return output({ asOf, statements }, postedStyles);
      }
      const { table, styles } = valuedReportBasis(postedStyles, { use });
      return output(
        {
          asOf,
          statements: statements.map((statement) => valuedStatement(statement, valuation, table)),
        },
        styles,
      );
    },
  },
});

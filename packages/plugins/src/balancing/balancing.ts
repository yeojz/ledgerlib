import type {
  Amount,
  AnnotateContext,
  AnnotationReader,
  CommodityStyle,
  DecimalMark,
  Plugin,
  PostingView,
  JournalTables,
  PeriodicPostingView,
  PeriodicTransactionView,
  ServiceKey,
  TransactionView,
  ValidateContext,
} from "@ledgerlib/core";
import {
  defineService,
  defineColumn,
  definePlugin,
  journalTablesKey,
  periodicTransactionsOf,
} from "@ledgerlib/core";
import { columnsOf, viewsOf } from "@ledgerlib/core/columns";
import { negateAmount } from "../amount/amount-arithmetic.js";
import { formatAmount } from "../amount/format-amount.js";
import { commodityStylesKey } from "../commodities/commodities.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { weightOf } from "../posting-weight/posting-weight.js";
import { balanceOf, periodicBalanceOf } from "./transaction-balance.js";
import type { TransactionBalance } from "./transaction-balance.js";

/**
 * A transaction posting's filled amounts are read through `annotation` at its view's row; a
 * periodic posting's, whose table takes no plugin columns, are worked out by the
 * plugin service from its own periodic transaction the first time one of its postings is read.
 */
export type BalancedAmounts = {
  /** A written amount as one element; an elided amount as its filled amounts; [] when nothing could be filled. */
  readonly amountsOf: (posting: PostingView | PeriodicPostingView) => readonly Amount[];
  /** A written amount's weight as one element; an elided amount as its filled amounts; [] when nothing could be filled. */
  readonly weightsOf: (posting: PostingView | PeriodicPostingView) => readonly Amount[];
};

export const filledAmountsKey = defineColumn("posting")<readonly Amount[]>(
  "balancing/filled-amounts",
);

export const balancedAmountsKey: ServiceKey<BalancedAmounts> = defineService("balanced-amounts");

function nonZeroSums(balance: TransactionBalance): readonly Amount[] {
  return balance.sums.filter((sum) => sum.quantity !== 0n);
}

// Ledger fills a posting elided against a lot price without a cost with the annotated
// commodity itself, which ledgerlib cannot represent, so it refuses rather than read the
// journal differently.
function fillElidedPosting(
  context: AnnotateContext,
  transaction: TransactionView,
  balance: TransactionBalance,
): void {
  const [first, second] = balance.elided;
  if (first === undefined || second !== undefined || balance.lotWithoutCost) {
    return;
  }
  const posting = transaction.postings[first];
  if (posting !== undefined) {
    context.annotate(posting, filledAmountsKey, nonZeroSums(balance).map(negateAmount));
  }
}

const noFill: readonly Amount[] = Object.freeze([]);

/**
 * The fills of periodic transactions, kept by the tables they belong to and then by periodic
 * row, so a periodic posting never meets a transaction posting of the same row number, nor a
 * periodic posting of another journal of the set. Ledger fills them as a transaction's. Only
 * a periodic transaction's one elided posting asks, since a written posting answers with its
 * own amount, so the fill is the entry's.
 */
function createPeriodicFills(): (posting: PeriodicPostingView) => readonly Amount[] {
  const byTables = new WeakMap<JournalTables, Map<number, readonly Amount[]>>();
  return (posting) => {
    const { tables, row } = posting;
    const columns = columnsOf(tables);
    const periodic = columns.periodicPostings.transaction[row] ?? 0;
    let fills = byTables.get(tables);
    if (fills === undefined) {
      fills = new Map();
      byTables.set(tables, fills);
    }
    let fill = fills.get(periodic);
    if (fill === undefined) {
      const balance = periodicBalanceOf(tables, periodic);
      const [first, second] = balance.elided;
      fill =
        first === undefined || second !== undefined || balance.lotWithoutCost
          ? noFill
          : nonZeroSums(balance).map(negateAmount);
      fills.set(periodic, fill);
    }
    return fill;
  };
}

function createBalancedAmounts(reader: AnnotationReader): BalancedAmounts {
  const periodicFillOf = createPeriodicFills();
  const filledOf = (posting: PostingView | PeriodicPostingView): readonly Amount[] =>
    posting.table === "periodic-posting"
      ? periodicFillOf(posting)
      : (reader.annotation(posting, filledAmountsKey) ?? []);
  return {
    amountsOf: (posting) => {
      if (posting.amount !== undefined) {
        return [posting.amount.value];
      }
      return filledOf(posting);
    },
    weightsOf: (posting) => {
      const weight = weightOf(posting);
      if (weight !== undefined) {
        return [weight];
      }
      return filledOf(posting);
    },
  };
}

function annotate(context: AnnotateContext): void {
  const tables = context.use(journalTablesKey);
  const { count } = columnsOf(tables).transactions;
  const views = viewsOf(tables);
  for (let row = 0; row < count; row += 1) {
    const balance = balanceOf(tables, row);
    if (balance.elided.length > 0) {
      fillElidedPosting(context, views.transaction(row), balance);
    }
  }
  context.provide(balancedAmountsKey, createBalancedAmounts(context));
}

function significantScale(amount: Amount): number {
  let { quantity, scale } = amount;
  while (scale > 0 && quantity % 10n === 0n) {
    quantity /= 10n;
    scale -= 1;
  }
  return scale;
}

/** Each residual's style: the commodity's own, or its default, with places enough to show it exactly. */
function residualStyles(
  residuals: readonly Amount[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): ReadonlyMap<string, CommodityStyle> {
  // A commodity seen only in a cost or lot price sets no style.
  const complete = new Map(
    withDefaultStyles(
      styles,
      residuals.map(({ commodity }) => commodity),
      decimalMark,
    ),
  );
  // The residual is the correction to write, so a style that shows fewer places, such as a
  // declared format, must not round it.
  for (const residual of residuals) {
    const style = complete.get(residual.commodity);
    if (style !== undefined && style.precision < significantScale(residual)) {
      complete.set(residual.commodity, { ...style, precision: significantScale(residual) });
    }
  }
  return complete;
}

function describeResiduals(
  residuals: readonly Amount[],
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): string {
  const complete = residualStyles(residuals, styles, decimalMark);
  // A decimal comma journal's amounts hold commas, so a comma between them would read as one.
  const separator = decimalMark === "," ? "; " : ", ";
  return residuals.map((residual) => formatAmount(residual, complete, decimalMark)).join(separator);
}

/**
 * The commodities of an entry's written amounts that are not zero, a lot price's and a cost's
 * left out, in the order of each one's first written amount, a zero amount included, as ledger
 * 3.4.1 orders them; at most three, enough to tell two from more.
 */
function amountCommodities(entry: BalancedEntry): readonly string[] {
  const counted = new Set<string>();
  for (const posting of entry.postings) {
    const amount = posting.amount?.value;
    if (amount !== undefined && amount.quantity !== 0n) {
      counted.add(amount.commodity);
      if (counted.size > 2) {
        return [...counted];
      }
    }
  }
  const ordered: string[] = [];
  for (const posting of entry.postings) {
    const commodity = posting.amount?.value.commodity;
    if (commodity !== undefined && counted.has(commodity) && !ordered.includes(commodity)) {
      ordered.push(commodity);
    }
  }
  return ordered;
}

/**
 * The two residuals of a remainder ledger 3.4.1 reads as a cost, the positive first. Ledger infers
 * one when no posting holds a cost of its own, the postings' amounts that are not zero are in
 * exactly two commodities, the remainder is in those two, one positive and one negative, and an
 * amount without a commodity, if one of the two, is written first: written second, ledger refuses
 * it. It balances such a transaction by the price the two imply, and ledgerlib does not, so it is
 * an error no config may lower. A periodic transaction is never one: ledger records no
 * cost from it, and budgets it as ledgerlib does.
 */
function impliedCost(
  residuals: readonly Amount[],
  balance: TransactionBalance,
  entryOf: () => BalancedEntry,
): readonly [Amount, Amount] | undefined {
  const [first, second] = residuals;
  if (balance.anyCost || residuals.length !== 2 || first === undefined || second === undefined) {
    return undefined;
  }
  const positive =
    first.quantity > 0n && second.quantity < 0n ? ([first, second] as const) : undefined;
  const pair =
    positive ??
    (first.quantity < 0n && second.quantity > 0n ? ([second, first] as const) : undefined);
  if (pair === undefined) {
    return undefined;
  }
  const commodities = amountCommodities(entryOf());
  return commodities.length === 2 && commodities[1] !== "" ? pair : undefined;
}

/** An entry whose postings must balance: a transaction, or a periodic transaction. */
type BalancedEntry = TransactionView | PeriodicTransactionView;

function postingAt(transaction: BalancedEntry, place: number): BalancedEntry["postings"][number] {
  const posting = transaction.postings[place];
  if (posting === undefined) {
    throw new RangeError(`The transaction has no posting at ${String(place)}`);
  }
  return posting;
}

/** Whether ledger may read a cost the entry does not write: a transaction's, not a periodic one's. */
type EntryKind = "transaction" | "periodic";

function checkBalanced(
  context: ValidateContext,
  viewOf: () => BalancedEntry,
  balance: TransactionBalance,
  styles: ReadonlyMap<string, CommodityStyle>,
  kind: EntryKind,
): void {
  const residuals = nonZeroSums(balance);
  const implied = kind === "transaction" ? impliedCost(residuals, balance, viewOf) : undefined;
  if (implied !== undefined) {
    const [bought, paid] = implied;
    const view = viewOf();
    const { decimalMark } = view.tables.numberFormat;
    const complete = residualStyles(residuals, styles, decimalMark);
    context.diagnose(
      "implied-cost",
      view,
      `The postings are off by ${describeResiduals(residuals, styles, decimalMark)}, which ledger reads as a cost between the two commodities and ledgerlib does not. Write the cost on the posting it belongs to, such as ${formatAmount(bought, complete, decimalMark)} @@ ${formatAmount(negateAmount(paid), complete, decimalMark)}, or change an amount.`,
    );
  } else if (residuals.length > 0) {
    const view = viewOf();
    const residual = describeResiduals(residuals, styles, view.tables.numberFormat.decimalMark);
    context.diagnose(
      "unbalanced",
      view,
      `The postings do not add up to zero; they are off by ${residual}. Change an amount, or leave one posting without an amount so it takes up the difference.`,
    );
  }
}

// Ledger 3.4.1 rejects only some orderings of this situation; the condition here ignores order.
function leavesNothingToFill(balance: TransactionBalance): boolean {
  return (
    balance.sums.length >= 2 &&
    balance.sums.every((sum) => sum.quantity === 0n) &&
    balance.anyZeroWeight
  );
}

// The view is made only for a transaction that is reported, so a journal that balances makes none.
function validateTransaction(
  context: ValidateContext,
  viewOf: () => BalancedEntry,
  balance: TransactionBalance,
  styles: ReadonlyMap<string, CommodityStyle>,
  kind: EntryKind,
): void {
  const [first, second] = balance.elided;
  if (first === undefined) {
    checkBalanced(context, viewOf, balance, styles, kind);
    return;
  }
  if (second !== undefined) {
    context.diagnose(
      "multiple-elided",
      postingAt(viewOf(), second),
      "This posting and an earlier one both leave out their amount. Only one posting in a transaction can do that; write the amount on all but one of them.",
    );
  }
  if (balance.lotWithoutCost) {
    context.diagnose(
      "elided-against-lot-price",
      postingAt(viewOf(), first),
      "This posting leaves out its amount, but another posting has a lot price and no cost. Ledger would fill it with the lot's commodity, which ledgerlib does not support. Write this posting's amount, or add a cost such as @ to the posting with the lot price.",
    );
  } else if (second === undefined && leavesNothingToFill(balance)) {
    context.diagnose(
      "unfillable",
      postingAt(viewOf(), first),
      "This posting leaves out its amount, but the other amounts add up to zero in every commodity and one of them is a zero amount, so there is nothing to fill this posting with. Write the amount on this posting, or remove the zero amount.",
    );
  }
}

// Transactions and periodic transactions are checked together in file order, by tree row, so
// their diagnostics come in the order of the journal.
function validate(context: ValidateContext): void {
  const styles = context.use(commodityStylesKey);
  const tables = context.use(journalTablesKey);
  const { transactions, periodics } = columnsOf(tables);
  const views = viewsOf(tables);
  let periodic = 0;
  const checkPeriodicsBefore = (treeRow: number): void => {
    for (; periodic < periodics.count && (periodics.row[periodic] ?? 0) < treeRow; periodic += 1) {
      const balance = periodicBalanceOf(tables, periodic);
      if (balance.sums.length > 0 || balance.elided.length > 0) {
        const view = periodicTransactionsOf(tables)[periodic];
        if (view !== undefined) {
          validateTransaction(context, () => view, balance, styles, "periodic");
        }
      }
    }
  };
  for (let row = 0; row < transactions.count; row += 1) {
    if (periodic < periodics.count) {
      checkPeriodicsBefore(transactions.row[row] ?? 0);
    }
    const balance = balanceOf(tables, row);
    if (balance.sums.length > 0 || balance.elided.length > 0) {
      validateTransaction(context, () => views.transaction(row), balance, styles, "transaction");
    }
  }
  checkPeriodicsBefore(Infinity);
}

export const balancingPlugin: Plugin = definePlugin({
  name: "balancing",
  requires: ["commodities"],
  rules: {
    "multiple-elided": {
      description: "A transaction leaves out the amount on more than one posting.",
      severity: "error",
    },
    unfillable: {
      description:
        "A transaction leaves out one amount, but the written amounts are zero in more than one commodity.",
      severity: "error",
    },
    "elided-against-lot-price": {
      description:
        "A transaction leaves out an amount while another posting has a lot price and no cost.",
      severity: "error",
      floor: "error",
    },
    unbalanced: {
      description:
        "A transaction has every amount written but does not sum to zero, and ledger refuses it too: its amounts that are not zero are in one commodity or more than two, it is off in one commodity or two of the same sign, a posting has a cost, or an amount without a commodity comes after the other commodity.",
      severity: "error",
    },
    "implied-cost": {
      description:
        "A transaction has every amount written and no cost, its amounts that are not zero are in exactly two commodities, an amount without a commodity only if written first, and it is off in them one each way, which ledger reads as a cost between them and ledgerlib does not.",
      severity: "error",
      floor: "error",
    },
  },
  annotate,
  validate,
});

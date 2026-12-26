import { definePlugin, journalTablesKey } from "@ledgerlib/core";
import type { JournalTables, Plugin } from "@ledgerlib/core";
import {
  NONE,
  POSTING_FLAG,
  amountOfRow,
  columnsOf,
  priceFieldsOfRow,
  pricedCommodityOfRow,
  unpackDate,
} from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { unitCostOf, unitPriceOf } from "../posting-weight/posting-weight.js";
import type { WeighedPosting, UnitPrice } from "../posting-weight/posting-weight.js";
import { priceOptionRules, priceOptions, priceOptionsKey } from "./price-options.js";
import { createPriceTable, priceTableKey, startOfDay } from "./price-table.js";
import type { PriceTable } from "./price-table.js";
import type { Price } from "./price-table.js";

/** The rule for a self-price: the price at amount row `price` is written in the commodity it prices. */
function pricesItself(columns: TableColumns, price: number, commodity: string): boolean {
  return columns.names[columns.amounts.commodity[price] ?? 0] === commodity;
}

/**
 * The commodity the `P` directive at directive row `directive` prices in itself, or undefined
 * when it prices it in another or the directive is not a price, for the hook. It reads only the
 * priced commodity and the price's name, as decoding the whole price to compare two names
 * measured several times the hook's cost on a journal of price lines.
 */
function selfPricedCommodityOf(columns: TableColumns, directive: number): string | undefined {
  const commodity = pricedCommodityOfRow(columns, directive);
  if (commodity === undefined) {
    return undefined;
  }
  const price = columns.directives.price[directive] ?? NONE;
  return pricesItself(columns, price, commodity) ? commodity : undefined;
}

// The self-price test reads the fields already decoded, so the priced commodity is read once.
function priceOfDirective(columns: TableColumns, directive: number): Price | undefined {
  const fields = priceFieldsOfRow(columns, directive);
  if (fields === undefined) {
    return undefined;
  }
  const { date, time, commodity, priceAmountRow } = fields;
  if (pricesItself(columns, priceAmountRow, commodity)) {
    return undefined;
  }
  return {
    commodity,
    moment: { date, time: time ?? startOfDay },
    price: unitPriceOf(amountOfRow(columns, priceAmountRow)),
  };
}

/**
 * The directive rows of a journal's `P` lines in file order, found from the keyword column, so
 * no view is made and none is cached on the journal's tables for the set's life. The keyword's
 * name index is the journal's own, looked up per call.
 */
function priceDirectiveRows(columns: TableColumns): readonly number[] {
  const keyword = columns.names.indexOf("P");
  const rows: number[] = [];
  if (keyword === -1) {
    return rows;
  }
  const { directives } = columns;
  for (let directive = 0; directive < directives.count; directive += 1) {
    if (directives.keyword[directive] === keyword) {
      rows.push(directive);
    }
  }
  return rows;
}

function pushPricesOf(
  columns: TableColumns,
  rows: readonly number[],
  from: number,
  prices: Price[],
): void {
  for (let at = from; at < rows.length; at += 1) {
    const price = priceOfDirective(columns, rows[at] ?? 0);
    if (price !== undefined) {
      prices.push(price);
    }
  }
}

// Observed on ledger 3.4.1: a fixated lot price records nothing, even beside a cost, while a cost
// (fixated or not) records its price; with no cost, a lot price records itself.
function recordedPriceOf(posting: WeighedPosting): UnitPrice | undefined {
  const lotPrice = posting.lot?.price;
  if (lotPrice?.fixated === true) {
    return undefined;
  }
  const cost = unitCostOf(posting);
  if (cost !== undefined) {
    return cost;
  }
  return lotPrice === undefined ? undefined : unitPriceOf(lotPrice.amount.value);
}

/**
 * The fields `recordedPriceOf` reads, built only for a posting that may record a price. A zero
 * quantity is `0n` whether it comes from the double column or from `exactQuantities`, which holds
 * a zero written with more than 15 digits, such as `0.0000000000000000`, so `unitCostOf`'s zero
 * test sees it as today.
 */
function fieldsOfPosting(columns: TableColumns, posting: number): WeighedPosting {
  const { postings } = columns;
  const amount = postings.amount[posting] ?? NONE;
  const lotPrice = postings.lotPrice[posting] ?? NONE;
  const cost = postings.cost[posting] ?? NONE;
  const flags = postings.flags[posting] ?? 0;
  return {
    amount: amount === NONE ? undefined : { value: amountOfRow(columns, amount) },
    lot:
      lotPrice === NONE
        ? undefined
        : { price: { amount: { value: amountOfRow(columns, lotPrice) }, fixated: false } },
    cost:
      cost === NONE
        ? undefined
        : {
            kind: (flags & POSTING_FLAG.costTotal) === 0 ? "unit" : "total",
            amount: { value: amountOfRow(columns, cost) },
            fixated: (flags & POSTING_FLAG.costFixated) !== 0,
          },
  };
}

// The hot pass over transaction rows `from` to `to`. It reads each posting's own amount, cost
// and lot price from the columns, never the whole amounts table, which also holds price
// directives' prices, and skips with flags, row tests and names alone a posting that records
// nothing: one with no amount, an amount in no commodity, a fixated lot price, or neither a cost
// nor a lot price. Only the rest are decoded, into bigint amounts for today's exact helpers. It
// is a function of its own, with no closure, because a closure over a pass's state measured
// several times slower and erratic once warm.
function recordPrices(columns: TableColumns, from: number, to: number, prices: Price[]): void {
  const { names, transactions, postings, amounts } = columns;
  for (let transaction = from; transaction < to; transaction += 1) {
    const last = transactions.postings[transaction + 1] ?? 0;
    let moment: Price["moment"] | undefined;
    for (let posting = transactions.postings[transaction] ?? 0; posting < last; posting += 1) {
      const amount = postings.amount[posting] ?? NONE;
      if (
        amount === NONE ||
        ((postings.flags[posting] ?? 0) & POSTING_FLAG.lotFixated) !== 0 ||
        ((postings.cost[posting] ?? NONE) === NONE && (postings.lotPrice[posting] ?? NONE) === NONE)
      ) {
        continue;
      }
      const commodity = names[amounts.commodity[amount] ?? 0] ?? "";
      if (commodity === "") {
        continue;
      }
      const recorded = recordedPriceOf(fieldsOfPosting(columns, posting));
      // The core refuses a cost or lot price in the posting's own commodity, so the second test
      // holds for every accepted row; it is kept as today's rule.
      if (recorded === undefined || recorded.commodity === commodity) {
        continue;
      }
      moment ??= { date: unpackDate(transactions.date[transaction] ?? 0), time: startOfDay };
      prices.push({ commodity, moment, price: recorded });
    }
  }
}

// Entries are read in line order, which decides ties at one moment. A price directive comes
// before a transaction when its tree row does, as tree rows are source order.
function pricesAndCostsOf(tables: JournalTables, prices: Price[]): void {
  const columns = columnsOf(tables);
  const { transactions, directives } = columns;
  const lines = priceDirectiveRows(columns);
  let next = 0;
  let recorded = 0;
  for (let transaction = 0; transaction < transactions.count; transaction += 1) {
    const at = transactions.row[transaction] ?? 0;
    for (
      let line = lines[next];
      line !== undefined && (directives.row[line] ?? 0) < at;
      line = lines[next]
    ) {
      recordPrices(columns, recorded, transaction, prices);
      recorded = transaction;
      const price = priceOfDirective(columns, line);
      if (price !== undefined) {
        prices.push(price);
      }
      next += 1;
    }
  }
  recordPrices(columns, recorded, transactions.count, prices);
  pushPricesOf(columns, lines, next, prices);
}

/**
 * The prices a journal's table is built from, in the order it is given them: ledger reads a
 * price file before the journal, so the journal's own line wins a tie. A price journal
 * contributes its P lines only: ledger refuses a transaction in a price file. Each journal is
 * read through its own tables, so nothing of one journal's names or rows reaches another's.
 * Exported for prices-views.test.ts, which reads a price table without a run; not from the package.
 */
export function pricesForTable(
  own: JournalTables,
  priceJournals: readonly JournalTables[],
): readonly Price[] {
  const prices: Price[] = [];
  for (const tables of priceJournals) {
    const columns = columnsOf(tables);
    pushPricesOf(columns, priceDirectiveRows(columns), 0, prices);
  }
  pricesAndCostsOf(own, prices);
  return prices;
}

/**
 * A price table built the first time any member is read, and kept. Only valuation reads it and
 * building it gives no diagnostic, so a run whose reports do not value builds none.
 */
function builtOnFirstRead(build: () => PriceTable): PriceTable {
  let built: PriceTable | undefined;
  const table = (): PriceTable => (built ??= build());
  return {
    get commodities() {
      return table().commodities;
    },
    get priceCommodities() {
      return table().priceCommodities;
    },
    latest: (commodity, at) => table().latest(commodity, at),
    convert: (quantity, from, to, at) => table().convert(quantity, from, to, at),
  };
}

// A VALUE tag overrides the prices this plugin provides, so every run that can value loads the tags plugin that refuses it.
export const pricesPlugin: Plugin = definePlugin({
  name: "prices",
  requires: ["tags"],
  directives: {
    P: (directive, context) => {
      const commodity = selfPricedCommodityOf(columnsOf(directive.tables), directive.row);
      if (commodity !== undefined) {
        context.diagnose(
          "self-price",
          directive,
          `A price must be in a different commodity than the one it prices, but "${commodity}" is priced in itself. Write the price in another commodity, or remove the line.`,
        );
      }
    },
  },
  rules: {
    ...priceOptionRules,
    "self-price": {
      description: "A P directive prices a commodity in that same commodity.",
      severity: "error",
    },
  },
  options: priceOptions,
  annotate: ({ use, useIn, provide }) => {
    const priceJournals = use(priceOptionsKey).from.map((name) => useIn(name, journalTablesKey));
    const own = use(journalTablesKey);
    provide(
      priceTableKey,
      builtOnFirstRead(() => createPriceTable(pricesForTable(own, priceJournals))),
    );
  },
});

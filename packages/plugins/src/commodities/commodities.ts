import {
  defineService,
  definePlugin,
  journalTablesKey,
  numberMarksOf,
  parseAmountStyle,
} from "@ledgerlib/core";
import type {
  CommodityStyle,
  DecimalMark,
  DirectiveContext,
  DirectiveLineView,
  DirectiveView,
  JournalTables,
  Plugin,
  ServiceKey,
} from "@ledgerlib/core";
import { AMOUNT_STYLE, NONE, columnsOf } from "@ledgerlib/core/columns";
import type { TableColumns } from "@ledgerlib/core/columns";
import { addsNothing, mergeStyles } from "./infer-commodity-styles.js";
import { commentNote, ledgerArgument } from "../declaration-lines/declaration-lines.js";

export type CommodityDeclarations = {
  /**
   * The first `commodity` directive naming exactly this commodity, as a view of the journal's
   * own tables. A view holds its row, so it names the directive within one run only.
   */
  readonly find: (commodity: string) => DirectiveView | undefined;
};

export const commodityDeclarationsKey: ServiceKey<CommodityDeclarations> =
  defineService("commodity-declarations");

/**
 * The style of each commodity, inferred once per journal from the amounts its postings write,
 * and fixed by the first `format` line declared for it.
 */
export const commodityStylesKey: ServiceKey<ReadonlyMap<string, CommodityStyle>> =
  defineService("commodity-styles");

function formatLines(directive: DirectiveView): readonly DirectiveLineView[] {
  return directive.body.filter((line) => line.keyword === "format");
}

/**
 * What a `format` line under `commodity commodity` declares: a style when it is one amount
 * written in that commodity, which is what both the check and the inference count as valid.
 */
function readFormat(
  argument: string,
  commodity: string,
  decimalMark: DecimalMark,
): CommodityStyle | "not-an-amount" | "other-commodity" {
  const style = parseAmountStyle(argument, decimalMark);
  if (style === undefined) {
    return "not-an-amount";
  }
  return style.commodity === commodity ? style : "other-commodity";
}

/** A thousand with two decimals, written in a journal's marks, for a message's example format. */
const exampleNumbers: Readonly<Record<DecimalMark, string>> = { ".": "1,000.00", ",": "1.000,00" };

function checkFormat(line: DirectiveLineView, commodity: string, context: DirectiveContext): void {
  const { decimalMark } = line.tables.numberFormat;
  const read = readFormat(line.argument, commodity, decimalMark);
  const example = `format ${exampleNumbers[decimalMark]} ${commodity}`;
  if (read === "not-an-amount") {
    context.diagnose(
      "invalid-format",
      line,
      `The format "${line.argument}" is not an amount. Write one amount in ${commodity}, as in "${example}".`,
    );
  } else if (read === "other-commodity") {
    context.diagnose(
      "format-commodity-mismatch",
      line,
      `The format "${line.argument}" is not written in ${commodity}, the commodity this directive declares. Write it in ${commodity}, as in "${example}".`,
    );
  }
}

function declaredStyle(directive: DirectiveView): CommodityStyle | undefined {
  const commodity = directive.argument;
  const { decimalMark } = directive.tables.numberFormat;
  for (const line of formatLines(directive)) {
    const read = readFormat(line.argument, commodity, decimalMark);
    if (typeof read !== "string") {
      return read;
    }
  }
  return undefined;
}

/** What one inference pass keeps, made per call because each journal has its own names. */
type Inference = {
  readonly names: readonly string[];
  /** Every style so far, in first-seen order. */
  readonly styles: Map<string, CommodityStyle>;
  /** Commodities fixed by a format, kept by name because a declared commodity may name no amount. */
  readonly fixed: Set<string>;
  /** The merged style of each name index seen in an amount. */
  readonly slots: (CommodityStyle | undefined)[];
  /** Set for a name index once its commodity is fixed; its slot is never read again. */
  readonly fixedSlots: Uint8Array;
  slotOfName: ReadonlyMap<string, number> | undefined;
};

// A format merges with the amounts written before it and fixes the commodity's style.
function declare(inference: Inference, directive: DirectiveView): void {
  const style = declaredStyle(directive);
  if (style === undefined || style.commodity === "" || inference.fixed.has(style.commodity)) {
    return;
  }
  const earlier = inference.styles.get(style.commodity);
  inference.styles.set(
    style.commodity,
    earlier === undefined ? style : mergeStyles(earlier, style),
  );
  inference.fixed.add(style.commodity);
  inference.slotOfName ??= new Map(inference.names.map((name, index) => [name, index]));
  const slot = inference.slotOfName.get(style.commodity);
  if (slot !== undefined) {
    inference.fixedSlots[slot] = 1;
  }
}

// The hot pass over posting rows `from` to `to`. It reads each posting's own amount from the
// columns, never the whole amounts table, which also holds lot prices, costs and price
// directives, and builds a style only when an amount changes its commodity's. It is a function
// of its own, with no closure, because a closure over the pass's state measured several times
// slower and erratic once warm.
function observeAmounts(
  columns: TableColumns,
  postings: TableColumns["postings"],
  from: number,
  to: number,
  inference: Inference,
): void {
  const { names, amounts } = columns;
  const { styles, slots, fixedSlots } = inference;
  for (let posting = from; posting < to; posting += 1) {
    const amount = postings.amount[posting] ?? NONE;
    if (amount === NONE) {
      continue;
    }
    const slot = amounts.commodity[amount] ?? 0;
    const name = names[slot] ?? "";
    if (name === "" || fixedSlots[slot] === 1) {
      continue;
    }
    const bits = amounts.style[amount] ?? 0;
    const prefix = (bits & AMOUNT_STYLE.prefix) !== 0;
    const spaced = (bits & AMOUNT_STYLE.spaced) !== 0;
    const grouped = (bits & AMOUNT_STYLE.grouped) !== 0;
    const decimalComma = (bits & AMOUNT_STYLE.decimalComma) !== 0;
    const precision = amounts.scale[amount] ?? 0;
    const earlier = slots[slot];
    if (earlier !== undefined && addsNothing(earlier, prefix, spaced, grouped, precision)) {
      continue;
    }
    const style: CommodityStyle = {
      commodity: name,
      placement: prefix ? "prefix" : "suffix",
      spaced,
      ...numberMarksOf(decimalComma ? "," : ".", grouped),
      precision,
    };
    const merged = earlier === undefined ? style : mergeStyles(earlier, style);
    slots[slot] = merged;
    styles.set(name, merged);
  }
}

// Observed on the ledger 3.4.1 binary: a format merges with the amounts written before it,
// and from then on the commodity's style no longer changes, so the order of entries matters.
// A periodic transaction's amounts count as a transaction's do. Each commodity
// directive and each periodic transaction is taken after the postings of every transaction
// above it: one entry comes before another when its tree row does, as rows are source order.
function inferStyles(tables: JournalTables): ReadonlyMap<string, CommodityStyle> {
  const columns = columnsOf(tables);
  const { names, transactions, directives, periodics } = columns;
  const inference: Inference = {
    names,
    styles: new Map(),
    fixed: new Set(),
    slots: Array.from({ length: names.length }, () => undefined),
    fixedSlots: new Uint8Array(names.length),
    slotOfName: undefined,
  };
  const declarations = tables.directives("commodity");
  let transaction = 0;
  let observed = 0;
  // Observes the postings of every transaction whose tree row is before `at`, in one pass.
  const observeTransactionsBefore = (at: number): void => {
    while (transaction < transactions.count && (transactions.row[transaction] ?? 0) < at) {
      transaction += 1;
    }
    const first = transactions.postings[transaction] ?? 0;
    observeAmounts(columns, columns.postings, observed, first, inference);
    observed = first;
  };
  let next = 0;
  let periodic = 0;
  while (next < declarations.length || periodic < periodics.count) {
    const declaration = declarations[next];
    const declarationRow =
      declaration === undefined ? Infinity : (directives.row[declaration.row] ?? 0);
    const periodicRow = periodic < periodics.count ? (periodics.row[periodic] ?? 0) : Infinity;
    observeTransactionsBefore(Math.min(declarationRow, periodicRow));
    if (declaration !== undefined && declarationRow < periodicRow) {
      declare(inference, declaration);
      next += 1;
    } else {
      const from = periodics.postings[periodic] ?? 0;
      const to = periodics.postings[periodic + 1] ?? from;
      observeAmounts(columns, columns.periodicPostings, from, to, inference);
      periodic += 1;
    }
  }
  observeAmounts(
    columns,
    columns.postings,
    observed,
    transactions.postings[transactions.count] ?? 0,
    inference,
  );
  return inference.styles;
}

// ledger reads amounts in an alias as the declared commodity, values the commodity by a value line and changes what -V converts for a default line, so a journal that keeps any of them reads differently in ledger.
function refuseUnappliedLines(directive: DirectiveView, context: DirectiveContext): void {
  for (const line of directive.body) {
    if (line.keyword === "alias") {
      context.diagnose("commodity-alias", line, commodityAliasMessage(line, directive.argument));
    } else if (line.keyword === "value") {
      context.diagnose("commodity-value", line, commodityValueMessage(line, directive.argument));
    } else if (line.keyword === "default") {
      context.diagnose("commodity-default", line, commodityDefaultMessage(directive.argument));
    }
  }
}

function commodityAliasMessage(line: DirectiveLineView, commodity: string): string {
  const argument = ledgerArgument(line);
  return `ledger reads amounts written in "${argument}" as "${commodity}" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write those amounts in "${commodity}", or declare "commodity ${argument}" if it is a commodity of its own.${commentNote(line)}`;
}

function commodityValueMessage(line: DirectiveLineView, commodity: string): string {
  const argument = ledgerArgument(line);
  return `ledger values "${commodity}" by the expression "${argument}" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.${commentNote(line)}`;
}

function commodityDefaultMessage(commodity: string): string {
  return `ledger marks "${commodity}" as the default commodity because of this line, which changes what -V converts, and ledgerlib does not apply it, so the two would report different values. Remove the line.`;
}

// Sub-directives other than `format`, `alias`, `value` and `default`, such as `note`, are kept in the tree without meaning.
export const commoditiesPlugin: Plugin = definePlugin({
  name: "commodities",
  directives: {
    commodity: (directive, context) => {
      if (directive.argument === "") {
        context.diagnose(
          "missing-commodity-name",
          directive,
          'A "commodity" directive needs a commodity name. Write it as "commodity EUR".',
        );
        return;
      }
      for (const line of formatLines(directive)) {
        checkFormat(line, directive.argument, context);
      }
      refuseUnappliedLines(directive, context);
    },
  },
  rules: {
    "missing-commodity-name": {
      description: "A commodity directive has no commodity name after the keyword.",
      severity: "error",
    },
    "invalid-format": {
      description: "A format line under a commodity directive is not exactly one amount.",
      severity: "error",
      floor: "error",
    },
    "commodity-alias": {
      description:
        "An alias line under a commodity directive, which ledger applies to amounts and ledgerlib does not.",
      severity: "error",
      floor: "error",
    },
    "commodity-default": {
      description:
        "A default line under a commodity directive, which changes what ledger converts under -V and ledgerlib does not apply.",
      severity: "error",
      floor: "warning",
    },
    "commodity-value": {
      description:
        "A value line under a commodity directive, which ledger uses in place of prices under -V and -X and ledgerlib does not.",
      severity: "error",
      floor: "warning",
    },
    "format-commodity-mismatch": {
      description:
        "A format line under a commodity directive is written in another commodity, or in none.",
      severity: "error",
    },
  },
  annotate: ({ use, provide }) => {
    const tables = use(journalTablesKey);
    const declared = new Map<string, DirectiveView>();
    for (const directive of tables.directives("commodity")) {
      if (directive.argument !== "" && !declared.has(directive.argument)) {
        declared.set(directive.argument, directive);
      }
    }
    provide(commodityDeclarationsKey, { find: (commodity) => declared.get(commodity) });
    provide(commodityStylesKey, inferStyles(tables));
  },
});

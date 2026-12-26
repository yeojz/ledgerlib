/*
 * The links between the trace's panels, worked out from the generated data. Every piece the page
 * shows carries a key; tracing a key gives the keys to light, the keys to mark as the focus, and
 * what the caption under the journal says about it. The caption's words are in the component's
 * template; this module only chooses which caption and fills in its values.
 */
import type {
  ColumnValue,
  PluginFacts,
  ReportAnswer,
  ReportId,
  ReportRow,
  TraceData,
} from "./trace-types.ts";
import { NO_ROW } from "./trace-types.ts";

/** Keys of the pieces of the page, one prefix per kind of piece. */
export const key = {
  tree: (row: number): string => `t:${String(row)}`,
  transaction: (index: number): string => `tx:${String(index)}`,
  posting: (index: number): string => `po:${String(index)}`,
  amount: (index: number): string => `am:${String(index)}`,
  directive: (index: number): string => `di:${String(index)}`,
  name: (index: number): string => `nm:${String(index)}`,
  plugin: (name: string): string => `pl:${name}`,
  reportRow: (index: number): string => `rr:${String(index)}`,
  column: (index: number): string => `cv:${String(index)}`,
};

export type KeyKind = "t" | "tx" | "po" | "am" | "di" | "nm" | "pl" | "rr" | "cv";

/** A key's kind and what follows it: a row number, or a plugin's name. */
export function splitKey(of: string): { readonly kind: KeyKind; readonly rest: string } {
  const at = of.indexOf(":");
  return { kind: of.slice(0, at) as KeyKind, rest: of.slice(at + 1) };
}

/** The plugin's name, when the key is a plugin's. */
export function pluginOfKey(of: string): string | undefined {
  const { kind, rest } = splitKey(of);
  return kind === "pl" ? rest : undefined;
}

/** Every column value the plugins wrote, in run order; a value's key is its place here. */
export function columnValues(data: TraceData): readonly ColumnValue[] {
  return data.plugins.flatMap((plugin) => plugin.columns);
}

export type ReportLinks = {
  /** The postings each report row was made from. */
  readonly postingsOfRow: readonly (readonly number[])[];
  /** The printed text's lines, each with the report row it prints, if it prints one. */
  readonly lines: readonly { readonly text: string; readonly row: number | null }[];
};

const accountOf = (data: TraceData, posting: number): string =>
  data.tables.names[data.tables.postings[posting]?.account ?? NO_ROW] ?? "";

/**
 * Which postings each row of a report was made from, and which printed lines each row prints. A
 * register row belongs to the posting in its place when both lists are as long and the accounts
 * agree; a balance row to every posting of its account or an account under it; the grand total
 * to every posting. Its printed lines are those rowsOfLines gives; when they do not add up, none
 * is linked.
 */
export function reportLinks(data: TraceData, report: ReportAnswer): ReportLinks {
  const postings = data.tables.postings.map((_, index) => index);
  const register = report.rows.length === postings.length;
  const postingsOfRow = report.rows.map((row, index) => {
    if (row.kind === "grand-total") {
      return postings;
    }
    if (row.date !== undefined) {
      return register && accountOf(data, index) === row.account ? [index] : [];
    }
    const account = row.account ?? "";
    return postings.filter(
      (posting) =>
        accountOf(data, posting) === account || accountOf(data, posting).startsWith(`${account}:`),
    );
  });
  const texts = report.output.replace(/\n$/, "").split("\n");
  const rowOfLine = rowsOfLines(texts.length, report.rows);
  return {
    postingsOfRow,
    lines: texts.map((text, index) => ({ text, row: rowOfLine?.[index] ?? null })),
  };
}

/** A report row as far as its printed lines go: its kind and its lists of amounts. */
export type LaidOutRow = {
  readonly kind: string;
  readonly amounts?: readonly unknown[];
  readonly total?: readonly unknown[];
  readonly actual?: readonly unknown[];
  readonly budget?: readonly unknown[];
  readonly difference?: readonly unknown[];
};

// The rows a rule line is printed before.
const totalKinds: ReadonlySet<string> = new Set(["grand-total", "budget-total"]);

/**
 * The report row each of a report's printed lines prints, or null for the rule before a total. A
 * row prints a line for each commodity of its widest list of amounts, at least one. A grand total
 * or budget total has a rule line before it, and of a report of one row neither is printed. Null
 * when the lines do not add up.
 */
export function rowsOfLines(
  lineCount: number,
  rows: readonly LaidOutRow[],
): readonly (number | null)[] | null {
  const rowOfLine: (number | null)[] = [];
  const shown = rows.filter((row) => !totalKinds.has(row.kind)).length;
  for (const [index, row] of rows.entries()) {
    if (totalKinds.has(row.kind)) {
      if (shown <= 1) {
        continue;
      }
      rowOfLine.push(null);
    }
    const lists = [row.amounts, row.total, row.actual, row.budget, row.difference];
    const count = Math.max(1, ...lists.map((list) => list?.length ?? 0));
    for (let line = 0; line < count; line += 1) {
      rowOfLine.push(index);
    }
  }
  return rowOfLine.length === lineCount ? rowOfLine : null;
}

export type Owner = {
  readonly table: "posting" | "transaction" | "directive";
  readonly index: number;
};

export type AmountRole = "amount" | "lotPrice" | "cost" | "price";

export type Caption =
  | {
      readonly type: "tree";
      readonly row: number;
      readonly kind: string;
      readonly branch: boolean;
      readonly start: number;
      readonly end: number;
      readonly lastChild: number;
      readonly owner: Owner | null;
      readonly amount: number;
    }
  | {
      readonly type: "posting";
      readonly index: number;
      readonly account: string;
      readonly amount: string | null;
      readonly date: string;
      readonly payee: string;
      readonly written: readonly ColumnValue[];
      readonly report: ReportId;
      readonly reportRows: readonly { readonly index: number; readonly account: string }[];
    }
  | {
      readonly type: "transaction";
      readonly index: number;
      readonly date: string;
      readonly status: string;
      readonly payee: string;
      readonly postings: readonly number[];
      readonly written: readonly ColumnValue[];
    }
  | {
      readonly type: "amount";
      readonly index: number;
      readonly text: string;
      readonly quantity: string;
      readonly scale: number;
      readonly role: AmountRole | null;
      readonly of: number;
    }
  | {
      readonly type: "directive";
      readonly index: number;
      readonly keyword: string;
      readonly claimedBy: readonly string[];
    }
  | { readonly type: "name"; readonly index: number; readonly name: string; readonly uses: number }
  | { readonly type: "plugin"; readonly plugin: PluginFacts }
  | {
      readonly type: "report-row";
      readonly report: ReportId;
      readonly index: number;
      readonly row: ReportRow;
      readonly postings: readonly number[];
    };

export type Trace = {
  readonly lit: ReadonlySet<string>;
  readonly focus: ReadonlySet<string>;
  readonly caption: Caption | null;
};

const roles: readonly AmountRole[] = ["amount", "lotPrice", "cost"];

/** Traces one key over the data, with `report` the report the page shows. */
export function trace(data: TraceData, report: ReportId, of: string): Trace {
  const { tables } = data;
  const links = reportLinks(data, data.reports[report]);
  const written = columnValues(data);
  const lit = new Set<string>();
  const focus = new Set<string>([of]);

  const subtree = (row: number): void => {
    const end = tables.tree[row]?.next ?? row + 1;
    for (let child = row; child < end; child += 1) {
      lit.add(key.tree(child));
    }
  };
  const within = (row: number, top: number): boolean =>
    row >= top && row < (tables.tree[top]?.next ?? top + 1);
  const amountsOf = (posting: number): { role: AmountRole; amount: number }[] => {
    const row = tables.postings[posting];
    if (row === undefined) {
      return [];
    }
    const held: Readonly<Record<AmountRole, number>> = { ...row, price: NO_ROW };
    return roles.flatMap((role) => (held[role] === NO_ROW ? [] : [{ role, amount: held[role] }]));
  };
  const writtenOn = (table: string, row: number): number[] =>
    written.flatMap((value, index) => (value.table === table && value.row === row ? [index] : []));
  const lightWritten = (indexes: readonly number[]): void => {
    for (const index of indexes) {
      lit.add(key.column(index));
      lit.add(key.plugin(written[index]?.plugin ?? ""));
    }
  };
  const lightAmount = (amount: number): void => {
    lit.add(key.amount(amount));
    lit.add(key.name(tables.amounts[amount]?.commodity ?? NO_ROW));
    subtree(tables.amounts[amount]?.row ?? NO_ROW);
  };
  const lightPosting = (posting: number, deep: boolean): void => {
    const row = tables.postings[posting];
    if (row === undefined) {
      return;
    }
    lit.add(key.posting(posting));
    subtree(row.row);
    lit.add(key.name(row.account));
    for (const { amount } of amountsOf(posting)) {
      lightAmount(amount);
    }
    lightWritten(writtenOn("posting", posting));
    if (deep) {
      lit.add(key.transaction(row.transaction));
      for (const [index, postings] of links.postingsOfRow.entries()) {
        if (postings.includes(posting)) {
          lit.add(key.reportRow(index));
        }
      }
    }
  };
  // A value a plugin wrote on a transaction lights the tokens that show it, if any do.
  const lightTransactionValue = (transaction: number, index: number): void => {
    const top = tables.transactions[transaction]?.row ?? NO_ROW;
    const text = written[index]?.text ?? null;
    const end = tables.tree[top]?.next ?? top;
    const showing: number[] = [];
    for (let row = top; row < end; row += 1) {
      const tree = tables.tree[row];
      if (
        tree !== undefined &&
        !tree.branch &&
        text !== null &&
        data.source.slice(tree.start, tree.end).includes(text)
      ) {
        showing.push(row);
      }
    }
    for (const row of showing) {
      lit.add(key.tree(row));
    }
  };
  const lightTransaction = (transaction: number): void => {
    const row = tables.transactions[transaction];
    if (row === undefined) {
      return;
    }
    lit.add(key.transaction(transaction));
    subtree(row.row);
    for (const posting of row.postings) {
      lightPosting(posting, true);
    }
    lightWritten(writtenOn("transaction", transaction));
  };
  const postingCaption = (posting: number): Caption => {
    const row = tables.postings[posting];
    const transaction = tables.transactions[row?.transaction ?? NO_ROW];
    const amount = tables.amounts[row?.amount ?? NO_ROW];
    return {
      type: "posting",
      index: posting,
      account: accountOf(data, posting),
      amount: amount?.text ?? null,
      date: transaction?.dateText ?? "",
      payee: transaction?.payee ?? "",
      written: writtenOn("posting", posting).flatMap((index) => written[index] ?? []),
      report,
      reportRows: links.postingsOfRow.flatMap((postings, index) => {
        const reportRow = data.reports[report].rows[index];
        return postings.includes(posting) && reportRow?.kind !== "grand-total"
          ? [{ index, account: reportRow?.account ?? "" }]
          : [];
      }),
    };
  };
  const transactionCaption = (transaction: number): Caption => {
    const row = tables.transactions[transaction];
    return {
      type: "transaction",
      index: transaction,
      date: row?.dateText ?? "",
      status: row?.statusText ?? "",
      payee: row?.payee ?? "",
      postings: row?.postings ?? [],
      written: writtenOn("transaction", transaction).flatMap((index) => written[index] ?? []),
    };
  };
  const ownerOfAmount = (amount: number): { role: AmountRole | null; of: number } => {
    for (const [posting] of tables.postings.entries()) {
      const found = amountsOf(posting).find((entry) => entry.amount === amount);
      if (found !== undefined) {
        return { role: found.role, of: posting };
      }
    }
    const directive = tables.directives.findIndex((row) => row.price === amount);
    return directive === NO_ROW ? { role: null, of: NO_ROW } : { role: "price", of: directive };
  };
  const claimants = (directive: number): string[] =>
    data.plugins
      .filter((plugin) => plugin.claims.some((claim) => claim.directives.includes(directive)))
      .map((plugin) => plugin.name);

  const { kind, rest } = splitKey(of);
  const n = Number(rest);
  let caption: Caption | null = null;

  if (kind === "po") {
    lightPosting(n, true);
    caption = postingCaption(n);
  } else if (kind === "tx") {
    lightTransaction(n);
    caption = transactionCaption(n);
  } else if (kind === "cv") {
    const value = written[n];
    lit.add(key.plugin(value?.plugin ?? ""));
    if (value?.table === "posting") {
      lightPosting(value.row, true);
      focus.add(key.posting(value.row));
      caption = postingCaption(value.row);
    } else if (value?.table === "transaction") {
      lightTransaction(value.row);
      lightTransactionValue(value.row, n);
      focus.add(key.transaction(value.row));
      caption = transactionCaption(value.row);
    }
  } else if (kind === "am") {
    lightAmount(n);
    const owner = ownerOfAmount(n);
    if (owner.role === "price") {
      lit.add(key.directive(owner.of));
    } else if (owner.role !== null) {
      lit.add(key.posting(owner.of));
    }
    const row = tables.amounts[n];
    caption = {
      type: "amount",
      index: n,
      text: row?.text ?? "",
      quantity: row?.quantity ?? "",
      scale: row?.scale ?? 0,
      ...owner,
    };
  } else if (kind === "di") {
    const row = tables.directives[n];
    subtree(row?.row ?? NO_ROW);
    lit.add(key.name(row?.keyword ?? NO_ROW));
    if (row !== undefined && row.price !== NO_ROW) {
      lightAmount(row.price);
    }
    const claimedBy = claimants(n);
    for (const name of claimedBy) {
      lit.add(key.plugin(name));
    }
    caption = {
      type: "directive",
      index: n,
      keyword: tables.names[row?.keyword ?? NO_ROW] ?? "",
      claimedBy,
    };
  } else if (kind === "nm") {
    let uses = 0;
    for (const [posting, row] of tables.postings.entries()) {
      if (row.account === n) {
        lightPosting(posting, false);
        uses += 1;
      }
    }
    for (const [amount, row] of tables.amounts.entries()) {
      if (row.commodity === n) {
        lit.add(key.amount(amount));
        subtree(row.row);
        uses += 1;
      }
    }
    for (const [directive, row] of tables.directives.entries()) {
      if (row.keyword === n) {
        lit.add(key.directive(directive));
        uses += 1;
      }
    }
    caption = { type: "name", index: n, name: tables.names[n] ?? "", uses };
  } else if (kind === "pl") {
    const plugin = data.plugins.find((entry) => entry.name === rest);
    if (plugin !== undefined) {
      for (const claim of plugin.claims) {
        for (const directive of claim.directives) {
          lit.add(key.directive(directive));
          subtree(tables.directives[directive]?.row ?? NO_ROW);
        }
      }
      for (const [index, value] of written.entries()) {
        if (value.plugin !== plugin.name) {
          continue;
        }
        lit.add(key.column(index));
        if (value.table === "posting") {
          lit.add(key.posting(value.row));
          subtree(tables.postings[value.row]?.row ?? NO_ROW);
        } else if (value.table === "transaction") {
          lit.add(key.transaction(value.row));
          lightTransactionValue(value.row, index);
        }
      }
      for (const name of plugin.requires) {
        lit.add(key.plugin(name));
      }
      caption = { type: "plugin", plugin };
    }
  } else if (kind === "rr") {
    const postings = links.postingsOfRow[n] ?? [];
    for (const posting of postings) {
      lightPosting(posting, false);
    }
    const row = data.reports[report].rows[n];
    if (row !== undefined) {
      caption = { type: "report-row", report, index: n, row, postings };
    }
  } else if (kind === "t") {
    const tree = tables.tree[n];
    subtree(n);
    const enclosing = <Row extends { readonly row: number }>(rows: readonly Row[]): number =>
      rows.findIndex((row) => within(n, row.row));
    const amount = enclosing(tables.amounts);
    const posting = enclosing(tables.postings);
    const transaction = enclosing(tables.transactions);
    const directive = enclosing(tables.directives);
    let owner: Owner | null = null;
    if (posting !== NO_ROW) {
      lightPosting(posting, true);
      owner = { table: "posting", index: posting };
      if (amount !== NO_ROW) {
        focus.add(key.amount(amount));
      } else if (tree?.kind === "account") {
        focus.add(key.name(tables.postings[posting]?.account ?? NO_ROW));
      } else if (tree?.kind === "posting") {
        focus.add(key.posting(posting));
      }
    } else if (transaction !== NO_ROW) {
      lit.add(key.transaction(transaction));
      owner = { table: "transaction", index: transaction };
      if (tree?.kind === "transaction") {
        focus.add(key.transaction(transaction));
        for (const entry of tables.transactions[transaction]?.postings ?? []) {
          lightPosting(entry, true);
        }
      }
      for (const index of writtenOn("transaction", transaction)) {
        const text = written[index]?.text ?? null;
        if (text !== null && data.source.slice(tree?.start, tree?.end).includes(text)) {
          lit.add(key.column(index));
          lit.add(key.plugin(written[index]?.plugin ?? ""));
        }
      }
    } else if (directive !== NO_ROW) {
      lit.add(key.directive(directive));
      owner = { table: "directive", index: directive };
      if (amount !== NO_ROW) {
        lightAmount(amount);
        focus.add(key.amount(amount));
      }
      for (const name of claimants(directive)) {
        lit.add(key.plugin(name));
      }
    }
    if (tree !== undefined) {
      caption = {
        type: "tree",
        row: n,
        kind: tree.kind,
        branch: tree.branch,
        start: tree.start,
        end: tree.end,
        lastChild: tree.next - 1,
        owner,
        amount,
      };
    }
  }
  for (const entry of focus) {
    lit.delete(entry);
  }
  return { lit, focus, caption };
}

/** Where an arrow key moves within a group of pieces, each on a line. */
export type Move = "previous" | "next" | "up" | "down" | "first" | "last";

export function movedTo(
  items: readonly { readonly key: string; readonly line: number }[],
  from: string,
  move: Move,
): string {
  const at = Math.max(
    0,
    items.findIndex((item) => item.key === from),
  );
  const current = items[at];
  if (current === undefined) {
    return from;
  }
  let to: number;
  if (move === "first") {
    to = 0;
  } else if (move === "last") {
    to = items.length - 1;
  } else if (move === "previous") {
    to = Math.max(0, at - 1);
  } else if (move === "next") {
    to = Math.min(items.length - 1, at + 1);
  } else {
    const lines = [...new Set(items.map((item) => item.line))];
    const line = lines[lines.indexOf(current.line) + (move === "down" ? 1 : -1)];
    to = line === undefined ? at : items.findIndex((item) => item.line === line);
  }
  return items[to]?.key ?? from;
}

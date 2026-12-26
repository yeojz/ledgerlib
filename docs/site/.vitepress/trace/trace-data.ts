/*
 * Builds the landing page's trace data by running the library on a journal: the core's parse and
 * columns, the built-in plugins through the plugin host, and the reports through the orchestrator. Each
 * plugin is run inside a recorder that notes what it claims, writes and provides, so what the page
 * says a plugin did comes from the run, never from its name.
 */
import {
  createHost,
  parse,
  type AnnotateContext,
  type AnnotationWriter,
  type DirectiveContext,
  type LoadContext,
  type OptionsDefinition,
  type Plugin,
  type ServiceKey,
  type ServiceWriter,
} from "@ledgerlib/core";
import { BRANCH_KIND, columnsOf, TOKEN_KIND, unpackDate } from "@ledgerlib/core/columns";
import { createMemoryStore } from "@ledgerlib/store";
import {
  builtinConfig,
  createOrchestrator,
  type BalanceRequest,
  type Response,
  type ReadOrchestrator,
} from "@ledgerlib/orchestrator";
import type {
  AmountRow,
  ColumnValue,
  CoreTables,
  KindCount,
  PluginFacts,
  ReportAnswer,
  ReportRow,
  SourceToken,
  TextPiece,
  TraceData,
  TreeRow,
} from "./trace-types.ts";
import { NO_ROW } from "./trace-types.ts";

export type TraceInput = {
  /** The journal's file name, as the command-line tool is given it. */
  readonly file: string;
  readonly source: string;
  /** The text of the plugins overview page, whose table says what each plugin does. */
  readonly pluginsPage: string;
  /** The text of the page whose table says, in one sentence, what each plugin did with the journal. */
  readonly herePage: string;
  /** The date the orchestrator's clock reads, so the reports never change with the day the site is built. */
  readonly now: string;
};

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

/** An exact decimal from a whole number and a scale, as the core holds an amount. */
export function decimalText(quantity: bigint, scale: number): string {
  const digits = (quantity < 0n ? -quantity : quantity).toString().padStart(scale + 1, "0");
  const point = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return quantity < 0n ? `-${point}` : point;
}

/** Splits text at its backticks into plain text and code. */
export function textPieces(text: string): readonly TextPiece[] {
  return text
    .split("`")
    .map((piece, index) => ({ text: piece, code: index % 2 === 1 }))
    .filter((piece) => piece.text !== "");
}

type PageRow = { readonly kind: string; readonly does: readonly TextPiece[] };

const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replaceAll("\\|", "|").trim());

/**
 * Reads the plugins overview's table: each plugin's name, kind and what it does. Columns are found
 * by their header, so the table may hold others, in any order, and its rows may come in any order.
 */
export function readPluginsPage(page: string): ReadonlyMap<string, PageRow> {
  const rows = new Map<string, PageRow>();
  let columns: { plugin: number; kind: number; does: number } | undefined;
  for (const line of page.split("\n")) {
    if (!line.trim().startsWith("|")) {
      columns = undefined;
      continue;
    }
    const cells = cellsOf(line);
    if (columns === undefined) {
      if (cells[0] !== "Plugin") {
        continue;
      }
      const at = (header: string): number => {
        const index = cells.indexOf(header);
        if (index === -1) {
          throw new Error(`The plugins overview's table has no "${header}" column.`);
        }
        return index;
      };
      columns = { plugin: at("Plugin"), kind: at("Kind"), does: at("What it does") };
      continue;
    }
    const name = /^\[`([^`]+)`\]/.exec(cells[columns.plugin] ?? "")?.[1];
    if (name === undefined) {
      continue;
    }
    const kind = cells[columns.kind] ?? "";
    const does = cells[columns.does] ?? "";
    if (kind === "" || does === "") {
      throw new Error(`The plugins overview's row for ${name} has an empty cell.`);
    }
    rows.set(name, { kind, does: textPieces(does) });
  }
  return rows;
}

/** Reads a table of one sentence per plugin, each row `| \`name\` | sentence |`. */
export function readHerePage(page: string): ReadonlyMap<string, readonly TextPiece[]> {
  const rows = new Map<string, readonly TextPiece[]>();
  const row = /^\|\s*`([^`]+)`\s*\|(.*)\|\s*$/;
  for (const line of page.split("\n")) {
    const match = row.exec(line);
    if (match === null) {
      continue;
    }
    const name = match[1] ?? "";
    const sentence = (match[2] ?? "").trim();
    if (sentence === "") {
      throw new Error(`The sentences page has an empty sentence for ${name}.`);
    }
    rows.set(name, textPieces(sentence));
  }
  return rows;
}

type AmountLike = { readonly quantity: bigint; readonly scale: number; readonly commodity: string };

const isAmountLike = (value: unknown): value is AmountLike =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Partial<AmountLike>).quantity === "bigint" &&
  typeof (value as Partial<AmountLike>).scale === "number" &&
  typeof (value as Partial<AmountLike>).commodity === "string";

const amountText = (amount: AmountLike): string =>
  amount.commodity === ""
    ? decimalText(amount.quantity, amount.scale)
    : `${decimalText(amount.quantity, amount.scale)} ${amount.commodity}`;

/** A column value as text: amounts, a string, or a record named by a string `value`. */
export function valueText(value: unknown): string | null {
  if (Array.isArray(value) && value.length > 0 && value.every(isAmountLike)) {
    return value.map(amountText).join(", ");
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value !== null) {
    const named = (value as { readonly value?: unknown }).value;
    return typeof named === "string" ? named : null;
  }
  return null;
}

/** What a plugin was seen to do while it ran: the columns it wrote, the plugin services it provided,
 * once for each journal, and the directive rows it was handed under each keyword it claims. */
export type Recording = {
  readonly columns: ColumnValue[];
  readonly services: string[];
  readonly claimed: Map<string, number[]>;
};

export const newRecording = (): Recording => ({ columns: [], services: [], claimed: new Map() });

/** The plugin services a recording saw, each named once, in the order first provided. */
export const servicesOf = (recording: Recording): readonly string[] => [
  ...new Set(recording.services),
];

function recordingWriter<Context extends AnnotationWriter>(
  plugin: string,
  context: Context,
  recording: Recording,
): AnnotationWriter["annotate"] {
  return (target, key, value) => {
    recording.columns.push({
      plugin,
      column: key.name,
      table: target.table,
      row: target.row,
      text: valueText(value),
    });
    context.annotate(target, key, value);
  };
}

function recordingProvider(
  context: { readonly provide: ServiceWriter },
  recording: Recording,
): ServiceWriter {
  return <T>(key: ServiceKey<T>, value: T): void => {
    recording.services.push(key.name);
    context.provide(key, value);
  };
}

function recordedOptions(
  options: OptionsDefinition | undefined,
  recording: Recording,
): OptionsDefinition | undefined {
  if (options === undefined) {
    return undefined;
  }
  return {
    ...options,
    apply: (given, context) => {
      const reading = options.apply(given, context);
      return {
        value: reading.value,
        store: (write) => {
          reading.store(<T>(key: ServiceKey<T>, value: T): void => {
            recording.services.push(key.name);
            write(key, value);
          });
        },
      };
    },
  };
}

/** The plugin as it is, but noting each directive it is handed and each column and plugin service it writes. */
export function recorded(plugin: Plugin, recording: Recording): Plugin {
  const directives = Object.fromEntries(
    Object.entries(plugin.directives).map(([keyword, read]) => [
      keyword,
      (directive: Parameters<typeof read>[0], context: DirectiveContext): void => {
        recording.claimed.set(keyword, [...(recording.claimed.get(keyword) ?? []), directive.row]);
        read(directive, withWriter(context, recordingWriter(plugin.name, context, recording)));
      },
    ]),
  );
  const { load, annotate } = plugin;
  const options = recordedOptions(plugin.options, recording);
  return {
    ...plugin,
    directives,
    ...(options === undefined ? {} : { options }),
    ...(load === undefined
      ? {}
      : {
          load: (context: LoadContext) =>
            load(withProvider(context, recordingProvider(context, recording))),
        }),
    ...(annotate === undefined
      ? {}
      : {
          annotate: (context: AnnotateContext): void => {
            annotate(
              withProvider(
                withWriter(context, recordingWriter(plugin.name, context, recording)),
                recordingProvider(context, recording),
              ),
            );
          },
        }),
  };
}

// A context's members may be getters on its prototype, so the replacement keeps the rest of it.
function withProvider<Context extends { readonly provide: ServiceWriter }>(
  context: Context,
  provide: ServiceWriter,
): Context {
  return Object.assign(Object.create(context) as Context, { provide });
}

function withWriter<Context extends AnnotationWriter>(
  context: Context,
  annotate: AnnotationWriter["annotate"],
): Context {
  return Object.assign(Object.create(context) as Context, { annotate });
}

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, offset) => from + offset);

const kindNames = new Map<number, { readonly name: string; readonly branch: boolean }>([
  ...Object.entries(TOKEN_KIND).map(([name, code]) => [code, { name, branch: false }] as const),
  ...Object.entries(BRANCH_KIND).map(([name, code]) => [code, { name, branch: true }] as const),
]);

function coreTables(source: string): { tables: CoreTables; lines: SourceToken[][] } {
  const parsed = parse(source);
  if (parsed.diagnostics.length > 0) {
    throw new Error(`The trace journal has ${String(parsed.diagnostics.length)} diagnostics.`);
  }
  const columns = columnsOf(parsed.tables);
  const { tree } = columns;
  const rows: TreeRow[] = [];
  const depth: number[] = [];
  for (let row = 0; row < tree.count; row += 1) {
    const kind = kindNames.get(tree.kind[row] ?? NO_ROW);
    if (kind === undefined) {
      throw new Error(`Tree row ${String(row)} has an unknown kind.`);
    }
    const next = tree.next[row] ?? row + 1;
    for (let child = row + 1; child < next; child = tree.next[child] ?? next) {
      depth[child] = (depth[row] ?? 0) + 1;
    }
    rows.push({
      kind: kind.name,
      branch: kind.branch,
      start: tree.start[row] ?? 0,
      end: tree.end[row] ?? 0,
      next,
      depth: depth[row] ?? 0,
    });
  }
  const lines: SourceToken[][] = [[]];
  for (const [row, treeRow] of rows.entries()) {
    if (treeRow.branch) {
      continue;
    }
    const text = source.slice(treeRow.start, treeRow.end);
    if (treeRow.kind === "newline") {
      lines.push([]);
      continue;
    }
    lines.at(-1)?.push({ row, text, quiet: treeRow.kind === "whitespace" });
  }
  if (lines.at(-1)?.length === 0) {
    lines.pop();
  }
  const views = parsed.tables.transactions;
  const { transactions, postings, amounts, directives, names } = columns;
  const amountRows: AmountRow[] = [];
  for (let index = 0; index < amounts.count; index += 1) {
    const quantity =
      columns.exactQuantities.get(index) ?? BigInt(amounts.quantity[index] ?? Number.NaN);
    const scale = amounts.scale[index] ?? 0;
    const commodity = amounts.commodity[index] ?? 0;
    amountRows.push({
      row: amounts.row[index] ?? 0,
      quantity: quantity.toString(),
      scale,
      commodity,
      text: amountText({ quantity, scale, commodity: names[commodity] ?? "" }),
    });
  }
  return {
    lines,
    tables: {
      tree: rows,
      names: [...names],
      transactions: views.map((view, index) => {
        const date = unpackDate(transactions.date[index] ?? 0);
        return {
          row: transactions.row[index] ?? 0,
          date: transactions.date[index] ?? 0,
          dateText: `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`,
          status: transactions.status[index] ?? 0,
          statusText: view.status,
          payee: view.payee,
          postings: range(transactions.postings[index] ?? 0, transactions.postings[index + 1] ?? 0),
        };
      }),
      postings: range(0, postings.count).map((index) => ({
        row: postings.row[index] ?? 0,
        transaction: postings.transaction[index] ?? 0,
        account: postings.account[index] ?? 0,
        amount: postings.amount[index] ?? NO_ROW,
        lotPrice: postings.lotPrice[index] ?? NO_ROW,
        cost: postings.cost[index] ?? NO_ROW,
      })),
      amounts: amountRows,
      directives: range(0, directives.count).map((index) => ({
        row: directives.row[index] ?? 0,
        keyword: directives.keyword[index] ?? 0,
        price: directives.price[index] ?? NO_ROW,
      })),
    },
  };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function reportAmounts(value: unknown): ReportRow["amounts"] {
  return Array.isArray(value)
    ? value.filter(isRecord).map((amount) => ({
        commodity: String(amount["commodity"]),
        quantity: String(amount["quantity"]),
      }))
    : [];
}

function reportRow(row: Readonly<Record<string, unknown>>): ReportRow {
  const text = (name: string): Readonly<Record<string, string>> =>
    typeof row[name] === "string" ? { [name]: row[name] } : {};
  return {
    kind: String(row["kind"]),
    ...text("account"),
    ...text("date"),
    ...text("payee"),
    ...(typeof row["depth"] === "number" ? { depth: row["depth"] } : {}),
    amounts: reportAmounts(row["amounts"]),
    ...("total" in row ? { total: reportAmounts(row["total"]) } : {}),
    json: JSON.stringify(row),
  };
}

/** The response, if the orchestrator answered it cleanly: ok, with no line issue and no request issue. */
export function answered(response: Response, what: string): Response {
  if (!response.ok || response.diagnostics.length > 0) {
    throw new Error(`The orchestrator's ${what} of the trace journal was not clean.`);
  }
  return response;
}

function reportAnswer(response: Response, what: string): ReportAnswer {
  const clean = answered(response, what);
  return { output: clean.output ?? "", rows: (clean.rows ?? []).filter(isRecord).map(reportRow) };
}

function kindCounts(rows: readonly unknown[]): KindCount[] {
  const counts = new Map<string, number>();
  for (const row of rows.filter(isRecord)) {
    const kind = String(row["kind"]);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

// The orchestrator answers each report a plugin provides under the report's own name.
function orchestratorReports(
  orchestrator: ReadOrchestrator,
): ReadonlyMap<string, (request: BalanceRequest) => Promise<Response>> {
  return new Map([
    ["balance", orchestrator.balance],
    ["register", orchestrator.register],
    ["budget", orchestrator.budget],
    ["lots", orchestrator.lots],
    ["instruments", orchestrator.instruments],
    ["transactions", orchestrator.transactions],
    ["print", orchestrator.print],
  ]);
}

/** Runs the library on the journal and gathers everything the trace shows. */
export async function buildTraceData(input: TraceInput): Promise<TraceData> {
  const { tables, lines } = coreTables(input.source);
  const page = readPluginsPage(input.pluginsPage);
  const sentences = readHerePage(input.herePage);

  const recordings = new Map<string, Recording>();
  const plugins = builtinConfig.config.plugins.map((plugin) => {
    const recording = newRecording();
    recordings.set(plugin.name, recording);
    return recorded(plugin, recording);
  });
  const host = createHost({ ...builtinConfig.config, plugins });
  const journalName = input.file.replace(/\.journal$/, "");
  const run = await host.run({
    focus: journalName,
    journals: new Map([[journalName, parse(input.source).tables]]),
  });
  if (run.diagnostics.length > 0) {
    const codes = run.diagnostics.map((diagnostic) => diagnostic.code).join(", ");
    throw new Error(`The plugins found diagnostics in the trace journal: ${codes}.`);
  }

  const orchestrator = createOrchestrator({
    store: createMemoryStore({ [input.file]: input.source }),
    config: builtinConfig,
    now: () => new Date(`${input.now}T00:00:00Z`),
  });
  const journals = [{ name: journalName, address: input.file }] as const;
  const reports = orchestratorReports(orchestrator);

  const facts: PluginFacts[] = [];
  for (const plugin of host.plugins) {
    const row = page.get(plugin.name);
    const recording = recordings.get(plugin.name);
    if (row === undefined || recording === undefined) {
      throw new Error(`The plugins overview's table has no row for ${plugin.name}.`);
    }
    const here = sentences.get(plugin.name);
    if (here === undefined) {
      throw new Error(`The sentences page has no sentence for ${plugin.name}.`);
    }
    const provided: PluginFacts["reports"][number][] = [];
    for (const name of Object.keys(plugin.reports)) {
      const read = reports.get(name);
      if (read === undefined) {
        throw new Error(`The orchestrator answers no report named ${name}.`);
      }
      const answer = answered(await read({ journals }), name);
      const rows = answer.rows ?? [];
      provided.push({ name, rows: rows.length, kinds: kindCounts(rows) });
    }
    facts.push({
      name: plugin.name,
      kind: row.kind,
      does: row.does,
      here,
      requires: [...plugin.requires],
      rules: Object.keys(plugin.rules).length,
      claims: Object.keys(plugin.directives).map((keyword) => ({
        keyword,
        directives: recording.claimed.get(keyword) ?? [],
      })),
      columns: recording.columns,
      services: servicesOf(recording),
      reports: provided,
    });
  }
  const ran = (name: string): boolean => facts.some((plugin) => plugin.name === name);
  const unrun = [...page.keys()].filter((name) => !ran(name));
  if (unrun.length > 0) {
    throw new Error(`The plugins overview lists plugins that did not run: ${unrun.join(", ")}.`);
  }
  const unsaid = [...sentences.keys()].filter((name) => !ran(name));
  if (unsaid.length > 0) {
    throw new Error(`The sentences page names plugins that did not run: ${unsaid.join(", ")}.`);
  }

  // The page opens on the first posting whose amount was left out and a plugin wrote.
  const written = facts.flatMap((plugin) => plugin.columns);
  const filled = written.find(
    (value) => value.table === "posting" && tables.postings[value.row]?.amount === NO_ROW,
  );
  return {
    file: input.file,
    source: input.source,
    lines,
    tables,
    plugins: facts,
    reports: {
      balance: reportAnswer(await orchestrator.balance({ journals }), "balance"),
      register: reportAnswer(await orchestrator.register({ journals }), "register"),
      market: reportAnswer(
        await orchestrator.balance({ journals, market: true }),
        "market balance",
      ),
    },
    opening: {
      posting: filled?.row ?? 0,
      plugin: filled?.plugin ?? facts[0]?.name ?? "",
    },
  };
}

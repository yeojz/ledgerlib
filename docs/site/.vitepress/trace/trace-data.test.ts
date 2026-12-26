import { readFileSync } from "node:fs";
import {
  createHost,
  defineColumn,
  definePlugin,
  defineService,
  parse,
  type Plugin,
} from "@ledgerlib/core";
import {
  accountsPlugin,
  balancingPlugin,
  commodityDeclarationsKey,
  commodityStylesKey,
  commoditiesPlugin,
  formatPlugin,
  formatStyleKey,
  priceOptionsKey,
  priceTableKey,
  pricesPlugin,
  uuidPlugin,
} from "@ledgerlib/plugins";
import { builtinConfig, type Response } from "@ledgerlib/orchestrator";
import { describe, expect, it } from "vitest";
import loader, { clockDate } from "./trace.data.ts";
import {
  answered,
  buildTraceData,
  decimalText,
  newRecording,
  readHerePage,
  readPluginsPage,
  recorded,
  servicesOf,
  textPieces,
  valueText,
} from "./trace-data.ts";

const source = readFileSync(new URL("home.journal", import.meta.url), "utf8");
const pluginsPage = readFileSync(new URL("../../plugins/index.md", import.meta.url), "utf8");
const herePage = readFileSync(new URL("plugins-here.md", import.meta.url), "utf8");
const input = { file: "home.journal", source, pluginsPage, herePage, now: "2024-03-01" };

describe("decimalText", () => {
  it("writes a whole number at its scale", () => {
    expect(decimalText(-4500n, 2)).toBe("-45.00");
    expect(decimalText(5n, 0)).toBe("5");
    expect(decimalText(7n, 3)).toBe("0.007");
    expect(decimalText(-7n, 3)).toBe("-0.007");
  });
});

describe("textPieces", () => {
  it("splits text at its backticks", () => {
    expect(textPieces("Reads the `commodity` directive.")).toEqual([
      { text: "Reads the ", code: false },
      { text: "commodity", code: true },
      { text: " directive.", code: false },
    ]);
  });
});

describe("valueText", () => {
  it("writes amounts, strings and a record named by its value", () => {
    expect(valueText([{ quantity: -4500n, scale: 2, commodity: "SGD" }])).toBe("-45.00 SGD");
    expect(valueText("a")).toBe("a");
    expect(valueText({ value: "b", row: 1 })).toBe("b");
    expect(valueText({ row: 1 })).toBeNull();
    expect(valueText([])).toBeNull();
  });
});

describe("readPluginsPage", () => {
  it("reads every plugin's row of the overview's table", () => {
    const rows = readPluginsPage(pluginsPage);
    expect([...rows.keys()].toSorted()).toEqual(
      builtinConfig.config.plugins.map((plugin) => plugin.name).toSorted(),
    );
    expect(rows.get(accountsPlugin.name)?.kind).toBe("Basic");
  });

  it("finds its columns by header, whatever else the table holds and in any row order", () => {
    const page = [
      "| Plugin | Kind | Needs | What it does |",
      "| --- | --- | --- | --- |",
      "| [`prices`](prices.md) | Basic | `tags` | Collects `P` prices. |",
      "| [`accounts`](accounts.md) | Basic | | Builds the tree. |",
    ].join("\n");
    const rows = readPluginsPage(page);
    expect([...rows.keys()]).toEqual(["prices", "accounts"]);
    expect(rows.get("prices")).toEqual({
      kind: "Basic",
      does: [
        { text: "Collects ", code: false },
        { text: "P", code: true },
        { text: " prices.", code: false },
      ],
    });
    expect(rows.get("accounts")?.does).toEqual([{ text: "Builds the tree.", code: false }]);
    expect(() => readPluginsPage("| Plugin | Kind | Needs |\n| --- | --- | --- |\n")).toThrow(
      /What it does/,
    );
  });

  it("keeps an escaped bar inside a cell", () => {
    const page = [
      "| Plugin | Kind | What it does |",
      "| --- | --- | --- |",
      "| [`a`](a.md) | Basic | Reads `x \\| y` lines. |",
    ].join("\n");
    expect(readPluginsPage(page).get("a")?.does).toEqual([
      { text: "Reads ", code: false },
      { text: "x | y", code: true },
      { text: " lines.", code: false },
    ]);
  });

  it("refuses a row with an empty cell", () => {
    const head = "| Plugin | Kind | What it does |\n| --- | --- | --- |\n";
    expect(() => readPluginsPage(`${head}| [\`a\`](a.md) | Basic |   |\n`)).toThrow(/empty cell/);
    expect(() => readPluginsPage(`${head}| [\`a\`](a.md) |  | Reads. |\n`)).toThrow(/empty cell/);
  });
});

describe("readHerePage", () => {
  it("reads one sentence per plugin and refuses an empty one", () => {
    expect(readHerePage("| `a` | Did `x`. |\n").get("a")).toEqual([
      { text: "Did ", code: false },
      { text: "x", code: true },
      { text: ".", code: false },
    ]);
    expect(() => readHerePage("| `a` |   |\n")).toThrow(/empty sentence/);
  });
});

describe("answered", () => {
  const clean = {
    ok: true,
    command: "balance",
    diagnostics: [],
    journals: [],
  } as const;

  it("passes a clean response and refuses any other", () => {
    expect(answered(clean, "balance")).toBe(clean);
    expect(() => answered({ ...clean, ok: false }, "balance")).toThrow(/not clean/);
    const lineIssue = { on: "line", code: "x/y" } as unknown as Response["diagnostics"][number];
    expect(() => answered({ ...clean, diagnostics: [lineIssue] }, "balance")).toThrow();
    const requestIssue = { on: "request", code: "x" } as unknown as Response["diagnostics"][number];
    expect(() => answered({ ...clean, diagnostics: [requestIssue] }, "balance")).toThrow();
  });
});

describe("recorded", () => {
  const noteKey = defineService<string>("note");
  const markKey = defineColumn("posting")<string>("writer/mark");
  const writer = definePlugin({
    name: "writer",
    annotate(context) {
      context.provide(noteKey, "noted");
      for (const transaction of context.tables.transactions) {
        for (const posting of transaction.postings) {
          context.annotate(posting, markKey, "marked");
        }
      }
    },
  });
  const seen: string[] = [];
  const reader = definePlugin({
    name: "reader",
    requires: ["writer"],
    validate(context) {
      seen.push(context.use(noteKey));
      for (const transaction of context.tables.transactions) {
        for (const posting of transaction.postings) {
          seen.push(context.annotation(posting, markKey) ?? "missing");
        }
      }
    },
  });

  it("notes what a plugin writes and still hands it on", async () => {
    const recording = newRecording();
    const plugins: Plugin[] = [recorded(writer, recording), reader];
    const journal = "2024-01-01 Shop\n    A  1 SGD\n    B\n";
    await createHost({ plugins }).run({
      focus: "one",
      journals: new Map([
        ["one", parse(journal).tables],
        ["two", parse(journal).tables],
      ]),
    });
    expect(seen).toEqual(["noted", "marked", "marked", "noted", "marked", "marked"]);
    expect(recording.services).toEqual(["note", "note"]);
    expect(servicesOf(recording)).toEqual(["note"]);
    expect(recording.columns.map((value) => [value.column, value.row, value.text])).toEqual([
      ["writer/mark", 0, "marked"],
      ["writer/mark", 1, "marked"],
      ["writer/mark", 0, "marked"],
      ["writer/mark", 1, "marked"],
    ]);
  });
});

describe("buildTraceData", () => {
  it("decodes the core's tables", async () => {
    const { tables, lines } = await buildTraceData(input);
    expect(tables.tree).toHaveLength(78);
    expect(tables.names).toHaveLength(7);
    expect(tables.transactions.map((row) => [row.dateText, row.statusText, row.payee])).toEqual([
      ["2024-02-01", "cleared", "Example Grocer"],
      ["2024-02-03", "uncleared", "Example Broker"],
    ]);
    expect(tables.transactions.map((row) => row.postings)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(tables.postings.map((row) => row.amount)).toEqual([1, -1, 2, 4]);
    expect(tables.amounts.map((row) => row.text)).toEqual([
      "20.00 SGD",
      "45.00 SGD",
      "5 ACME",
      "20.00 SGD",
      "-100.00 SGD",
    ]);
    expect(tables.directives).toHaveLength(2);
    expect(lines).toHaveLength(12);
    expect(lines.map((tokens) => tokens.map((token) => token.text).join(""))).toEqual(
      source.replace(/\n$/, "").split("\n"),
    );
    expect(tables.tree.filter((row) => row.kind === "posting").map((row) => row.depth)).toEqual([
      2, 2, 2, 2,
    ]);
  });

  it("lists the plugins in run order with what each claimed, wrote and provided", async () => {
    const { plugins } = await buildTraceData(input);
    expect(plugins.map((plugin) => plugin.name)).toEqual(
      builtinConfig.config.plugins.map((plugin) => plugin.name),
    );
    const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]));
    expect(byName.get(accountsPlugin.name)?.claims).toEqual([
      { keyword: "account", directives: [0] },
    ]);
    expect(byName.get(pricesPlugin.name)?.claims).toEqual([{ keyword: "P", directives: [1] }]);
    expect(byName.get(balancingPlugin.name)?.columns).toEqual([
      expect.objectContaining({ table: "posting", row: 1, text: "-45.00 SGD" }),
    ]);
    expect(byName.get(uuidPlugin.name)?.columns).toEqual([
      expect.objectContaining({
        table: "transaction",
        row: 0,
        text: "00000000-0000-4000-8000-000000000001",
      }),
    ]);
    expect(byName.get(uuidPlugin.name)?.reports).toEqual([
      { name: "transactions", rows: 2, kinds: [{ kind: "transaction", count: 2 }] },
    ]);
    expect(plugins.every((plugin) => plugin.does.length > 0)).toBe(true);
    // A service stored from options is noted beside one provided while annotating.
    expect(byName.get(pricesPlugin.name)?.services).toEqual(
      expect.arrayContaining([priceOptionsKey.name, priceTableKey.name]),
    );
    expect(byName.get(formatPlugin.name)?.services).toEqual([formatStyleKey.name]);
    expect(byName.get(commoditiesPlugin.name)?.services).toEqual([
      commodityDeclarationsKey.name,
      commodityStylesKey.name,
    ]);
    for (const plugin of [accountsPlugin, balancingPlugin, commoditiesPlugin]) {
      expect(byName.get(plugin.name)?.rules).toBe(Object.keys(plugin.rules).length);
    }
    expect(byName.get(accountsPlugin.name)?.rules).toBeGreaterThan(0);
    expect(plugins.some((plugin) => plugin.services.length > 0)).toBe(true);
  });

  it("opens on the posting whose amount was left out and the plugin that filled it", async () => {
    const { opening } = await buildTraceData(input);
    expect(opening).toEqual({ posting: 1, plugin: balancingPlugin.name });
  });

  it("is valued by the loader after the journal's latest price", async () => {
    const prices = [...source.matchAll(/^P (\d{4}-\d{2}-\d{2}) /gm)].map((match) => match[1] ?? "");
    expect(prices.length).toBeGreaterThan(0);
    for (const price of prices) {
      expect(clockDate >= price).toBe(true);
    }
    expect((await loader.load()).reports.market.output).toBe(
      (await buildTraceData({ ...input, now: clockDate })).reports.market.output,
    );
  });

  it("values the market balance the same on any day on or after the journal's price", async () => {
    const price = /^P (\d{4}-\d{2}-\d{2}) /m.exec(source)?.[1] ?? "";
    const outputs = await Promise.all(
      [price, input.now, "2031-07-15"].map(async (now) => {
        const data = await buildTraceData({ ...input, now });
        return data.reports.market.output;
      }),
    );
    expect(price).toBe("2024-01-31");
    expect(new Set(outputs).size).toBe(1);
  });

  it("answers the reports as the command-line tool prints them", async () => {
    const { reports } = await buildTraceData(input);
    expect(reports.market.output).toBe(
      [
        "          -45.00 SGD  Assets",
        "         -145.00 SGD    Bank:Checking",
        "          100.00 SGD    Brokerage",
        "           45.00 SGD  Expenses:Groceries",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
    expect(reports.balance.rows.map((row) => row.kind)).toEqual([
      "account",
      "account",
      "account",
      "account",
      "grand-total",
    ]);
    expect(reports.register.rows[1]).toEqual(
      expect.objectContaining({
        account: "Assets:Bank:Checking",
        amounts: [{ commodity: "SGD", quantity: "-45.00" }],
        total: [],
      }),
    );
  });

  it("refuses a journal with a diagnostic and a plugin the overview does not describe", async () => {
    await expect(
      buildTraceData({ ...input, source: "2024-01-01 Shop\n    A  1 SGD\n    B  1 SGD\n" }),
    ).rejects.toThrow(/diagnostics/);
    await expect(buildTraceData({ ...input, source: "@@@\n" })).rejects.toThrow(/diagnostics/);
    const withoutAccounts = pluginsPage
      .split("\n")
      .filter((line) => !line.includes(`[\`${accountsPlugin.name}\`]`))
      .join("\n");
    await expect(buildTraceData({ ...input, pluginsPage: withoutAccounts })).rejects.toThrow(
      accountsPlugin.name,
    );
    const withoutSentence = herePage
      .split("\n")
      .filter((line) => !line.startsWith(`| \`${accountsPlugin.name}\``))
      .join("\n");
    await expect(buildTraceData({ ...input, herePage: withoutSentence })).rejects.toThrow(
      new RegExp(`no sentence for ${accountsPlugin.name}`),
    );
    await expect(
      buildTraceData({ ...input, herePage: `${herePage}| \`extra\` | Did more. |\n` }),
    ).rejects.toThrow(/did not run: extra/);
    // A copy of the accounts row under another name, so it fits however many columns the table has.
    const withExtra = pluginsPage.replace(
      /^\| \[`accounts`\]\([^)]*\)(.*)$/m,
      "$&\n| [`extra`](extra.md)$1",
    );
    await expect(buildTraceData({ ...input, pluginsPage: withExtra })).rejects.toThrow(
      /did not run: extra/,
    );
  });
});

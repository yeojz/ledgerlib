/*
 * Each sentence of plugins-here.md is a claim about home.journal. These tests check the claims
 * against the journal and the run, so a changed journal or plugin cannot leave a sentence false.
 */
import { readFileSync } from "node:fs";
import { createMemoryStore } from "@ledgerlib/store";
import { createOrchestrator, builtinConfig } from "@ledgerlib/orchestrator";
import { createHost, parse, type Plugin } from "@ledgerlib/core";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  formatPlugin,
  instrumentsPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  lotsPlugin,
  pricesPlugin,
  printPlugin,
  assignUuids,
  readFormatStyle,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
} from "@ledgerlib/plugins";
import { tagsOfComment } from "@ledgerlib/plugins/internal";
import { beforeAll, describe, expect, it } from "vitest";
import { buildTraceData } from "./trace-data.ts";
import type { PluginFacts, TraceData } from "./trace-types.ts";

const source = readFileSync(new URL("home.journal", import.meta.url), "utf8");
let data: TraceData;

beforeAll(async () => {
  data = await buildTraceData({
    file: "home.journal",
    source,
    pluginsPage: readFileSync(new URL("../../plugins/index.md", import.meta.url), "utf8"),
    herePage: readFileSync(new URL("plugins-here.md", import.meta.url), "utf8"),
    now: "2024-03-01",
  });
});

const factsOf = (plugin: Plugin): PluginFacts => {
  const found = data.plugins.find((entry) => entry.name === plugin.name);
  if (found === undefined) {
    throw new Error(`No facts for ${plugin.name}`);
  }
  return found;
};
/** The sentence as a reader sees it, without the backticks around code. */
const sentenceOf = (plugin: Plugin): string =>
  factsOf(plugin)
    .here.map((piece) => piece.text)
    .join("");
const handed = (plugin: Plugin, keyword: string): readonly number[] =>
  factsOf(plugin).claims.find((claim) => claim.keyword === keyword)?.directives ?? [];
const numberWords = ["no", "one", "two", "three", "four", "five", "six"];
const payeeOf = (transaction: number): string => data.tables.transactions[transaction]?.payee ?? "";
const amountsOf = (row: { readonly amounts: readonly { quantity: string; commodity: string }[] }) =>
  row.amounts.map((amount) => `${amount.quantity} ${amount.commodity}`);
const kindCount = (plugin: Plugin, kind: string): number =>
  factsOf(plugin)
    .reports.flatMap((report) => report.kinds)
    .find((entry) => entry.kind === kind)?.count ?? 0;

describe("plugins-here.md", () => {
  it("has a sentence for every plugin that ran", () => {
    expect(data.plugins.every((plugin) => plugin.here.length > 0)).toBe(true);
  });

  it("commodities: no commodity line, so amounts show as they are written", () => {
    expect(handed(commoditiesPlugin, "commodity")).toEqual([]);
    expect(sentenceOf(commoditiesPlugin)).toContain("no commodity line");
    expect(sentenceOf(commoditiesPlugin)).toContain("shown the way its amounts are written");
    // Each posting's amount is printed by the register exactly as the journal writes it.
    for (const posting of data.tables.postings) {
      const amount = data.tables.amounts[posting.amount];
      if (amount !== undefined) {
        const tree = data.tables.tree[amount.row];
        expect(data.reports.register.output).toContain(source.slice(tree?.start, tree?.end));
      }
    }
  });

  it("accounts: one account line, declaring the account it names", () => {
    const lines = handed(accountsPlugin, "account");
    expect(lines).toHaveLength(1);
    const row = data.tables.directives[lines[0] ?? -1];
    const tree = data.tables.tree[row?.row ?? -1];
    const declared = source
      .slice(tree?.start, tree?.end)
      .replace(/^account\s+/, "")
      .trim();
    expect(sentenceOf(accountsPlugin)).toContain("the one account line");
    expect(sentenceOf(accountsPlugin)).toContain(`declares ${declared}`);
    // The tree the balance adds up: a parent row, then the accounts under it one level deeper.
    const balanceRows = data.reports.balance.rows;
    expect(balanceRows.find((entry) => entry.account === "Assets")?.depth).toBe(0);
    expect(
      balanceRows
        .filter((entry) => entry.account?.startsWith("Assets:"))
        .map((entry) => entry.depth),
    ).toEqual([1, 1]);
    expect(sentenceOf(accountsPlugin)).toContain("built the tree of accounts the balance adds up");
  });

  it("balancing: the one amount it filled, on that transaction, and every transaction balanced", () => {
    const filled = factsOf(balancingPlugin).columns;
    expect(filled).toHaveLength(1);
    const value = filled[0];
    const posting = data.tables.postings[value?.row ?? -1];
    expect(posting?.amount).toBe(-1);
    const sentence = sentenceOf(balancingPlugin);
    expect(sentence).toContain(
      `${payeeOf(posting?.transaction ?? -1)} transaction, ${value?.text}`,
    );
    // The build refuses any diagnostic, an unbalanced transaction among them.
    expect(data.tables.transactions).toHaveLength(2);
    expect(sentence).toContain("both transactions in balance");
  });

  it("journal-references: one journal, and no account with a journal tag", async () => {
    expect(source).not.toMatch(/;\s*journal\s*:/i);
    expect(factsOf(journalReferencesPlugin).columns).toEqual([]);
    // The plugin's own answer: no posting refers to another journal, and no pair was found.
    const tables = parse(source).tables;
    const run = await createHost(builtinConfig.config).run({
      focus: "home",
      journals: new Map([["home", tables]]),
    });
    const postings = run.useIn("home", journalReferencesKey);
    expect(postings.pairs).toEqual([]);
    const all = tables.transactions.flatMap((transaction) => transaction.postings);
    expect(all.every((posting) => postings.referenceOf(posting) === undefined)).toBe(true);
    expect(sentenceOf(journalReferencesPlugin)).toContain(
      "so there were no postings between journals to match",
    );
    expect(sentenceOf(journalReferencesPlugin)).toContain("read on its own");
    expect(sentenceOf(journalReferencesPlugin)).toContain("no account has a journal tag");
  });

  it("tags: the comment tags it read, and no tag line", () => {
    expect(handed(tagsPlugin, "tag")).toEqual([]);
    const tagged = parse(source).tables.transactions.map((transaction) =>
      transaction.comments.flatMap((comment) => tagsOfComment(comment).map((tag) => tag.key)),
    );
    expect(tagged).toEqual([["UUID"], []]);
    expect(sentenceOf(tagsPlugin)).toContain(`the UUID tag in the ${payeeOf(0)} transaction`);
    expect(sentenceOf(tagsPlugin)).toContain("no tag line");
  });

  it("prices: the one P line, and the value balance -V gives the holding", () => {
    const lines = handed(pricesPlugin, "P");
    expect(lines).toHaveLength(1);
    expect(sentenceOf(pricesPlugin)).toContain("Read the one P line");
    const tree = data.tables.tree[data.tables.directives[lines[0] ?? -1]?.row ?? -1];
    const [, date, commodity] = source.slice(tree?.start, tree?.end).split(/\s+/);
    const held = data.reports.balance.rows.find((row) => row.account === "Assets:Brokerage");
    const valued = data.reports.market.rows.find((row) => row.account === "Assets:Brokerage");
    const sentence = sentenceOf(pricesPlugin);
    expect(sentence).toContain(`the price of ${commodity} on ${date}`);
    expect(sentence).toContain(
      `value the ${amountsOf(held ?? { amounts: [] }).join("")} in Assets:Brokerage at ${amountsOf(valued ?? { amounts: [] }).join("")}`,
    );
  });

  it("uuid: which transactions carry a uuid and which do not", () => {
    const named = new Set(factsOf(uuidPlugin).columns.map((value) => value.row));
    expect([...named]).toEqual([0]);
    expect(data.tables.transactions).toHaveLength(2);
    expect(sentenceOf(uuidPlugin)).toContain(`a uuid on the ${payeeOf(0)} transaction`);
    expect(sentenceOf(uuidPlugin)).toContain(`none on the ${payeeOf(1)} one`);
    // What `ledgerlib uuid` prints: the command calls assignUuids on the journal's tables.
    const assigned = assignUuids(
      parse(source).tables,
      () => "00000000-0000-4000-8000-000000000002",
    );
    const broker = assigned.slice(assigned.indexOf(payeeOf(1)));
    expect(broker).toContain("UUID: 00000000-0000-4000-8000-000000000002");
    expect(assigned.match(/UUID:/g)).toHaveLength(2);
    expect(sentenceOf(uuidPlugin)).toContain("ledgerlib uuid would add it");
  });

  it("balance: its rows are the accounts and a grand total", () => {
    const accounts = kindCount(balancePlugin, "account");
    expect(kindCount(balancePlugin, "grand-total")).toBe(1);
    expect(sentenceOf(balancePlugin)).toContain(
      `${numberWords[accounts]} accounts and a grand total`,
    );
  });

  it("register: one row per posting", () => {
    const rows = kindCount(registerPlugin, "posting");
    expect(rows).toBe(data.tables.postings.length);
    expect(sentenceOf(registerPlugin)).toContain(`each of the ${numberWords[rows]} postings`);
    // A running total: each row's total is the one before it plus the row's own amount.
    const register = data.reports.register.rows;
    expect(amountsOf({ amounts: register[0]?.total ?? [] })).toEqual(
      amountsOf(register[0] ?? { amounts: [] }),
    );
    expect(amountsOf({ amounts: register.at(-1)?.total ?? [] })).toEqual(
      amountsOf(data.reports.balance.rows.at(-1) ?? { amounts: [] }),
    );
    expect(sentenceOf(registerPlugin)).toContain("with a running total");
  });

  it("lots: the one lot opened, and nothing sold", async () => {
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ "home.journal": source }),
      config: builtinConfig,
      now: () => new Date("2024-03-01T00:00:00Z"),
    });
    const rows =
      (await orchestrator.lots({ journals: [{ name: "home", address: "home.journal" }] })).rows ??
      [];
    const lots = rows.filter((row) => row.kind === "lot");
    expect(lots).toHaveLength(1);
    expect(rows.some((row) => row.kind === "disposal")).toBe(false);
    expect(rows.find((row) => row.kind === "realised-gain")?.["amounts"]).toEqual([]);
    const lot = lots[0] as unknown as {
      quantity: { quantity: string; commodity: string };
      price: { quantity: string; commodity: string };
    };
    expect(sentenceOf(lotsPlugin)).toContain(
      `one lot, ${lot.quantity.quantity} ${lot.quantity.commodity} bought at ${lot.price.quantity} ${lot.price.commodity}. Nothing was sold`,
    );
    expect(sentenceOf(lotsPlugin)).toContain("so there is no realised gain");
  });

  it("instruments: no placement", () => {
    expect(kindCount(instrumentsPlugin, "placement")).toBe(0);
    expect(source).not.toMatch(/;\s*instrument\s*:/i);
    expect(sentenceOf(instrumentsPlugin)).toContain(
      "No account here is tagged as a deposit, bill or bond",
    );
    expect(sentenceOf(instrumentsPlugin)).toContain("lists no placement");
  });

  it("format: the journal declares no formatter style", () => {
    // What `ledgerlib format` prints: with no style declared, the command prints the source as read.
    const tables = parse(source).tables;
    expect(readFormatStyle(tables, "home").style).toBeUndefined();
    expect(tables.source).toBe(source);
    expect(sentenceOf(formatPlugin)).toContain("prints it as it is written");
    expect(sentenceOf(formatPlugin)).toContain("declares no formatter style");
  });

  it("print: both transactions as written, with no directive", async () => {
    expect(kindCount(printPlugin, "printed-transaction")).toBe(2);
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ "home.journal": source }),
      config: builtinConfig,
      now: () => new Date(2024, 2, 1),
    });
    const printed = await orchestrator.print({
      journals: [{ name: "home", address: "home.journal" }],
    });
    const transactions = parse(source).tables.transactions.map((transaction) =>
      source.slice(transaction.start, transaction.end).replace(/\n?$/, "\n"),
    );
    expect(printed.output).toBe(transactions.join("\n"));
    expect(printed.output).not.toMatch(/^(account|P) /m);
    expect(sentenceOf(printPlugin)).toContain("both transactions, each printed as it is written");
  });
});

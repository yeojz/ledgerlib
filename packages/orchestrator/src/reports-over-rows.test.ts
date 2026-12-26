import { parse } from "@ledgerlib/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { Orchestrator, Response, JournalInput, LoadedConfig } from "./types.js";
import { lineIssuesOf } from "./diagnostics.js";

/*
 * Reading `tables.transactions` makes a view of every transaction and keeps them for as long as
 * the tables live, and reading `tables.entries` reads it. The built-in plugins a balance,
 * register or lots run reaches walk the transactions table's rows instead and make one
 * transaction's view only where they need it, and the orchestrator lists a journal's ledgerlib lines from
 * the tree's rows, so none of those runs reads either array. Counted by wrapping both getters of
 * every JournalTables.
 */

const prototype: object = Object.getPrototypeOf(parse("").tables) as object;
const guarded = ["transactions", "entries"] as const;
const originals = new Map(
  guarded.map((name) => [name, Object.getOwnPropertyDescriptor(prototype, name)] as const),
);
const reads = { transactions: 0, entries: 0 };

beforeEach(() => {
  for (const name of guarded) {
    const original = originals.get(name);
    const get = original?.get;
    if (get === undefined) {
      throw new Error(`JournalTables has no ${name} getter`);
    }
    reads[name] = 0;
    Object.defineProperty(prototype, name, {
      ...original,
      get(this: unknown) {
        reads[name] += 1;
        return get.call(this) as unknown;
      },
    });
  }
});

afterEach(() => {
  for (const name of guarded) {
    const original = originals.get(name);
    if (original !== undefined) {
      Object.defineProperty(prototype, name, original);
    }
  }
});

const loaded: LoadedConfig = {
  source: { kind: "built-in" },
  config: { plugins: [...builtinPlugins.values()] },
};

// Elided amounts, costs, lots, prices, a uuid and two transactions balancing refuses, so its diagnostics run too.
const source = [
  "P 2026-01-01 XYZ 10 SGD",
  "",
  "2026-01-02 Opening",
  "    ; UUID: 00000000-0000-4000-8000-000000000001",
  "    Assets:Bank:Checking  1000 SGD",
  "    Equity:Opening",
  "",
  "2026-01-03 Buy",
  "    Assets:Brokerage  10 XYZ {10 SGD}",
  "    Assets:Bank:Checking",
  "",
  "2026-01-04 Sell",
  "    Assets:Brokerage  -4 XYZ {10 SGD} @ 12 SGD",
  "    Assets:Bank:Checking  48 SGD",
  "    Income:Gains",
  "",
  "2026-01-05 Groceries",
  "    Expenses:Food  20 SGD",
  "    Assets:Bank:Checking  -15 SGD",
  "",
  "2026-01-06 Exchange",
  "    Assets:Wallet  5 ABC @ 2 SGD",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const journals: readonly [JournalInput, ...JournalInput[]] = [
  { name: "main", address: "main.journal" },
];

function orchestratorOf(
  files: Readonly<Record<string, string>> = { "main.journal": source },
): Orchestrator {
  return createOrchestrator({
    newUuid: () => "00000000-0000-4000-8000-000000000099",
    store: createMemoryStore(files),
    config: loaded,
    now: () => new Date("2026-02-01T00:00:00Z"),
  });
}

// The ledgerlib lines a journal opens with are comments to ledger, so the journal reads as before.
const withFrontmatter = [
  "#ledgerlib plugin uses accounts",
  "#ledgerlib rule balancing/unbalanced error",
  "",
  source,
].join("\n");

// The personal journal's household account refers to the household journal, which holds the counterpart.
const referenceFiles: Readonly<Record<string, string>> = {
  "personal.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Assets:Bank:Checking",
    "account Assets:Shared:Household",
    "    ; journal: household",
    "",
    "2026-01-02 Contribution",
    "    Assets:Shared:Household  100 SGD",
    "    Assets:Bank:Checking",
    "",
    "2026-01-03 Groceries",
    "    Expenses:Food  20 SGD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
  "household.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Assets:Bank:Checking",
    "account Equity:Contributions:Personal",
    "    ; journal: personal",
    "",
    "2026-01-02 Contribution",
    "    Assets:Bank:Checking  100 SGD",
    "    Equity:Contributions:Personal",
    "",
  ].join("\n"),
};

const set: readonly [JournalInput, ...JournalInput[]] = [
  { name: "personal", address: "personal.journal" },
  { name: "household", address: "household.journal" },
];

const setRuns: readonly (readonly [string, (orchestrator: Orchestrator) => Promise<Response>])[] = [
  ["balance", (orchestrator) => orchestrator.balance({ journals: set })],
  ["register", (orchestrator) => orchestrator.register({ journals: set })],
];

const runs: readonly (readonly [string, (orchestrator: Orchestrator) => Promise<Response>])[] = [
  ["balance", (orchestrator) => orchestrator.balance({ journals })],
  ["balance at market value", (orchestrator) => orchestrator.balance({ journals, market: true })],
  ["register", (orchestrator) => orchestrator.register({ journals })],
  ["register by month", (orchestrator) => orchestrator.register({ journals, interval: "monthly" })],
  ["lots", (orchestrator) => orchestrator.lots({ journals })],
  ["validate", (orchestrator) => orchestrator.validate({ journals })],
];

describe("reports over the transactions table's rows", () => {
  it.each(runs)("a %s run never makes the array of transaction views", async (_, run) => {
    const response = await run(orchestratorOf());
    expect(lineIssuesOf(response.diagnostics).map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/elided-against-lot-price",
      "balancing/unbalanced",
    ]);
    expect(reads).toEqual({ transactions: 0, entries: 0 });
  });

  it.each(runs)(
    "a %s run over a journal that opens with ledgerlib lines never makes either array",
    async (_, run) => {
      const response = await run(orchestratorOf({ "main.journal": withFrontmatter }));
      expect(lineIssuesOf(response.diagnostics).map((diagnostic) => diagnostic.code)).toEqual([
        "balancing/elided-against-lot-price",
        "balancing/unbalanced",
      ]);
      expect(reads).toEqual({ transactions: 0, entries: 0 });
    },
  );

  it.each(setRuns)(
    "a %s run over a journal that posts to a journal reference never makes either array",
    async (_, run) => {
      const response = await run(orchestratorOf(referenceFiles));
      expect(response.diagnostics).toEqual([]);
      expect(reads).toEqual({ transactions: 0, entries: 0 });
    },
  );

  it("counts a read of either array, so a zero above is not a miss", () => {
    const { tables } = parse(source);
    expect(tables.transactions).toHaveLength(5);
    expect(tables.entries).toHaveLength(6);
    expect(reads).toEqual({ transactions: 2, entries: 1 });
  });
});

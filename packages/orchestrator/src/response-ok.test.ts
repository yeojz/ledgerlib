import { definePlugin, type Plugin } from "@ledgerlib/core";
import { createMemoryStore, JournalStoreError, type JournalStore } from "@ledgerlib/store";
import { describe, expect, it } from "vitest";
import { expectOkAsDiagnosticsSay } from "../test-support/response-ok.js";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import type {
  Response,
  JournalInput,
  LoadedConfig,
  Orchestrator,
  TransactionFields,
} from "./types.js";

const address = "main.journal";
const journals: readonly [JournalInput] = [{ name: "main", address }];

const balanced = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const unbalanced =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening  -90.00 USD\n";

const lunch: TransactionFields = {
  date: "2024-01-04",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "15", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const warns = definePlugin({
  name: "always-warns",
  rules: { noisy: { description: "Warns on every journal.", severity: "warning" } },
  validate(context) {
    context.diagnose("noisy", { start: 0, end: 1 }, "Look at this.");
  },
});

const fails = definePlugin({
  name: "always-fails",
  validate() {
    throw new Error("The plugin failed.");
  },
});

function withPlugins(...plugins: readonly Plugin[]): LoadedConfig {
  return {
    source: { kind: "built-in" },
    config: { plugins: [...builtinConfig.config.plugins, ...plugins] },
  };
}

const noPlugins: LoadedConfig = { source: { kind: "built-in" }, config: { plugins: [] } };

/** The built-in plugins with a transactions report that gives every row and no row count. */
const everyRow: LoadedConfig = {
  source: { kind: "built-in" },
  config: {
    plugins: [
      ...builtinConfig.config.plugins.filter((plugin) => !("transactions" in plugin.reports)),
      definePlugin({
        name: "every-row",
        reports: { transactions: () => ({ text: "", rows: [] }) },
      }),
    ],
  },
};

function orchestratorOver(store: JournalStore, loaded: LoadedConfig = builtinConfig): Orchestrator {
  return createOrchestrator({
    store,
    config: loaded,
    now: () => new Date(2025, 0, 2),
    newUuid: () => "00000000-0000-4000-8000-000000000001",
  });
}

function over(text: string, loaded?: LoadedConfig): Orchestrator {
  return orchestratorOver(createMemoryStore({ [address]: text }), loaded);
}

const refusing: JournalStore = {
  ...createMemoryStore({ [address]: balanced }),
  list: () => Promise.reject(new JournalStoreError("store/failed", "The folder is gone.")),
  write: () => Promise.reject(new JournalStoreError("journal/unwritable", "It is read only.")),
};

/** One answer from each response the orchestrator builds, by the path that builds it. */
const answers: readonly (readonly [string, () => Promise<Response>])[] = [
  ["validate, clean", () => over(balanced).validate({ journals })],
  ["validate, with an error", () => over(unbalanced).validate({ journals })],
  ["a report", () => over(balanced).balance({ journals })],
  ["a report with a warning", () => over(balanced, withPlugins(warns)).balance({ journals })],
  ["a report refused for an error", () => over(unbalanced).balance({ journals })],
  ["a page", () => over(balanced).transactions({ journals, offset: 0, limit: 1 })],
  ["a report's own refusal", () => over(balanced).balance({ journals, patterns: ["("] })],
  ["a request refused by its shape", () => over(balanced).balance({ journals: [] } as never)],
  ["a page refused", () => over(balanced).transactions({ journals, offset: 1.5, limit: 1 })],
  [
    "a page of a report that gives every row",
    () => over(balanced, everyRow).transactions({ journals, offset: 0, limit: 1 }),
  ],
  [
    "a missing journal",
    () => over(balanced).validate({ journals: [{ name: "x", address: "x.journal" }] }),
  ],
  ["a rule listing", () => over(balanced).rules()],
  ["a plugin listing", () => over(balanced).plugins()],
  ["a journal address listing", () => over(balanced).journalAddresses()],
  ["a journal address listing refused", () => orchestratorOver(refusing).journalAddresses()],
  ["a fault inside a run", () => over(balanced, withPlugins(fails)).validate({ journals })],
  [
    "a config missing the plugin a report needs",
    () => over(balanced, noPlugins).lots({ journals }),
  ],
  [
    "a config missing the plugin a write needs",
    () =>
      over(balanced, noPlugins).replaceTransaction({
        journals,
        uuid: "00000000-0000-4000-8000-000000000002",
        transaction: lunch,
      }),
  ],
  ["a write", () => over(balanced).appendTransaction({ journals, transaction: lunch })],
  [
    "a write with a warning",
    () => over(balanced, withPlugins(warns)).appendTransaction({ journals, transaction: lunch }),
  ],
  [
    "a write refused for an error",
    () => over(unbalanced).appendTransaction({ journals, transaction: lunch }),
  ],
  [
    "a write already in the journal",
    () =>
      over(`account Assets:Cash\n${balanced}`).declareAccount({ journals, account: "Assets:Cash" }),
  ],
  [
    "a write at a moved version",
    () =>
      over(balanced).appendTransaction({ journals, transaction: lunch, expectedVersion: "stale" }),
  ],
  [
    "a write the store refuses",
    () => orchestratorOver(refusing).appendTransaction({ journals, transaction: lunch }),
  ],
  [
    "a write refused by its request",
    () =>
      over(balanced).appendTransaction({ journals, transaction: lunch, decimalMark: "," } as never),
  ],
];

describe("a response's ok", () => {
  it.each(answers)("says what its diagnostics say, for %s", async (_, answer) => {
    expectOkAsDiagnosticsSay(await answer());
  });

  it("covers an answer of each kind of diagnostic", async () => {
    const all = await Promise.all(answers.map(([, answer]) => answer()));
    const seen = new Set(
      all.flatMap(({ diagnostics }) =>
        diagnostics.map((diagnostic) =>
          diagnostic.on === "line" ? `line/${diagnostic.severity}` : diagnostic.kind,
        ),
      ),
    );
    expect([...seen].toSorted()).toEqual([
      "config",
      "journal",
      "line/error",
      "line/warning",
      "request",
      "server",
      "store",
    ]);
  });
});

// The MCP server and --json print a response's keys in the order it holds them, so the one list
// stays where `diagnostics` always was: before `written`, `command` and `journals` on a write.
describe("a response's keys", () => {
  it.each([
    [
      "a report",
      () => over(balanced).balance({ journals }),
      ["ok", "command", "output", "rows", "diagnostics", "journals"],
    ],
    [
      "a report refused for an error",
      () => over(unbalanced).balance({ journals }),
      ["ok", "command", "diagnostics", "journals"],
    ],
    [
      "a write",
      () => over(balanced).appendTransaction({ journals, transaction: lunch }),
      ["ok", "output", "rows", "diagnostics", "written", "command", "journals"],
    ],
    [
      "a write already in the journal",
      () =>
        over(`account Assets:Cash\n${balanced}`).declareAccount({
          journals,
          account: "Assets:Cash",
        }),
      ["ok", "diagnostics", "written", "command", "journals"],
    ],
    [
      "a write refused for an error",
      () => over(unbalanced).appendTransaction({ journals, transaction: lunch }),
      ["ok", "diagnostics", "command", "journals"],
    ],
    [
      "a write refused before it is planned",
      () =>
        over(balanced).appendTransaction({
          journals,
          transaction: lunch,
          expectedVersion: "stale",
        }),
      ["ok", "diagnostics", "command", "journals"],
    ],
  ] as const)("come in the order they always have, for %s", async (_, answer, keys) => {
    expect(Object.keys(await answer())).toEqual(keys);
  });
});

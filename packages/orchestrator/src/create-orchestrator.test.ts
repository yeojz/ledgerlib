import { createHost, definePlugin, parse, type Config, type Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import {
  JournalStoreError,
  createMemoryStore,
  versionOfText,
  type JournalStore,
} from "@ledgerlib/store";
import type {
  Orchestrator,
  BalanceRequest,
  ConfigSource,
  Response,
  LoadedConfig,
  PluginRow,
  RuleRow,
} from "./types.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import { lineIssuesOf, requestIssuesOf } from "./diagnostics.js";

const builtIn: ConfigSource = { kind: "built-in" };
const fixedClock = new Date(2025, 0, 2, 3, 4, 5);
const fixedUuid = () => "00000000-0000-4000-8000-000000000001";
const notWritten: JournalStore["write"] = () => Promise.reject(new Error("not written"));
const notResolved: JournalStore["resolveInclude"] = () => Promise.reject(new Error("not resolved"));

const balanced =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Bank:Checking\n";

const balancedReport = [
  "           87.50 USD  Assets:Bank:Checking",
  "         -100.00 USD  Equity:Opening",
  "           12.50 USD  Expenses:Food",
  "--------------------",
  "                   0",
  "",
].join("\n");

const unbalanced =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening  -90.00 USD\n";

const shares = (price: string) =>
  `P ${price} ACME $30.00\n\n2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n`;

const termDeposit = [
  "account Assets:Bank:Checking",
  "account Assets:Deposits:Term",
  "    ; instrument: deposit",
  "    ; maturity: 2026-07-15",
  "    ; rate: 3.50%",
  "    ; day-count: act/365",
  "    ; compounding: simple",
  "    ; payout: maturity",
  "account Equity:Opening",
  "account Income:Interest",
  "",
  "commodity SGD",
  "",
  "2026-01-01 Opening balance",
  "    Assets:Bank:Checking          SGD 20,000.00",
  "    Equity:Opening",
  "",
  "2026-01-15 Place term deposit",
  "    Assets:Deposits:Term          SGD 10,000.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

function configOf(config: Config, source: ConfigSource = builtIn): LoadedConfig {
  return { source, config };
}

const builtInConfig = configOf({ plugins: [...builtinPlugins.values()] });

function createCountingStore(journals: Readonly<Record<string, string>>): {
  readonly store: JournalStore;
  readonly reads: () => number;
} {
  const inner = createMemoryStore(journals);
  let reads = 0;
  return {
    reads: () => reads,
    store: {
      read(address) {
        reads += 1;
        return inner.read(address);
      },
      write: (write) => inner.write(write),
      list: () => inner.list(),
      resolveInclude: (include) => inner.resolveInclude(include),
    },
  };
}

function createOrchestratorOver(
  journals: Readonly<Record<string, string>>,
  loaded: LoadedConfig = builtInConfig,
  now: () => Date = () => fixedClock,
): Orchestrator {
  return createOrchestrator({
    newUuid: fixedUuid,
    store: createMemoryStore(journals),
    config: loaded,
    now,
  });
}

function createAnnotateCounter(): { readonly plugin: Plugin; readonly calls: () => number } {
  let calls = 0;
  const plugin = definePlugin({
    name: "annotate-counter",
    annotate() {
      calls += 1;
    },
  });
  return { plugin, calls: () => calls };
}

function stopMessages(response: Response): readonly string[] {
  return requestIssuesOf(response.diagnostics).map(({ message }) => message);
}

describe("balance", () => {
  it("answers with the text the report prints for the same journal", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced });
    const response = await orchestrator.balance({
      journals: [{ name: "a", address: "a.journal" }],
    });
    expect(response).toEqual({
      ok: true,
      command: "balance",
      output: balancedReport,
      rows: [
        {
          kind: "account",
          account: "Assets:Bank:Checking",
          depth: 0,
          amounts: [{ commodity: "USD", quantity: "87.50" }],
        },
        {
          kind: "account",
          account: "Equity:Opening",
          depth: 0,
          amounts: [{ commodity: "USD", quantity: "-100.00" }],
        },
        {
          kind: "account",
          account: "Expenses:Food",
          depth: 0,
          amounts: [{ commodity: "USD", quantity: "12.50" }],
        },
        { kind: "grand-total", amounts: [] },
      ],
      diagnostics: [],
      journals: [{ name: "a", address: "a.journal", version: versionOfText(balanced) }],
    });
  });

  it("reads account patterns, payee patterns, dates and depth", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({
      journals: [{ name: "a", source: balanced }],
      patterns: ["Assets"],
      payees: ["lunch"],
      begin: "2024-01",
      end: "2024-02",
      depth: 1,
    });
    expect(response.output).toBe("          -12.50 USD  Assets\n");
  });

  // A parent with two sub-accounts and no postings of its own prints differently as a tree and flat.
  const groceries = [
    "2024-01-02 Example Grocer",
    "    Expenses:Food:Groceries     20.00 USD",
    "    Expenses:Food:Dining        10.00 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("lists accounts by their full names with flat", async () => {
    const orchestrator = createOrchestratorOver({});
    const source = groceries;
    const response = await orchestrator.balance({ journals: [{ name: "a", source }], flat: true });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.output).toBe(
      [
        "          -30.00 USD  Assets:Bank:Checking",
        "           10.00 USD  Expenses:Food:Dining",
        "           20.00 USD  Expenses:Food:Groceries",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
    expect(response.rows?.map((row) => [row["account"], row["depth"]])).toEqual([
      ["Assets:Bank:Checking", 0],
      ["Expenses:Food:Dining", 0],
      ["Expenses:Food:Groceries", 0],
      [undefined, undefined],
    ]);
  });

  it("reads flat false as the tree", async () => {
    const orchestrator = createOrchestratorOver({});
    const journals = [{ name: "a", source: groceries }] as const;
    const tree = [
      "          -30.00 USD  Assets:Bank:Checking",
      "           30.00 USD  Expenses:Food",
      "           10.00 USD    Dining",
      "           20.00 USD    Groceries",
      "--------------------",
      "                   0",
      "",
    ].join("\n");
    expect((await orchestrator.balance({ journals, flat: false })).output).toBe(tree);
    expect((await orchestrator.balance({ journals })).output).toBe(tree);
  });

  it.each([
    [
      { patterns: ["Assets", "Expenses"], payees: ["lunch"] },
      [
        "          -12.50 USD  Assets:Bank:Checking",
        "           12.50 USD  Expenses:Food",
        "--------------------",
        "                   0",
        "",
      ],
    ],
    [
      { patterns: ["Food|Equity"], payees: ["lunch", "opening"] },
      [
        "         -100.00 USD  Equity:Opening",
        "           12.50 USD  Expenses:Food",
        "--------------------",
        "          -87.50 USD",
        "",
      ],
    ],
    [
      { patterns: ["Food", "Equity"], payees: ["lunch", "opening"] },
      [
        "         -100.00 USD  Equity:Opening",
        "           12.50 USD  Expenses:Food",
        "--------------------",
        "          -87.50 USD",
        "",
      ],
    ],
  ])("reads %j as any of the accounts, paid to any of the payees", async (fields, lines) => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({
      journals: [{ name: "a", source: balanced }],
      ...fields,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.output).toBe(lines.join("\n"));
  });

  const refusals: readonly (readonly [Omit<BalanceRequest, "journals">, string])[] = [
    [{ interval: "monthly" }, "The balance report has no intervals"],
    [{ period: "last month" }, '"last" in a period cannot be read'],
    [{ depth: 0 }, '"--depth" needs a whole number of 1 or more'],
    [{ flat: true, depth: 2 }, 'The balance report takes "--flat" or "--depth", not both'],
    [{ sort: "amount" }, '"amount" is not a sort key of the balance report'],
    [{ payees: [""] }, "A payee pattern is empty"],
    [{ patterns: ["@Lunch"] }, "only account patterns are supported"],
    [{ payees: ["lunch|opening"] }, '"lunch|opening" has a "|"'],
    [{ patterns: ["Food@Rail"] }, 'Ledger reads "@" in Food@Rail as starting another query term'],
    [
      { payees: ["Shop:@:x"] },
      'Ledger reads "@" in Shop:@:x as starting another query term, even after a backslash or inside [ ], so it cannot match a "@" in a payee. Write "." in its place to match any one character, as in Shop:.:x.',
    ],
    [
      { payees: ["lunch!opening"] },
      'Ledger reads "!" in lunch!opening as starting another query term',
    ],
  ];

  it.each(refusals)("refuses %j as a request issue", async (fields, message) => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({
      journals: [{ name: "a", source: balanced }],
      ...fields,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/invalid",
        subject: "balance",
        message: expect.stringContaining(message),
      },
    ]);
  });

  it("reads an inline journal as given", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({ journals: [{ name: "a", source: balanced }] });
    expect(response.output).toBe(balancedReport);
  });

  it("matches a direct host run of the same journal", async () => {
    const host = createHost({ plugins: [...builtinPlugins.values()] });
    const result = await host.run(journalSetOf(new Map([["a", parse(balanced)]])));
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({ journals: [{ name: "a", source: balanced }] });
    expect(response.output).toBe(result.report("balance", []).text);
  });

  it("fills the valuation moment from the injected clock", async () => {
    const orchestrator = createOrchestratorOver(
      {},
      builtInConfig,
      () => new Date(2025, 0, 2, 3, 0, 0),
    );
    const response = await orchestrator.balance({
      market: true,
      journals: [{ name: "a", source: shares("2025-01-02 03:00:00") }],
    });
    expect(response.output).toContain("$300  Assets:Brokerage");
  });

  it("does not read the clock when the request gives now", async () => {
    const orchestrator = createOrchestratorOver({}, builtInConfig, () => {
      throw new Error("the clock must not be read");
    });
    const response = await orchestrator.balance({
      market: true,
      now: "2025-01-02",
      journals: [{ name: "a", source: shares("2025-01-02") }],
    });
    expect(response.output).toContain("$300  Assets:Brokerage");
  });

  it("does not read the clock without a valuation", async () => {
    const orchestrator = createOrchestratorOver({}, builtInConfig, () => {
      throw new Error("the clock must not be read");
    });
    const response = await orchestrator.balance({ journals: [{ name: "a", source: balanced }] });
    expect(response.ok).toBe(true);
  });

  it("values at cost with basis", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({
      basis: true,
      journals: [
        {
          name: "a",
          source:
            "2024-01-02 Buy\n    Assets:Brokerage  10 ACME @ $20.00\n    Assets:Bank:Checking  $-200.00\n",
        },
      ],
    });
    expect(response.ok).toBe(true);
    expect(response.output).toContain("$200.00    Brokerage");
    expect(response.output).not.toContain("ACME");
  });
});

describe("register", () => {
  const journal =
    "2024-01-02 Opening\n    Assets:Checking  100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Checking\n";

  it("answers with a period row for each month and account", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.register({
      journals: [{ name: "a", source: journal }],
      patterns: ["checking"],
      interval: "monthly",
    });
    expect(response.output).toBe(
      "2024-01-01 - 2024-01-31         Assets:Checking           87.50 USD    87.50 USD\n",
    );
    expect(response.rows).toEqual([
      {
        kind: "period",
        begin: "2024-01-01",
        end: "2024-02-01",
        account: "Assets:Checking",
        amounts: [{ commodity: "USD", quantity: "87.50" }],
        total: [{ commodity: "USD", quantity: "87.50" }],
      },
    ]);
  });

  it("refuses an interval given twice", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.register({
      journals: [{ name: "a", source: journal }],
      period: "weekly in 2024",
      interval: "monthly",
    });
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(
      "An interval can be given only once",
    );
  });

  it("shows only the accounts matching a pattern", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.register({
      patterns: ["checking"],
      journals: [{ name: "a", source: journal }],
    });
    expect(response.output).toBe(
      [
        "2024-01-02 Opening              Assets:Checking          100.00 USD   100.00 USD",
        "2024-01-03 Lunch                Assets:Checking          -12.50 USD    87.50 USD",
        "",
      ].join("\n"),
    );
  });

  it("reads a pattern that looks like a flag", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.register({
      market: true,
      now: "2025-01-01",
      patterns: ["-V"],
      journals: [
        { name: "a", source: "2024-01-02 Opening\n    Assets:-V  5 SGD\n    Equity:Opening\n" },
      ],
    });
    expect(response.output).toContain("Assets:-V");
  });

  it("shows every posting without patterns", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.register({ journals: [{ name: "a", source: journal }] });
    expect(response.output).toContain("Equity:Opening");
  });
});

describe("lots", () => {
  it("prints the open lots", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.lots({
      patterns: ["brokerage"],
      journals: [
        {
          name: "a",
          source:
            "account Assets:Brokerage\n    ; booking: fifo\n\n2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME @ $20.00\n    Assets:Bank:Checking  $-200.00\n",
        },
      ],
    });
    expect(response.ok).toBe(true);
    expect(response.output).toContain("Assets:Brokerage");
  });
});

describe("instruments", () => {
  it("reports to the injected clock's date when the request gives none", async () => {
    const orchestrator = createOrchestratorOver(
      {},
      builtInConfig,
      () => new Date(2026, 3, 15, 9, 30, 0),
    );
    const response = await orchestrator.instruments({
      journals: [{ name: "a", source: termDeposit }],
    });
    expect(response.ok).toBe(true);
    expect(response.output).toContain("Instruments as of 2026-04-15\n");
  });

  it("reports to the date the request gives", async () => {
    const orchestrator = createOrchestratorOver({}, builtInConfig, () => {
      throw new Error("the clock must not be read");
    });
    const response = await orchestrator.instruments({
      now: "2026-04-15",
      journals: [{ name: "a", source: termDeposit }],
    });
    expect(response.output).toContain("Instruments as of 2026-04-15\n");
  });

  it("reports to the clock's date when a valuation is requested without now", async () => {
    const orchestrator = createOrchestratorOver(
      {},
      builtInConfig,
      () => new Date(2026, 3, 15, 9, 30, 0),
    );
    const response = await orchestrator.instruments({
      market: true,
      journals: [{ name: "a", source: termDeposit }],
    });
    expect(response.output).toContain("Instruments as of 2026-04-15\n");
  });
});

describe("validate", () => {
  it("is ok without output for a clean journal", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced });
    expect(
      await orchestrator.validate({ journals: [{ name: "a", address: "a.journal" }] }),
    ).toEqual({
      ok: true,
      command: "validate",
      diagnostics: [],
      journals: [{ name: "a", address: "a.journal", version: versionOfText(balanced) }],
    });
  });

  it("is not ok for a journal with an error, and says where it is", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": unbalanced });
    const response = await orchestrator.validate({
      journals: [{ name: "a", address: "a.journal" }],
    });
    expect(response.ok).toBe(false);
    expect(response.output).toBeUndefined();
    expect(response.diagnostics).toEqual([
      {
        on: "line",
        journal: "a",
        address: "a.journal",
        line: 1,
        column: 1,
        severity: "error",
        code: "balancing/unbalanced",
        message: expect.stringContaining("off by"),
      },
    ]);
  });
});

describe("diagnostics", () => {
  it("leaves address out for an inline journal", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.validate({ journals: [{ name: "a", source: unbalanced }] });
    expect(response.diagnostics).toHaveLength(1);
    expect(response.diagnostics[0]).not.toHaveProperty("address");
    expect(response.diagnostics[0]).toMatchObject({ journal: "a", line: 1, column: 1 });
  });

  it("gives an error diagnostic no output, not ok, and the issue journal/has-errors", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.balance({ journals: [{ name: "a", source: unbalanced }] });
    expect(response.ok).toBe(false);
    expect(response.output).toBeUndefined();
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/has-errors",
        subject: "a",
        message:
          "a has an error, so balance did not run. Fix the errors the diagnostics list, then try again.",
      },
    ]);
    expect(response.journals).toEqual([{ name: "a" }]);
  });

  it("answers validate on a journal with an error with its diagnostics and no issue", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.validate({ journals: [{ name: "a", source: unbalanced }] });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.diagnostics).toHaveLength(1);
  });

  it("locates a parse diagnostic by line and column", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.validate({
      journals: [
        {
          name: "a",
          source:
            "2024-13-45 Impossible date\n    Expenses:Food  10.00 USD\n    Assets:Bank:Savings\n",
        },
      ],
    });
    expect(response.diagnostics).toEqual([
      expect.objectContaining({
        line: 1,
        column: 1,
        severity: "error",
        code: "syntax/invalid-date",
      }),
    ]);
  });

  it("puts a journal's parse and run diagnostics in source order, journals in set order", async () => {
    const orchestrator = createOrchestratorOver({});
    const response = await orchestrator.validate({
      journals: [
        { name: "first", source: unbalanced },
        {
          name: "second",
          source: `${unbalanced}\n2024-13-45 Impossible date\n    Expenses:Food  10.00 USD\n    Assets:Bank:Savings\n`,
        },
      ],
    });
    expect(
      lineIssuesOf(response.diagnostics).map(({ journal, line, code }) => [journal, line, code]),
    ).toEqual([
      ["first", 1, "balancing/unbalanced"],
      ["second", 1, "balancing/unbalanced"],
      ["second", 5, "syntax/invalid-date"],
    ]);
  });

  it("keeps the report when there are only warnings", async () => {
    const warning = definePlugin({
      name: "always-warns",
      rules: { noisy: { description: "Warns on every journal.", severity: "warning" } },
      validate(context) {
        context.diagnose("noisy", { start: 0, end: 1 }, "Look at this.");
      },
    });
    const orchestrator = createOrchestratorOver(
      { "a.journal": balanced },
      configOf({ plugins: [...builtinPlugins.values(), warning] }),
    );
    const response = await orchestrator.balance({
      journals: [{ name: "a", address: "a.journal" }],
    });
    expect(response.ok).toBe(true);
    expect(response.output).toBe(balancedReport);
    expect(response.diagnostics).toEqual([
      {
        on: "line",
        journal: "a",
        address: "a.journal",
        line: 1,
        column: 1,
        severity: "warning",
        code: "always-warns/noisy",
        message: "Look at this.",
      },
    ]);
  });
});

describe("read-only orchestrator", () => {
  const readOnlyDependencies = {
    store: {
      read: createMemoryStore({ "a.journal": balanced }).read,
      list: () => Promise.resolve([]),
      resolveInclude: notResolved,
    },
    config: builtInConfig,
    now: () => fixedClock,
  };

  it("has no write methods when built without a way to make uuids", async () => {
    const orchestrator = createOrchestrator(readOnlyDependencies);
    expect(Object.keys(orchestrator)).not.toContain("appendTransaction");
    expect(Object.keys(orchestrator)).not.toContain("assignUuids");
    const response = await orchestrator.validate({
      journals: [{ name: "a", address: "a.journal" }],
    });
    expect(response.ok).toBe(true);
  });

  it("does not offer a write on the type", () => {
    const orchestrator = createOrchestrator(readOnlyDependencies);
    // @ts-expect-error a read-only orchestrator has no write methods
    expect(orchestrator.appendTransaction).toBeUndefined();
  });

  it("has every method when built with a way to make uuids over a store that writes", () => {
    const orchestrator = createOrchestratorOver({});
    expect(typeof orchestrator.appendTransaction).toBe("function");
    expect(typeof orchestrator.replaceTransaction).toBe("function");
    expect(typeof orchestrator.declareAccount).toBe("function");
    expect(typeof orchestrator.declareCommodity).toBe("function");
    expect(typeof orchestrator.assignUuids).toBe("function");
  });
});

describe("transactions", () => {
  const journals = [{ name: "a", address: "a.journal" }] as const;
  const uuid = "11111111-1111-4111-8111-111111111111";
  const tagged = `2024-01-02 Opening\n    ; UUID: ${uuid}\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n`;

  it("answers with the focus journal's transactions as rows, and as lines of text", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": tagged });
    const response = await orchestrator.transactions({ journals });
    expect(response.ok).toBe(true);
    expect(response.command).toBe("transactions");
    expect(response.rows).toEqual([
      {
        kind: "transaction",
        uuid,
        address: "a.journal",
        line: 1,
        date: "2024-01-02",
        payee: "Opening",
        postings: [
          {
            account: "Assets:Bank:Checking",
            amount: { commodity: "USD", quantity: "100.00" },
          },
          { account: "Equity:Opening" },
        ],
        beyondFields: [],
        lostOnReplace: [],
      },
    ]);
    expect(response.output).toBe(`line 1  2024-01-02  Opening  ${uuid}\n`);
  });

  it("reports a journal with an error without the report", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": unbalanced });
    const response = await orchestrator.transactions({ journals });
    expect(response.ok).toBe(false);
    expect(response.output).toBeUndefined();
  });

  it("reports a configuration with no plugin that provides it", async () => {
    const orchestrator = createOrchestratorOver(
      { "a.journal": tagged },
      configOf({
        plugins: ["commodities", "accounts", "balancing"].map(
          (name) => builtinPlugins.get(name) as Plugin,
        ),
      }),
    );
    const response = await orchestrator.transactions({ journals });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "config",
        code: "config/missing-plugin",
        subject: "the built-in config",
        message:
          'No loaded plugin provides the "transactions" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.',
      },
    ]);
  });
});

describe("issues", () => {
  const journals = [{ name: "a", address: "a.journal" }] as const;

  it("reports an address the store cannot read in the orchestrator's words", async () => {
    const store: JournalStore = {
      read: () => Promise.reject(new Error("ENOENT")),
      write: notWritten,
      list: () => Promise.resolve([]),
      resolveInclude: notResolved,
    };
    const orchestrator = createOrchestrator({
      store,
      config: builtInConfig,
      now: () => fixedClock,
      newUuid: fixedUuid,
    });
    expect(
      await orchestrator.balance({ journals: [{ name: "a", address: "missing.journal" }] }),
    ).toEqual({
      ok: false,
      command: "balance",
      diagnostics: [
        {
          on: "request",
          kind: "store",
          code: "store/failed",
          subject: "missing.journal",
          message:
            "Cannot read missing.journal. Check that the journal store holds it and can read it, then try again.",
        },
      ],
      journals: [{ name: "a", address: "missing.journal" }],
    });
  });

  it("reports a store error's code and message as written", async () => {
    const store: JournalStore = {
      read: () =>
        Promise.reject(
          new JournalStoreError("journal/address-refused", "a.journal is outside the folder."),
        ),
      write: notWritten,
      list: () => Promise.resolve([]),
      resolveInclude: notResolved,
    };
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const response = await orchestrator.validate({ journals });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/address-refused",
        subject: "a.journal",
        message: "a.journal is outside the folder.",
      },
    ]);
  });

  it("stops at the first journal that cannot be read", async () => {
    const counting = createCountingStore({ "a.journal": balanced });
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: counting.store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const response = await orchestrator.validate({
      journals: [
        { name: "a", address: "a.journal" },
        { name: "b", address: "gone.journal" },
        { name: "c", address: "also-gone.journal" },
      ],
    });
    expect(requestIssuesOf(response.diagnostics).map(({ subject }) => subject)).toEqual([
      "gone.journal",
    ]);
    expect(counting.reads()).toBe(2);
  });

  it("reports an invalid pattern before reading any journal", async () => {
    const counting = createCountingStore({ "a.journal": balanced });
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: counting.store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const response = await orchestrator.register({ patterns: ["("], journals });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/invalid",
        subject: "register",
        message: expect.stringMatching(/^"\(" is read as a query word or symbol/),
      },
    ]);
    expect(counting.reads()).toBe(0);
  });

  it("reports a valuation mistake in the command-line tool's words", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced });
    const response = await orchestrator.balance({ now: "soon", market: true, journals });
    expect(requestIssuesOf(response.diagnostics)).toHaveLength(1);
    expect(requestIssuesOf(response.diagnostics)[0]).toMatchObject({
      on: "request",
      kind: "request",
      code: "request/invalid",
      subject: "balance",
    });
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain("--now");
  });

  it("rejects a journal name the command-line tool would reject, in its words", async () => {
    const counting = createCountingStore({ "a.journal": balanced });
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: counting.store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const response = await orchestrator.validate({
      journals: [{ name: "my:books", address: "a.journal" }],
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/invalid",
        subject: "validate",
        message:
          '"my:books" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.',
      },
    ]);
    expect(counting.reads()).toBe(0);
  });

  it("rejects an empty journal list", async () => {
    const orchestrator = createOrchestratorOver({});
    // @ts-expect-error requests arrive as plain data, so an empty list can still reach the orchestrator
    const response = await orchestrator.validate({ journals: [] });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/invalid",
        subject: "validate",
        message: "Give at least one journal to read.",
      },
    ]);
  });

  it("reports a repeated journal name", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced });
    const response = await orchestrator.validate({
      journals: [
        { name: "a", address: "a.journal" },
        { name: "a", source: balanced },
      ],
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/invalid",
        subject: "validate",
        message: 'The journal name "a" is used twice. Give each journal its own name.',
      },
    ]);
  });

  it("reports a report no loaded plugin provides", async () => {
    const orchestrator = createOrchestratorOver(
      { "a.journal": balanced },
      configOf(
        {
          plugins: ["commodities", "accounts", "balancing"].map(
            (name) => builtinPlugins.get(name) as Plugin,
          ),
        },
        { kind: "file", path: "/books/config.ledgerlib" },
      ),
    );
    const response = await orchestrator.balance({ journals });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "config",
        code: "config/missing-plugin",
        subject: "/books/config.ledgerlib",
        message:
          'No loaded plugin provides the "balance" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.',
      },
    ]);
    expect((await orchestrator.validate({ journals })).ok).toBe(true);
  });

  it("reports options from the configuration that a plugin rejects", async () => {
    const strict = definePlugin({
      name: "strict",
      options: {
        names: ["limit"],
        apply(options, context) {
          if (typeof options["limit"] !== "number") {
            context.diagnose("bad-limit", "The limit must be a number.");
          }
          return { value: options, store: () => {} };
        },
      },
      rules: { "bad-limit": { description: "The limit is wrong.", severity: "error" } },
    });
    const orchestrator = createOrchestratorOver(
      { "a.journal": balanced },
      configOf({
        plugins: [...builtinPlugins.values(), strict],
        options: { strict: { limit: "many" } },
      }),
    );
    const response = await orchestrator.validate({ journals });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "config",
        code: "config/invalid",
        subject: "the built-in config",
        message: 'journal "a": The limit must be a number. [strict/bad-limit]',
      },
    ]);
  });

  it("answers config/guarded-rule for an embedder's config that sets a rule below its floor", async () => {
    const orchestrator = createOrchestratorOver(
      { "a.journal": balanced },
      configOf({
        plugins: [...builtinPlugins.values()],
        rules: { "commodities/commodity-alias": "off", "nope/nope": "off" },
      }),
    );
    const response = await orchestrator.validate({ journals });
    expect(
      requestIssuesOf(response.diagnostics).map(({ code, message }) => ({ code, message })),
    ).toEqual([
      {
        code: "config/invalid",
        message: expect.stringContaining('rule setting "nope/nope"'),
      },
      {
        code: "config/guarded-rule",
        message: expect.stringContaining('rule setting "commodities/commodity-alias" is "off"'),
      },
    ]);
  });

  it("reports a bad report argument thrown at report time as a request issue", async () => {
    const orchestrator = createOrchestratorOver({}, builtInConfig);
    const response = await orchestrator.instruments({
      now: "2026-04-15",
      exchange: "",
      journals: [{ name: "a", source: termDeposit }],
    });
    expect(response.ok).toBe(false);
    expect(response.output).toBeUndefined();
    expect(requestIssuesOf(response.diagnostics)[0]).toMatchObject({
      on: "request",
      kind: "request",
      code: "request/invalid",
      subject: "instruments",
    });
  });
});

describe("a configuration the host rejects", () => {
  const broken = configOf(
    { plugins: [builtinPlugins.get("balance") as Plugin] },
    { kind: "file", path: "/books/config.ledgerlib" },
  );
  const issuesLabel = "/books/config.ledgerlib";

  it("answers every command with its issues", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced }, broken);
    const journals = [{ name: "a", address: "a.journal" }] as const;
    const responses = [
      await orchestrator.validate({ journals }),
      await orchestrator.balance({ journals }),
      await orchestrator.register({ journals }),
      await orchestrator.lots({ journals }),
      await orchestrator.instruments({ journals }),
    ];
    for (const response of responses) {
      expect(response.ok).toBe(false);
      expect(requestIssuesOf(response.diagnostics).length).toBeGreaterThan(0);
      for (const issue of requestIssuesOf(response.diagnostics)) {
        expect(issue).toMatchObject({
          on: "request",
          kind: "config",
          code: "config/invalid",
          subject: issuesLabel,
        });
      }
    }
    expect(stopMessages(responses[0] as Response)).toEqual(stopMessages(responses[1] as Response));
  });

  it("answers rules and plugins with the same issues and no listing", async () => {
    const orchestrator = createOrchestratorOver({}, broken);
    const rules = await orchestrator.rules();
    const plugins = await orchestrator.plugins();
    expect(rules).toMatchObject({ ok: false, command: "rules", rows: [] });
    expect(lineIssuesOf(rules.diagnostics)).toEqual([]);
    expect(requestIssuesOf(rules.diagnostics).length).toBeGreaterThan(0);
    expect(plugins).toMatchObject({ ok: false, command: "plugins" });
    expect(lineIssuesOf(plugins.diagnostics)).toEqual([]);
    expect(plugins.rows).toEqual([
      { kind: "config", origin: "file", path: "/books/config.ledgerlib" },
    ]);
    expect(requestIssuesOf(plugins.diagnostics)).toEqual(requestIssuesOf(rules.diagnostics));
  });

  it("reports the configuration before reading any journal", async () => {
    const counting = createCountingStore({});
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: counting.store,
      config: broken,
      now: () => fixedClock,
    });
    const response = await orchestrator.validate({
      journals: [{ name: "a", address: "missing.journal" }],
    });
    expect(requestIssuesOf(response.diagnostics).length).toBeGreaterThan(0);
    for (const issue of requestIssuesOf(response.diagnostics)) {
      expect(issue.kind).toBe("config");
    }
    expect(counting.reads()).toBe(0);
  });
});

describe("rules", () => {
  it("lists each plugin's rules in host order, then the orchestrator's include rules, each with its own severity", async () => {
    const orchestrator = createOrchestratorOver({});
    const listing = await orchestrator.rules();
    expect(listing).toMatchObject({ ok: true, command: "rules", diagnostics: [] });
    const rules = (listing.rows ?? []) as readonly RuleRow[];
    expect(rules).toContainEqual({
      kind: "rule",
      code: "balancing/unbalanced",
      plugin: "balancing",
      description: expect.any(String),
      severity: "error",
    });
    const pluginsInOrder = [...new Set(rules.map(({ plugin }) => plugin))];
    const hostOrder = [...builtinPlugins.keys()].filter((name) => pluginsInOrder.includes(name));
    expect(pluginsInOrder).toEqual([...hostOrder, "include"]);
    expect(
      rules
        .filter(({ plugin }) => plugin === "include")
        .map(({ code, severity }) => `${code}:${severity}`),
    ).toEqual([
      "include/missing:error",
      "include/not-allowed:error",
      "include/unreadable:error",
      "include/ambiguous:error",
      "include/cycle:error",
      "include/limit:error",
      "include/repeated:warning",
      "include/frontmatter:warning",
    ]);
    for (const { code, plugin } of rules) {
      expect(code.startsWith(`${plugin}/`)).toBe(true);
    }
  });

  it("applies the severity the configuration sets", async () => {
    const orchestrator = createOrchestratorOver(
      {},
      configOf({
        plugins: [...builtinPlugins.values()],
        rules: {
          "balancing/unbalanced": "warning",
          "accounts/undeclared-account": "off",
          "include/repeated": "error",
        },
      }),
    );
    const rules = ((await orchestrator.rules()).rows ?? []) as readonly RuleRow[];
    const bySeverity = new Map(rules.map((rule) => [rule.code, rule.severity]));
    expect(bySeverity.get("balancing/unbalanced")).toBe("warning");
    expect(bySeverity.get("accounts/undeclared-account")).toBe("off");
    expect(bySeverity.get("include/repeated")).toBe("error");
  });
});

describe("plugins", () => {
  it("lists the config's origin, then each plugin with its reports, in host order", async () => {
    const orchestrator = createOrchestratorOver({});
    const listing = await orchestrator.plugins();
    expect(listing).toMatchObject({ ok: true, command: "plugins", diagnostics: [] });
    const [config, ...rows] = listing.rows ?? [];
    expect(config).toEqual({ kind: "config", origin: "built-in" });
    const plugins = rows.filter((row): row is PluginRow => row.kind === "plugin");
    expect(plugins).toContainEqual({
      kind: "plugin",
      name: "balance",
      reports: ["balance"],
    });
    expect(plugins.map(({ name }) => name)).toEqual([...builtinPlugins.keys()]);
    expect(plugins.find(({ name }) => name === "commodities")?.reports).toEqual([]);
  });
});

function cachedOrchestrator() {
  const counter = createAnnotateCounter();
  const config: Config = { plugins: [...builtinPlugins.values(), counter.plugin] };
  return { counter, config };
}

function storeListing(list: JournalStore["list"]): JournalStore {
  return {
    read: () => Promise.reject(new Error("not read")),
    write: notWritten,
    list,
    resolveInclude: notResolved,
  };
}

describe("journal addresses", () => {
  const brokenConfig = configOf(
    { plugins: [builtinPlugins.get("balance") as Plugin] },
    { kind: "file", path: "/books/config.ledgerlib" },
  );

  it("lists the store's addresses with no issues", async () => {
    const orchestrator = createOrchestratorOver({ "b.journal": balanced, "a.journal": balanced });
    await expect(orchestrator.journalAddresses()).resolves.toEqual({
      ok: true,
      command: "journal_addresses",
      rows: [
        { kind: "journal-address", address: "a.journal" },
        { kind: "journal-address", address: "b.journal" },
      ],
      diagnostics: [],
      journals: [],
    });
  });

  it("answers even when the config's plugins could not be loaded", async () => {
    const orchestrator = createOrchestratorOver({ "a.journal": balanced }, brokenConfig);
    await expect(orchestrator.journalAddresses()).resolves.toMatchObject({
      ok: true,
      rows: [{ kind: "journal-address", address: "a.journal" }],
      diagnostics: [],
    });
  });

  it("shows a store error's message as a store failure of the journal store", async () => {
    const store = storeListing(() =>
      Promise.reject(new JournalStoreError("store/failed", "The folder is gone.")),
    );
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    await expect(orchestrator.journalAddresses()).resolves.toEqual({
      ok: false,
      command: "journal_addresses",
      rows: [],
      diagnostics: [
        {
          on: "request",
          kind: "store",
          code: "store/failed",
          subject: "the journal store",
          message: "The folder is gone.",
        },
      ],
      journals: [],
    });
  });

  it("words any other rejection in its own message, without the error text", async () => {
    const store = storeListing(() => Promise.reject(new Error("EACCES: /secret/path")));
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const listing = await orchestrator.journalAddresses();
    expect(listing).toEqual({
      ok: false,
      command: "journal_addresses",
      rows: [],
      diagnostics: [
        {
          on: "request",
          kind: "store",
          code: "store/failed",
          subject: "the journal store",
          message:
            "The journals cannot be listed. Check that the journal store can be read, then try again.",
        },
      ],
      journals: [],
    });
  });
});

describe("the run result cache", () => {
  it("runs an unchanged journal once across different questions", async () => {
    const { counter, config } = cachedOrchestrator();
    const counting = createCountingStore({ "a.journal": balanced });
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: counting.store,
      config: configOf(config),
      now: () => fixedClock,
    });
    const journals = [{ name: "a", address: "a.journal" }] as const;
    await orchestrator.balance({ journals });
    const first = counter.calls();
    expect(first).toBeGreaterThan(0);
    const register = await orchestrator.register({ journals, patterns: ["checking"] });
    await orchestrator.balance({ journals });
    expect(counter.calls()).toBe(first);
    expect(counting.reads()).toBe(3);
    expect(register.output).toContain("Assets:Bank:Checking");
  });

  it("misses when a journal's version changes", async () => {
    const { counter, config } = cachedOrchestrator();
    let text = balanced;
    let version = "v1";
    const store: JournalStore = {
      read: () => Promise.resolve({ address: "a.journal", text, version }),
      write: notWritten,
      list: () => Promise.resolve([]),
      resolveInclude: notResolved,
    };
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store,
      config: configOf(config),
      now: () => fixedClock,
    });
    const journals = [{ name: "a", address: "a.journal" }] as const;
    await orchestrator.balance({ journals });
    const first = counter.calls();
    text = `${balanced}\n2024-01-04 Coffee\n    Expenses:Food  3.00 USD\n    Assets:Bank:Checking\n`;
    version = "v2";
    const response = await orchestrator.balance({ journals });
    expect(counter.calls()).toBe(2 * first);
    expect(response.output).toContain("15.50 USD  Expenses:Food");
  });

  it("misses when an inline journal's text changes, and hits when it does not", async () => {
    const { counter, config } = cachedOrchestrator();
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: createMemoryStore({}),
      config: configOf(config),
      now: () => fixedClock,
    });
    await orchestrator.validate({ journals: [{ name: "a", source: balanced }] });
    const first = counter.calls();
    await orchestrator.balance({ journals: [{ name: "a", source: balanced }] });
    expect(counter.calls()).toBe(first);
    await orchestrator.balance({ journals: [{ name: "a", source: `${balanced}\n` }] });
    expect(counter.calls()).toBe(2 * first);
  });

  it("misses when a journal is renamed or the set changes", async () => {
    const { counter, config } = cachedOrchestrator();
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: createMemoryStore({}),
      config: configOf(config),
      now: () => fixedClock,
    });
    await orchestrator.validate({ journals: [{ name: "a", source: balanced }] });
    const first = counter.calls();
    await orchestrator.validate({ journals: [{ name: "b", source: balanced }] });
    expect(counter.calls()).toBe(2 * first);
  });

  it("keeps only the most recent run", async () => {
    const { counter, config } = cachedOrchestrator();
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: createMemoryStore({}),
      config: configOf(config),
      now: () => fixedClock,
    });
    const one = { journals: [{ name: "a", source: balanced }] } as const;
    const two = { journals: [{ name: "a", source: `${balanced}\n` }] } as const;
    await orchestrator.validate(one);
    const first = counter.calls();
    await orchestrator.validate(two);
    await orchestrator.validate(one);
    expect(counter.calls()).toBe(3 * first);
  });

  it("does not use patterns, flags or the clock in the key", async () => {
    const { counter, config } = cachedOrchestrator();
    let moment = new Date(2025, 0, 2, 3, 0, 0);
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store: createMemoryStore({}),
      config: configOf(config),
      now: () => moment,
    });
    const journals = [{ name: "a", source: shares("2025-01-02 03:05:00") }] as const;
    const before = await orchestrator.balance({ journals, market: true });
    const first = counter.calls();
    moment = new Date(2025, 0, 2, 3, 10, 0);
    const after = await orchestrator.balance({ journals, market: true });
    await orchestrator.register({ journals, patterns: ["brokerage"], basis: true });
    expect(counter.calls()).toBe(first);
    expect(before.output).toContain("10 ACME  Assets:Brokerage");
    expect(after.output).toContain("$300  Assets:Brokerage");
  });

  it("keeps two addresses apart when a store repeats a version across them", async () => {
    const texts: Readonly<Record<string, string>> = {
      "a.journal": balanced,
      "b.journal": `${balanced}\n2024-01-04 Coffee\n    Expenses:Food  3.00 USD\n    Assets:Bank:Checking\n`,
    };
    const store: JournalStore = {
      read: (address) => Promise.resolve({ address, text: texts[address] ?? "", version: "1" }),
      write: notWritten,
      list: () => Promise.resolve([]),
      resolveInclude: notResolved,
    };
    const orchestrator = createOrchestrator({
      newUuid: fixedUuid,
      store,
      config: builtInConfig,
      now: () => fixedClock,
    });
    const first = await orchestrator.balance({ journals: [{ name: "a", address: "a.journal" }] });
    const second = await orchestrator.balance({ journals: [{ name: "a", address: "b.journal" }] });
    expect(first.output).toContain("12.50 USD  Expenses:Food");
    expect(second.output).toContain("15.50 USD  Expenses:Food");
  });

  it("does not keep a run that failed on the configuration's options", async () => {
    let calls = 0;
    const strict = definePlugin({
      name: "strict",
      options: {
        names: ["limit"],
        apply(_options, context) {
          calls += 1;
          context.diagnose("bad-limit", "The limit must be a number.");
          return { value: {}, store: () => {} };
        },
      },
      rules: { "bad-limit": { description: "The limit is wrong.", severity: "error" } },
    });
    const orchestrator = createOrchestratorOver(
      {},
      configOf({
        plugins: [...builtinPlugins.values(), strict],
        options: { strict: { limit: "many" } },
      }),
    );
    const request = { journals: [{ name: "a", source: balanced }] } as const;
    await orchestrator.validate(request);
    const first = calls;
    await orchestrator.validate(request);
    expect(calls).toBe(2 * first);
  });
});

function createLoadTracker(): {
  readonly plugin: Plugin;
  readonly loads: () => number;
  readonly mostInProgress: () => number;
} {
  let loads = 0;
  let inProgress = 0;
  let most = 0;
  const plugin = definePlugin({
    name: "load-tracker",
    async load() {
      loads += 1;
      inProgress += 1;
      most = Math.max(most, inProgress);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inProgress -= 1;
    },
  });
  return { plugin, loads: () => loads, mostInProgress: () => most };
}

function createTrackedOrchestrator(tracker: { readonly plugin: Plugin }): Orchestrator {
  return createOrchestrator({
    newUuid: fixedUuid,
    store: createMemoryStore({}),
    config: configOf({ plugins: [...builtinPlugins.values(), tracker.plugin] }),
    now: () => fixedClock,
  });
}

describe("one run at a time", () => {
  it("parses once for two overlapping identical requests", async () => {
    const tracker = createLoadTracker();
    const orchestrator = createTrackedOrchestrator(tracker);
    const request = { journals: [{ name: "a", source: balanced }] } as const;
    const [one, two] = await Promise.all([
      orchestrator.balance(request),
      orchestrator.register(request),
    ]);
    expect(tracker.loads()).toBe(1);
    expect(one.output).toBe(balancedReport);
    expect(two.ok).toBe(true);
  });

  it("never builds two run results at once for different journal sets", async () => {
    const tracker = createLoadTracker();
    const orchestrator = createTrackedOrchestrator(tracker);
    const other = `${balanced}\n2024-01-04 Coffee\n    Expenses:Food  3.00 USD\n    Assets:Bank:Checking\n`;
    const [one, two] = await Promise.all([
      orchestrator.balance({ journals: [{ name: "a", source: balanced }] }),
      orchestrator.balance({ journals: [{ name: "a", source: other }] }),
    ]);
    expect(tracker.mostInProgress()).toBe(1);
    expect(tracker.loads()).toBe(2);
    expect(one.output).toContain("12.50 USD  Expenses:Food");
    expect(two.output).toContain("15.50 USD  Expenses:Food");
  });
});

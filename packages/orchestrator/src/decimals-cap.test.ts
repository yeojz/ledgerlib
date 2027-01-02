import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { Response, JournalInput, LoadedConfig } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

// USD is shown to two places by its format line, so a fee written to three is rounded in the text.
const fees = [
  "commodity USD",
  "    format USD 1,000.00",
  "",
  "P 2026-01-01 ACME USD 3.00",
  "",
  "2026-01-02 Opening",
  "    Assets:Bank:Checking          USD 100.00",
  "    Equity:Opening",
  "",
  "2026-01-03 Fee",
  "    Expenses:Fees                 USD 1.005",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const purchase = [
  "commodity USD",
  "    format USD 1,000.00",
  "",
  "2026-01-02 Opening",
  "    Assets:Bank:Checking          USD 100.00",
  "    Equity:Opening",
  "",
  "2026-01-04 Buy",
  "    Assets:Brokerage              3 ACME @ USD 3.3333",
  "    Assets:Bank:Checking",
  "",
].join("\n");

function orchestratorWith(decimalsMax?: number) {
  const config: LoadedConfig =
    decimalsMax === undefined
      ? builtinConfig
      : { ...builtinConfig, config: { ...builtinConfig.config, decimalsMax } };
  return createOrchestrator({
    store: createMemoryStore({}),
    config,
    now: () => new Date(2026, 1, 1),
  });
}

const journalsOf = (source: string): readonly [JournalInput] => [{ name: "home", source }];

/** Each row's account, or kind, and its quantities, after checking the answer succeeded. */
function quantities(response: Response): readonly (readonly string[])[] {
  expect(requestIssuesOf(response.diagnostics)).toEqual([]);
  return (response.rows ?? []).map((row) => {
    const amounts = row["amounts"] as readonly { readonly quantity: string }[];
    return [String(row["account"] ?? row.kind), ...amounts.map(({ quantity }) => quantity)];
  });
}

/** The first row's first amount, fields and all, after checking the answer succeeded. */
function firstAmount(response: Response): unknown {
  expect(requestIssuesOf(response.diagnostics)).toEqual([]);
  return (response.rows?.[0]?.["amounts"] as readonly unknown[] | undefined)?.[0];
}

describe("balance and register rows under the decimals cap", () => {
  it("carries an amount written beyond its display precision in full, while the text rounds it", async () => {
    const response = await orchestratorWith().balance({ journals: journalsOf(fees) });
    expect(response.output).toContain("USD 1.01  Expenses:Fees");
    expect(quantities(response)).toEqual([
      ["Assets:Bank:Checking", "98.995"],
      ["Equity:Opening", "-100.00"],
      ["Expenses:Fees", "1.005"],
      ["grand-total"],
    ]);
  });

  it("carries a converted value whose decimals never end to the cap, five places by default", async () => {
    const response = await orchestratorWith().balance({
      journals: journalsOf(fees),
      exchange: "ACME",
      now: "2026-02-01",
    });
    expect(response.output).toContain("ACME33  Assets:Bank:Checking");
    expect(quantities(response)).toEqual([
      ["Assets:Bank:Checking", "32.99833"],
      ["Equity:Opening", "-33.33333"],
      ["grand-total"],
    ]);
    expect(firstAmount(response)).toEqual({
      commodity: "ACME",
      quantity: "32.99833",
      fraction: { numerator: "19799", denominator: "600" },
    });
    const equity = response.rows?.[1]?.["amounts"] as readonly unknown[];
    expect(equity[0]).toEqual({
      commodity: "ACME",
      quantity: "-33.33333",
      fraction: { numerator: "-100", denominator: "3" },
    });
  });

  it("carries more places under a higher cap", async () => {
    const response = await orchestratorWith(8).balance({
      journals: journalsOf(fees),
      exchange: "ACME",
      now: "2026-02-01",
    });
    expect(quantities(response)[0]).toEqual(["Assets:Bank:Checking", "32.99833333"]);
  });

  it("never cuts a value whose decimals end, even under a cap of 0", async () => {
    const plain = await orchestratorWith(0).balance({ journals: journalsOf(fees) });
    expect(quantities(plain)).toEqual([
      ["Assets:Bank:Checking", "98.995"],
      ["Equity:Opening", "-100.00"],
      ["Expenses:Fees", "1.005"],
      ["grand-total"],
    ]);
    expect(JSON.stringify(plain.rows)).not.toContain("fraction");
  });

  it("rounds a value that never ends to the display precision under a cap of 0, its fraction beside it", async () => {
    const converted = await orchestratorWith(0).balance({
      journals: journalsOf(fees),
      exchange: "ACME",
      now: "2026-02-01",
    });
    expect(firstAmount(converted)).toEqual({
      commodity: "ACME",
      quantity: "33",
      fraction: { numerator: "19799", denominator: "600" },
    });
  });

  it("carries a weight in full under -B", async () => {
    const response = await orchestratorWith().balance({
      journals: journalsOf(purchase),
      basis: true,
      patterns: ["Brokerage"],
    });
    expect(response.output).toContain("USD 10.00  Assets:Brokerage");
    expect(quantities(response)).toEqual([
      ["Assets:Brokerage", "9.9999"],
      ["grand-total", "9.9999"],
    ]);
  });

  it("carries a register posting and a period sum in full, and their running totals", async () => {
    const postings = await orchestratorWith().register({
      journals: journalsOf(fees),
      patterns: ["Fees"],
    });
    expect(postings.rows?.map((row) => [row["amounts"], row["total"]])).toEqual([
      [[{ commodity: "USD", quantity: "1.005" }], [{ commodity: "USD", quantity: "1.005" }]],
    ]);
    const periods = await orchestratorWith().register({
      journals: journalsOf(fees),
      patterns: ["Fees"],
      interval: "monthly",
    });
    expect(periods.rows?.map((row) => row["amounts"])).toEqual([
      [{ commodity: "USD", quantity: "1.005" }],
    ]);
  });
});

describe("what a write takes back, under a cap of 0", () => {
  // A purchase written to seven places, beyond the cap and USD's two.
  const written = [
    "commodity USD",
    "    format USD 1,000.00",
    "",
    "2026-01-02 Buy",
    "    Assets:Brokerage              10 ACME @ USD 1.2345678",
    "    Assets:Bank:Checking          USD -12.345678",
    "",
  ].join("\n");

  it("gives the transactions report's amounts exactly as written, with no fraction", async () => {
    const answer = await orchestratorWith(0).transactions({ journals: journalsOf(written) });
    expect(requestIssuesOf(answer.diagnostics)).toEqual([]);
    expect(answer.rows?.[0]?.["postings"]).toEqual([
      {
        account: "Assets:Brokerage",
        amount: { commodity: "ACME", quantity: "10" },
        cost: { unit: { commodity: "USD", quantity: "1.2345678" } },
      },
      { account: "Assets:Bank:Checking", amount: { commodity: "USD", quantity: "-12.345678" } },
    ]);
    expect(JSON.stringify(answer.rows)).not.toContain("fraction");
  });

  it("answers an appended transaction's amounts exactly as given, with no fraction", async () => {
    const store = createMemoryStore({ "home.journal": written });
    const config: LoadedConfig = {
      ...builtinConfig,
      config: { ...builtinConfig.config, decimalsMax: 0 },
    };
    const orchestrator = createOrchestrator({
      store,
      config,
      now: () => new Date(2026, 1, 1),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const answer = await orchestrator.appendTransaction({
      journals: [{ name: "home", address: "home.journal" }],
      transaction: {
        date: "2026-01-03",
        payee: "Fee",
        postings: [
          { account: "Expenses:Fees", amount: { commodity: "USD", quantity: "1.0054321" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(requestIssuesOf(answer.diagnostics)).toEqual([]);
    expect(answer.rows?.[0]?.["postings"]).toEqual([
      { account: "Expenses:Fees", amount: { commodity: "USD", quantity: "1.0054321" } },
      { account: "Assets:Bank:Checking" },
    ]);
    expect(JSON.stringify(answer.rows)).not.toContain("fraction");
  });
});

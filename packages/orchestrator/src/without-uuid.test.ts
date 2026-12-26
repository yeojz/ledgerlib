import { describe, expect, it } from "vitest";
import { builtinConfig, builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { Response, JournalInput, LoadedConfig } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

const journal = [
  "account Assets:Bank:Checking",
  "account Assets:Brokerage",
  "    ; booking: fifo",
  "account Assets:Deposits:Term",
  "    ; instrument: deposit",
  "    ; maturity: 2026-07-15",
  "    ; rate: 3.50%",
  "    ; day-count: act/365",
  "    ; compounding: simple",
  "    ; payout: maturity",
  "account Equity:Opening",
  "",
  "commodity SGD",
  "",
  "2026-01-01 Opening balance",
  "    ; UUID: opening-1",
  "    Assets:Bank:Checking          SGD 20,000.00",
  "    Equity:Opening",
  "",
  "2026-01-10 Buy ACME",
  "    ; UUID: buy-1",
  "    Assets:Brokerage              10 ACME @ SGD 20.00",
  "    Assets:Bank:Checking",
  "",
  "2026-01-15 Place term deposit",
  "    ; UUID: place-1",
  "    Assets:Deposits:Term          SGD 10,000.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const journals: readonly [JournalInput] = [{ name: "home", source: journal }];

function orchestratorOver(config: LoadedConfig) {
  return createOrchestrator({
    store: createMemoryStore({}),
    config,
    now: () => new Date(2026, 3, 15),
  });
}

const withoutUuid: LoadedConfig = {
  ...builtinConfig,
  config: { plugins: [...builtinPlugins.values()].filter(({ name }) => name !== "uuid") },
};

const reports = [
  [
    "register",
    (orchestrator: ReturnType<typeof orchestratorOver>) => orchestrator.register({ journals }),
  ],
  ["lots", (orchestrator: ReturnType<typeof orchestratorOver>) => orchestrator.lots({ journals })],
  [
    "instruments",
    (orchestrator: ReturnType<typeof orchestratorOver>) => orchestrator.instruments({ journals }),
  ],
] as const;

function uuidsOf(response: Response): readonly unknown[] {
  return (response.rows ?? []).filter((row) => "uuid" in row).map((row) => row["uuid"]);
}

describe("reports that read uuids, with the uuid plugin disabled", () => {
  it.each(reports)("%s answers with every uuid null and the same text", async (_name, answer) => {
    const loaded = await answer(orchestratorOver(builtinConfig));
    const disabled = await answer(orchestratorOver(withoutUuid));
    expect(requestIssuesOf(disabled.diagnostics)).toEqual([]);
    expect(uuidsOf(loaded).some((uuid) => typeof uuid === "string")).toBe(true);
    expect(uuidsOf(disabled).length).toBeGreaterThan(0);
    expect(uuidsOf(disabled).every((uuid) => uuid === null)).toBe(true);
    expect(disabled.output).toBe(loaded.output);
  });
});

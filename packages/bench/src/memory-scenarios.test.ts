import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryWorkload, type MemoryWorkloadName } from "./memory-workloads.js";
import { runMemoryChild } from "./memory-child.js";

const directory = mkdtempSync(join(tmpdir(), "ledgerlib-memory-scenarios-"));
const workloadSettings: Readonly<
  Record<MemoryWorkloadName, { readonly transactions: number; readonly commodities?: number }>
> = {
  mixed: { transactions: 100 },
  simple: { transactions: 3 },
  commodities: { transactions: 12, commodities: 3 },
};
const journalPaths = new Map<
  MemoryWorkloadName,
  { readonly main: string; readonly prices: string }
>();

beforeAll(() => {
  for (const name of ["mixed", "simple", "commodities"] as const) {
    const settings = workloadSettings[name];
    const { main, prices } = createMemoryWorkload(
      name,
      settings.transactions,
      settings.commodities,
    );
    const paths = {
      main: join(directory, `${name}.journal`),
      prices: join(directory, `${name}.prices`),
    };
    writeFileSync(paths.main, main);
    writeFileSync(paths.prices, prices);
    journalPaths.set(name, paths);
  }
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

async function runPaths(
  paths: { readonly main: string; readonly prices: string },
  stage: string,
  name: string,
  pattern?: string,
) {
  const args = [
    "--stage",
    stage,
    "--mode",
    "peak",
    "--main",
    paths.main,
    "--prices",
    paths.prices,
    "--profile",
    join(directory, `${name}-${stage}.profile.json`),
    "--snapshot",
    join(directory, `${name}-${stage}.snapshot.heapsnapshot`),
  ];
  if (pattern !== undefined) {
    args.push("--pattern", pattern);
  }
  return runMemoryChild(args);
}

async function runStage(name: MemoryWorkloadName, stage: string, pattern?: string) {
  const paths = journalPaths.get(name);
  if (paths === undefined) {
    throw new Error(`No journal paths for ${name}.`);
  }
  return runPaths(paths, stage, name, pattern);
}

describe("runMemoryChild", () => {
  it("keeps the baseline and parse stages separate from host and report work", async () => {
    const baseline = await runStage("simple", "baseline");
    const parsed = await runStage("simple", "parse");

    expect(baseline.stage).toBe("baseline");
    expect(baseline.metadata.inputBytes).toBeGreaterThan(0);
    expect(baseline.metadata.transactions).toBe(3);
    expect(baseline.roots.mainText).toBe(true);
    expect(baseline.roots.mainParsed).toBe(false);
    expect(baseline.memory.maxRSSBytes).toBeGreaterThan(0);
    expect(parsed.metadata.transactions).toBe(3);
    expect(parsed.roots.mainParsed).toBe(true);
    expect(parsed.roots.runResult).toBe(false);
    expect(parsed.metadata.rows).toBeNull();
  });

  it("returns host rows for the multi-commodity journal without rendering a report", async () => {
    const result = await runStage("commodities", "rows", "Assets");

    expect(result.metadata.transactions).toBe(12);
    expect(result.metadata.rows).toBeGreaterThan(0);
    expect(result.metadata.outputCharacters).toBeNull();
    expect(result.roots.runResult).toBe(true);
    expect(result.roots.rows).toBe(true);
    expect(result.roots.reportText).toBe(false);
  });

  it("renders the register report without retaining a separate caller-built row list", async () => {
    const result = await runStage("simple", "register");

    expect(result.metadata.transactions).toBe(3);
    expect(result.metadata.outputCharacters).toBeGreaterThan(0);
    expect(result.roots.runResult).toBe(true);
    expect(result.roots.rows).toBe(false);
    expect(result.roots.reportText).toBe(true);
  });

  it("runs the mixed 100-transaction journal through the host", async () => {
    const result = await runStage("mixed", "host");

    expect(result.metadata.transactions).toBe(100);
    expect(result.roots.mainParsed).toBe(true);
    expect(result.roots.runResult).toBe(true);
  });

  it("runs the current built-in tag and uuid plugins in the host stage", async () => {
    const main = join(directory, "duplicate-uuid.journal");
    const prices = join(directory, "duplicate-uuid.prices");
    writeFileSync(
      main,
      [
        "tag uuid",
        "",
        "2024-01-01 First  ; uuid: example-transaction",
        "    Expenses:Food  10 USD",
        "    Equity:Opening  -10 USD",
        "",
        "2024-01-02 Second  ; uuid: example-transaction",
        "    Expenses:Food  10 USD",
        "    Equity:Opening  -10 USD",
        "",
      ].join("\n"),
    );
    writeFileSync(prices, "");

    await expect(runPaths({ main, prices }, "host", "duplicate-uuid")).rejects.toThrow(
      "uuid/duplicate-uuid",
    );
  });

  it("rejects a parser diagnostic in the parse stage", async () => {
    const main = join(directory, "invalid-syntax.journal");
    const prices = join(directory, "invalid-syntax.prices");
    writeFileSync(
      main,
      "2024-01-05 Shop\n    Assets:Cash  -10 ACME\n    Assets:Brokerage  10 ACME {{\n",
    );
    writeFileSync(prices, "");

    await expect(runPaths({ main, prices }, "parse", "invalid-syntax")).rejects.toThrow();
  });

  it("rejects a balancing diagnostic in the host stage", async () => {
    const main = join(directory, "unbalanced.journal");
    const prices = join(directory, "unbalanced.prices");
    writeFileSync(
      main,
      [
        "commodity USD",
        "account Assets:Bank:Checking",
        "account Equity:Opening",
        "",
        "2024-01-01 Out of balance",
        "    Assets:Bank:Checking  1.00 USD",
        "    Equity:Opening  -0.50 USD",
        "",
      ].join("\n"),
    );
    writeFileSync(prices, "");

    await expect(runPaths({ main, prices }, "host", "unbalanced")).rejects.toThrow();
  });

  it("rejects when a selected stage cannot read its journal", async () => {
    const paths = journalPaths.get("simple");
    if (paths === undefined) {
      throw new Error("The simple journal fixture was not created.");
    }

    await expect(
      runMemoryChild([
        "--stage",
        "parse",
        "--mode",
        "peak",
        "--main",
        join(directory, "missing.journal"),
        "--prices",
        paths.prices,
        "--profile",
        join(directory, "missing.profile.json"),
        "--snapshot",
        join(directory, "missing.snapshot.heapsnapshot"),
      ]),
    ).rejects.toThrow();
  });
});

import { describe, expect, it } from "vitest";
import type { Outcome } from "./measure.js";
import { buildReportJson, renderCorpusTable, type CaseResult, type Environment } from "./report.js";

const limits = { timeMs: 300_000, memoryKb: 9_765_625 };

function measured(bestMs: number, bestPeakKb: number | null): Outcome {
  return {
    status: "measured",
    samples: [{ elapsedMs: bestMs, peakKb: bestPeakKb }],
    bestMs,
    bestPeakKb,
    medianMs: bestMs,
    spread: 0,
  };
}

const results: readonly CaseResult[] = [
  {
    corpus: "hledger-shape",
    caseName: "balance",
    transactions: 1000,
    ledgerlib: measured(90, 76_800),
    ledger: measured(30, 15_360),
    hledger: measured(80, 57_344),
  },
  {
    corpus: "hledger-shape",
    caseName: "print",
    transactions: 100000,
    ledgerlib: measured(2000, 409_600),
    ledger: { status: "over-memory", samples: [] },
    hledger: { status: "killed", signal: "SIGKILL", samples: [] },
  },
  {
    corpus: "hledger-shape",
    caseName: "print",
    transactions: 1000000,
    ledgerlib: { status: "over-time", samples: [] },
    ledger: { status: "not-run", reason: "ledger went over a limit on a smaller journal" },
    hledger: { status: "not-comparable", reason: "Example refusal." },
  },
  {
    corpus: "mixed",
    caseName: "lots",
    transactions: 1000,
    ledgerlib: measured(120, null),
    ledger: null,
    hledger: null,
  },
];

const environment: Environment = {
  commit: "abc1234",
  dirty: false,
  nodeVersion: "v24.0.0",
  ledgerVersion: "Ledger 3.4.1",
  hledgerVersion: "hledger 1.0",
  cpuModel: "Example CPU",
  cpuCount: 4,
  memoryBytes: 17179869184,
  platform: "linux",
  timestamp: "2030-01-01T00:00:00.000Z",
  seeds: { mixed: 7, "hledger-shape": 8 },
  limits,
  peakMemory: "GNU time",
};

const cells = (line: string | undefined): readonly string[] => (line ?? "").split(/ {2,}/u);

describe("renderCorpusTable", () => {
  it("shows each tool's best time in seconds and peak memory in MiB, with ledgerlib's ratio to it", () => {
    const lines = renderCorpusTable(results, "hledger-shape", ["ledger", "hledger"], limits).split(
      "\n",
    );
    expect(cells(lines[0])).toEqual([
      "case",
      "transactions",
      "ledgerlib s",
      "MiB",
      "ledger s",
      "MiB",
      "ratio",
      "hledger s",
      "MiB",
      "ratio",
    ]);
    expect(cells(lines[2])).toEqual([
      "balance",
      "1000",
      "0.090",
      "75.0",
      "0.030",
      "15.0",
      "3.00",
      "0.080",
      "56.0",
      "1.13",
    ]);
  });

  it("names a run past a limit, a killed run, a run not made and a refusal, with the reasons under the table", () => {
    const lines = renderCorpusTable(results, "hledger-shape", ["ledger", "hledger"], limits).split(
      "\n",
    );
    expect(cells(lines[3])).toEqual([
      "print",
      "100000",
      "2.000",
      "400.0",
      "over 10 GB",
      "-",
      "-",
      "killed",
      "-",
      "-",
    ]);
    expect(cells(lines[4])).toEqual([
      "print",
      "1000000",
      "over 5 min",
      "-",
      "not run",
      "-",
      "-",
      "n/c",
      "-",
      "-",
    ]);
    expect(lines.slice(6)).toEqual([
      "killed: SIGKILL ended the run before it finished",
      "not run: ledger went over a limit on a smaller journal",
      "n/c: hledger refused the hledger-shape journal: Example refusal.",
    ]);
  });

  it("shows only the corpus asked for, and only the tools given", () => {
    const lines = renderCorpusTable(results, "mixed", ["ledger"], limits).split("\n");
    expect(cells(lines[0])).toEqual([
      "case",
      "transactions",
      "ledgerlib s",
      "MiB",
      "ledger s",
      "MiB",
      "ratio",
    ]);
    expect(cells(lines[2])).toEqual(["lots", "1000", "0.120", "-", "-", "-", "-"]);
    expect(lines).toHaveLength(3);
  });
});

describe("buildReportJson", () => {
  it("keeps the environment, the limits and every sample", () => {
    const json = buildReportJson(environment, results, true);
    expect(json.limits).toEqual(limits);
    expect(json.complete).toBe(true);
    expect(json.results[1]?.hledger).toEqual({ status: "killed", signal: "SIGKILL", samples: [] });
    expect(json.results[0]?.ledgerlib).toMatchObject({
      samples: [{ elapsedMs: 90, peakKb: 76_800 }],
    });
  });
});

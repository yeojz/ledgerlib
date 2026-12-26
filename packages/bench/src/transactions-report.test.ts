import { describe, expect, it } from "vitest";
import { measureTransactionsReport, renderTransactionsTimings } from "./transactions-report.js";

describe("measureTransactionsReport", () => {
  it("answers one transaction row per generated transaction and times both commands", async () => {
    const timing = await measureTransactionsReport(100, 1);
    expect(timing.transactions).toBe(100);
    expect(timing.rows).toBe(100);
    expect(timing.validateMs).toBeGreaterThan(0);
    expect(timing.transactionsMs).toBeGreaterThan(0);
  });

  it("rejects a run count below one", async () => {
    await expect(measureTransactionsReport(100, 0)).rejects.toThrow("at least one run");
  });
});

describe("renderTransactionsTimings", () => {
  it("prints one line per size with the medians and the report's share", () => {
    expect(
      renderTransactionsTimings([
        { transactions: 1000, rows: 1000, runs: 3, validateMs: 40, transactionsMs: 45.4 },
      ]),
    ).toBe(
      "Transactions  Rows  Runs  validate ms  transactions ms  report share ms\n" +
        "        1000  1000     3           40               45                5\n",
    );
  });
});

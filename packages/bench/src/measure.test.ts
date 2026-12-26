import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hledgerAcceptanceCommand,
  journalVerdict,
  ledgerAcceptanceCommand,
  measureBestOf,
  measureNativeCase,
  median,
  peakMemoryTool,
  probeCommand,
  refusalReason,
  runChecked,
  runLimited,
  spread,
  terminatingSignal,
  timeCommandPath,
  type Command,
  type Limits,
  type RunEnd,
  type RunOnce,
} from "./measure.js";

describe("median", () => {
  it("takes the middle value of an odd count regardless of order", () => {
    expect(median([30, 10, 20])).toBe(20);
  });

  it("averages the two middle values of an even count", () => {
    expect(median([40, 10, 30, 20])).toBe(25);
  });

  it("rejects an empty list", () => {
    expect(() => median([])).toThrow("no values");
  });
});

describe("spread", () => {
  it("is the range divided by the median", () => {
    expect(spread([90, 100, 130])).toBeCloseTo(0.4);
  });

  it("is zero when every run took the same time", () => {
    expect(spread([50, 50, 50])).toBe(0);
  });
});

const command: Command = { file: "ledger", args: ["register"] };

function scriptedRuns(script: readonly RunEnd[]): { runOnce: RunOnce; callCount: () => number } {
  let calls = 0;
  const runOnce: RunOnce = async () => {
    const next = script[calls];
    if (next === undefined) {
      throw new Error("The script ran out of scripted runs.");
    }
    calls += 1;
    return next;
  };
  return { runOnce, callCount: () => calls };
}

const finished = (elapsedMs: number, peakKb: number | null = null): RunEnd => ({
  status: "finished",
  elapsedMs,
  peakKb,
});

describe("measureBestOf", () => {
  it("reports the best run, with that run's peak memory, beside the median and spread", async () => {
    const { runOnce } = scriptedRuns([
      finished(120, 3000),
      finished(100, 2900),
      finished(150, 3100),
    ]);
    expect(await measureBestOf(runOnce, command, 3)).toEqual({
      status: "measured",
      samples: [
        { elapsedMs: 120, peakKb: 3000 },
        { elapsedMs: 100, peakKb: 2900 },
        { elapsedMs: 150, peakKb: 3100 },
      ],
      bestMs: 100,
      bestPeakKb: 2900,
      medianMs: 120,
      spread: 0.5 / 1.2,
    });
  });

  it("runs no warm-up: the first run counts", async () => {
    const { runOnce, callCount } = scriptedRuns([finished(100)]);
    expect(await measureBestOf(runOnce, command, 1)).toMatchObject({
      status: "measured",
      bestMs: 100,
      bestPeakKb: null,
    });
    expect(callCount()).toBe(1);
  });

  it("stops at the first run over the time limit", async () => {
    const { runOnce, callCount } = scriptedRuns([finished(100), { status: "over-time" }]);
    expect(await measureBestOf(runOnce, command, 3)).toEqual({
      status: "over-time",
      samples: [{ elapsedMs: 100, peakKb: null }],
    });
    expect(callCount()).toBe(2);
  });

  it("stops at the first run over the memory limit", async () => {
    const { runOnce, callCount } = scriptedRuns([{ status: "over-memory" }]);
    expect(await measureBestOf(runOnce, command, 3)).toEqual({
      status: "over-memory",
      samples: [],
    });
    expect(callCount()).toBe(1);
  });

  it("stops at the first run a signal ended, naming the signal", async () => {
    const { runOnce } = scriptedRuns([{ status: "killed", signal: "SIGKILL" }]);
    expect(await measureBestOf(runOnce, command, 3)).toEqual({
      status: "killed",
      signal: "SIGKILL",
      samples: [],
    });
  });
});

const shell = (script: string): Command => ({ file: "sh", args: ["-c", script] });
const generous: Limits = { timeMs: 10_000, memoryKb: 10_000_000 };
const failing = shell("echo 'Unknown flag: --example' >&2; exit 1");
const checked: RunOnce = (each) => runChecked(each, generous, null);

describe("measureNativeCase", () => {
  it("stops the bench when a case fails on a journal the tool accepted, rather than reading it as not comparable", async () => {
    await expect(measureNativeCase(checked, failing, null, 3)).rejects.toThrow(
      "Unknown flag: --example",
    );
  });

  it("gives the journal's refusal without running the case", async () => {
    const refusal = { status: "not-comparable", reason: "This journal is refused." } as const;
    const { runOnce, callCount } = scriptedRuns([]);
    expect(await measureNativeCase(runOnce, failing, refusal, 3)).toBe(refusal);
    expect(callCount()).toBe(0);
  });
});

describe("runLimited on a real process", () => {
  it("times a process that finishes, with no peak memory without a tool", async () => {
    expect(await runLimited(shell("exit 0"), generous, null)).toMatchObject({
      status: "finished",
      peakKb: null,
    });
  });

  it("ends a process past the time limit", async () => {
    expect(await runLimited(shell("sleep 5"), { ...generous, timeMs: 200 }, null)).toEqual({
      status: "over-time",
    });
  });

  it("ends a process past the memory limit", async () => {
    const hungry = {
      file: process.execPath,
      args: ["-e", "const b = Buffer.alloc(300e6, 1); setTimeout(() => b, 5000);"],
    };
    expect(await runLimited(hungry, { ...generous, memoryKb: 100_000 }, null)).toEqual({
      status: "over-memory",
    });
  });

  it("reads a process a signal ended as killed, naming the signal", async () => {
    expect(await runLimited(shell("kill -9 $$"), generous, null)).toEqual({
      status: "killed",
      signal: "SIGKILL",
    });
  });

  it("reports a failure with its exit status and stderr", async () => {
    expect(await runLimited(failing, generous, null)).toEqual({
      status: "failed",
      exitCode: 1,
      stderr: "Unknown flag: --example\n",
    });
  });

  it.skipIf(!existsSync(timeCommandPath) || process.platform !== "linux")(
    "reads GNU time's peak memory and the signal it reports",
    async () => {
      const tool = peakMemoryTool("linux");
      expect(await runLimited(shell("exit 0"), generous, tool)).toMatchObject({
        status: "finished",
      });
      const peak = await runLimited(shell("exit 0"), generous, tool);
      expect(peak.status === "finished" && (peak.peakKb ?? 0) > 0).toBe(true);
      expect(await runLimited(shell("kill -9 $$"), generous, tool)).toEqual({
        status: "killed",
        signal: "SIGKILL",
      });
    },
  );
});

describe("runChecked", () => {
  it("stops the bench on a failure, with the command's stderr", async () => {
    await expect(runChecked(failing, generous, null)).rejects.toThrow("Unknown flag: --example");
  });
});

describe("probeCommand on a real process", () => {
  it("reads a refusal as not comparable, with its reason", async () => {
    expect(
      await probeCommand(shell("echo 'This journal is refused.' >&2; exit 1"), generous),
    ).toEqual({
      status: "not-comparable",
      reason: "This journal is refused.",
    });
  });

  it("accepts a command that succeeds", async () => {
    expect(await probeCommand(shell("exit 0"), generous)).toEqual({ status: "accepted" });
  });

  it("reports a probe that did not finish within the limits", async () => {
    expect(await probeCommand(shell("sleep 5"), { ...generous, timeMs: 200 })).toEqual({
      status: "unfinished",
      end: "over-time",
    });
    expect(await probeCommand(shell("kill -9 $$"), generous)).toEqual({
      status: "killed",
      signal: "SIGKILL",
    });
  });
});

describe("ledgerAcceptanceCommand", () => {
  it("runs a pedantic balance so validation happens while the journal is read", () => {
    expect(ledgerAcceptanceCommand("main.journal", "prices.journal")).toEqual({
      file: "ledger",
      args: ["--pedantic", "-f", "main.journal", "--price-db", "prices.journal", "balance"],
    });
  });

  it("leaves the price database out for a journal without one", () => {
    expect(ledgerAcceptanceCommand("main.journal", null)).toEqual({
      file: "ledger",
      args: ["--pedantic", "-f", "main.journal", "balance"],
    });
  });
});

describe("hledgerAcceptanceCommand", () => {
  it("checks the journals as every hledger command reads them, with the prices as a second journal", () => {
    expect(hledgerAcceptanceCommand("main.journal", "prices.journal")).toEqual({
      file: "hledger",
      args: ["-f", "main.journal", "-f", "prices.journal", "check"],
    });
    expect(hledgerAcceptanceCommand("main.journal", null)).toEqual({
      file: "hledger",
      args: ["-f", "main.journal", "check"],
    });
  });
});

describe("refusalReason", () => {
  it("skips the location and the quoted source to keep the message", () => {
    const stderr = [
      "hledger: Error: /example/main.journal:12-14:",
      "12 | 2030-01-02 Example sale",
      "   |     Assets:Cash  USD 10.00",
      "",
      "This multi-commodity transaction is unbalanced.",
      "Consider adjusting this entry's amounts.",
      "",
    ].join("\n");
    expect(refusalReason(stderr, 1)).toBe("This multi-commodity transaction is unbalanced.");
  });

  it("names the exit status when the tool wrote no message", () => {
    expect(refusalReason("\n", 2)).toBe("exited with status 2 and no message");
  });
});

describe("peakMemoryTool", () => {
  it("asks GNU time on Linux for the maximum resident set in kibibytes", () => {
    const tool = peakMemoryTool("linux");
    expect(tool?.file).toBe("/usr/bin/time");
    expect(tool?.args).toEqual(["-f", "%M"]);
    expect(tool?.read("12345\n")).toEqual({ peakKb: 12345, commandStderr: "" });
  });

  it("keeps what the measured command wrote before GNU time's figure", () => {
    expect(peakMemoryTool("linux")?.read("a warning\n12345\n")).toEqual({
      peakKb: 12345,
      commandStderr: "a warning\n",
    });
  });

  it("reads the maximum resident set from the BSD report on macOS, in bytes", () => {
    const tool = peakMemoryTool("darwin");
    const report = [
      "        0.05 real         0.03 user         0.01 sys",
      "            10485760  maximum resident set size",
      "                   0  average shared memory size",
      "",
    ].join("\n");
    expect(tool?.file).toBe("/usr/bin/time");
    expect(tool?.args).toEqual(["-l"]);
    expect(tool?.read(report)).toEqual({ peakKb: 10240, commandStderr: "" });
  });

  it("reads nothing from a report without the figure", () => {
    expect(peakMemoryTool("linux")?.read("Command exited with non-zero status 1\n")).toBeNull();
    expect(peakMemoryTool("darwin")?.read("no report\n")).toBeNull();
  });

  it("has no tool on another platform", () => {
    expect(peakMemoryTool("win32")).toBeNull();
  });

  it("names the signal GNU time reports for a command a signal ended", () => {
    expect(terminatingSignal("Command terminated by signal 9\n")).toBe("SIGKILL");
    expect(terminatingSignal("Command terminated by signal 6\n")).toBe("SIGABRT");
    expect(terminatingSignal("a warning\n")).toBeNull();
  });
});

describe("journalVerdict", () => {
  const journal = "hledger-shape-many-lots journal of 1000000 transactions";

  it("measures a journal the tool accepted", () => {
    expect(journalVerdict("ledger", { status: "accepted" }, journal)).toBeNull();
    expect(journalVerdict("hledger", { status: "accepted" }, journal)).toBeNull();
  });

  it("leaves the cases unmeasured when the check did not finish within the limits", () => {
    expect(journalVerdict("ledger", { status: "unfinished", end: "over-time" }, journal)).toEqual({
      status: "not-run",
      reason: `ledger did not finish reading the ${journal} within the limits`,
    });
  });

  it("stops the bench when ledger refuses the journal", () => {
    expect(() =>
      journalVerdict("ledger", { status: "not-comparable", reason: "Example refusal." }, journal),
    ).toThrow(
      "ledger does not read the hledger-shape-many-lots journal of 1000000 transactions: Example refusal.",
    );
  });

  it("stops the bench when a signal other than a limit's ends ledger's check", () => {
    expect(() =>
      journalVerdict("ledger", { status: "killed", signal: "SIGSEGV" }, journal),
    ).toThrow(
      "ledger's check of the hledger-shape-many-lots journal of 1000000 transactions was ended by SIGSEGV",
    );
  });

  it("reads hledger's refusal as not comparable, and a signal that ends its check as not run", () => {
    const refusal = { status: "not-comparable", reason: "Example refusal." } as const;
    expect(journalVerdict("hledger", refusal, journal)).toBe(refusal);
    expect(journalVerdict("hledger", { status: "killed", signal: "SIGKILL" }, journal)).toEqual({
      status: "not-run",
      reason: `SIGKILL ended hledger's check of the ${journal}`,
    });
  });
});

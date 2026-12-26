import { describe, expect, it } from "vitest";
import { shownText, type SnapshotRun } from "./snapshot.ts";

function runOf(status: number, stdout: readonly string[], stderr: readonly string[]): SnapshotRun {
  return { id: "a", command: "ledgerlib balance a.journal", status, stdout, stderr, lines: [] };
}

describe("shownText", () => {
  it("shows a run's output, without the final newline", () => {
    expect(shownText(runOf(0, ["1.00 USD  Assets", ""], []), false)).toBe("1.00 USD  Assets");
  });

  it("shows a run that warns as its warnings, then its output, as a terminal does", () => {
    expect(
      shownText(runOf(0, ["1.00 USD  Assets", ""], ["a.journal:1:1: warning: w", ""]), false),
    ).toBe("a.journal:1:1: warning: w\n1.00 USD  Assets");
  });

  it("shows a failing run as what it said, then what it printed, or only its first line", () => {
    const run = runOf(1, [], ["a.journal:1:1: error: e", "usage", ""]);
    expect(shownText(run, false)).toBe("a.journal:1:1: error: e\nusage");
    expect(shownText(run, true)).toBe("a.journal:1:1: error: e");
  });
});

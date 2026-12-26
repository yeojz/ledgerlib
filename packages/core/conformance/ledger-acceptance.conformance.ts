import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeAcceptanceIssue } from "./ledger-acceptance.js";
import { listJournalFixtures } from "./journal-fixtures.js";
import { judgeLedgerRun } from "./ledger-runner.js";
import type { ProcessResult, ProcessRunner } from "./ledger-runner.js";

function finishing(result: ProcessResult): ProcessRunner {
  return () => result;
}

describe("judgeLedgerRun", () => {
  it("accepts a journal when ledger exits zero and prints nothing on stderr", () => {
    const run = finishing({ status: 0, stdout: "", stderr: "" });
    expect(judgeLedgerRun(run, "journal.journal")).toEqual({ outcome: "accepted" });
  });

  it("rejects a journal when ledger exits non-zero, keeping its message", () => {
    const run = finishing({ status: 1, stdout: "", stderr: "Error: bad journal\n" });
    expect(judgeLedgerRun(run, "journal.journal")).toEqual({
      outcome: "rejected",
      message: "Error: bad journal\n",
    });
  });

  it("rejects a journal when ledger exits zero but prints on stderr", () => {
    const run = finishing({ status: 0, stdout: "", stderr: "Transaction check failed\n" });
    expect(judgeLedgerRun(run, "journal.journal")).toEqual({
      outcome: "rejected",
      message: "Transaction check failed\n",
    });
  });

  it("asks ledger to print the file, which parses and balances every transaction", () => {
    const calls: (readonly string[])[] = [];
    judgeLedgerRun((_command, args) => {
      calls.push(args);
      return { status: 0, stdout: "", stderr: "" };
    }, "journal.journal");
    expect(calls).toEqual([["-f", "journal.journal", "print"]]);
  });
});

describe("describeAcceptanceIssue", () => {
  const accepted = { outcome: "accepted" } as const;
  const rejected = { outcome: "rejected", message: "Error: broken\n" } as const;

  it("is silent for an accepted fixture that is not a negative case", () => {
    expect(describeAcceptanceIssue("a.journal", accepted, undefined)).toBeUndefined();
  });

  it("is silent for a rejected fixture whose message holds the expected text", () => {
    expect(describeAcceptanceIssue("a.journal", rejected, "broken")).toBeUndefined();
  });

  it("reports a rejected fixture that is not listed, with ledger's message", () => {
    const issue = describeAcceptanceIssue("a.journal", rejected, undefined);
    expect(issue).toContain("a.journal");
    expect(issue).toContain("Error: broken");
  });

  it("reports a negative case rejected for a different reason than listed", () => {
    const issue = describeAcceptanceIssue("a.journal", rejected, "Invalid date");
    expect(issue).toContain("different reason");
    expect(issue).toContain("Invalid date");
    expect(issue).toContain("Error: broken");
  });

  it("reports a listed negative case that ledger accepts as a stale entry", () => {
    const issue = describeAcceptanceIssue("a.journal", accepted, "broken");
    expect(issue).toContain("a.journal");
    expect(issue).toContain("stale");
  });
});

describe("listJournalFixtures", () => {
  it("lists journal files sorted, skipping dependency, tool, build and generated output folders", () => {
    const root = mkdtempSync(join(tmpdir(), "ledgerlib-fixtures-"));
    try {
      for (const directory of ["a", "node_modules", ".claude", "dist", ".git", "out"]) {
        mkdirSync(join(root, directory));
      }
      writeFileSync(join(root, "a/b.journal"), "");
      writeFileSync(join(root, "node_modules/x.journal"), "");
      writeFileSync(join(root, ".claude/y.journal"), "");
      writeFileSync(join(root, "dist/z.journal"), "");
      writeFileSync(join(root, ".git/w.journal"), "");
      writeFileSync(join(root, "out/v.journal"), "");
      writeFileSync(join(root, "c.txt"), "");
      writeFileSync(join(root, "a/a.journal"), "");
      expect(listJournalFixtures(root)).toEqual(["a/a.journal", "a/b.journal"]);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});

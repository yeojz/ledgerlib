import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "../src/parser/parser.js";
import type { DirectiveView } from "../src/tables/views.js";
import { compareDeclarations, compareTransactions } from "./compare.js";
import { repositoryRoot } from "./journal-fixtures.js";
import { ledgerDecimalMarkOf } from "./ledger-csv.js";
import {
  detectLedger,
  judgeLedgerRun,
  readLedgerView,
  runCommand,
  runProcess,
} from "./ledger-runner.js";
import { negativeCases } from "./negative-cases.js";
import { blankInvalidEntries, firstErrorLines, ledgerErrorLines } from "./recovery.js";

describe("ledgerErrorLines", () => {
  it("reads the line of every error ledger reports, in order", () => {
    const stderr = [
      'While parsing file "/journals/a.journal", line 9:',
      "While parsing transaction:",
      "> 2024-02-30 Example Grocer",
      "Error: Day of month is not valid for year",
      'While parsing file "/journals/a.journal", line 24:',
      "Error: Unexpected whitespace at beginning of line",
      "",
    ].join("\n");
    expect(ledgerErrorLines(stderr)).toEqual([9, 24]);
  });

  it("reads none from a message without a location", () => {
    expect(ledgerErrorLines("Error: Transaction does not balance\n")).toEqual([]);
  });
});

describe("firstErrorLines", () => {
  it("gives one line per invalid entry, its first diagnostic's", () => {
    const source = "2024-01-05 Shop\n  A  1,0,0\n  B  2,0,0\n  C\n\n  D  $5\n";
    const { tables, diagnostics } = parse(source);
    expect(firstErrorLines(source, tables, diagnostics)).toEqual([2, 6]);
  });
});

describe("blankInvalidEntries", () => {
  it("keeps the line endings of each invalid entry and every other byte", () => {
    const source = "2024-01-05 Shop\n  A  $5\n  B\n2024-02-30 Shop\r\n  A  $5\n?? junk\n";
    const { tables } = parse(source);
    expect(blankInvalidEntries(source, tables)).toBe("2024-01-05 Shop\n  A  $5\n  B\n\r\n\n\n");
  });
});

const detection = detectLedger(runCommand);
const fixtures = negativeCases
  .map((negativeCase) => negativeCase.fixture)
  .filter((fixture) => fixture.startsWith("packages/core/fixtures/invalid/"));
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-recovery-"));

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

describe.skipIf(detection.status === "absent")("recovery agrees with ledger", () => {
  describe.each(fixtures)("%s", (fixture) => {
    const path = join(repositoryRoot, fixture);
    const source = readFileSync(path, "utf8");
    const { tables, diagnostics } = parse(source);

    it("reports each invalid entry at the line ledger reports its error", () => {
      const { status, stderr } = runProcess("ledger", ["-f", path, "print"]);
      const lines = ledgerErrorLines(stderr);
      expect(status).toBe(lines.length);
      expect(firstErrorLines(source, tables, diagnostics)).toEqual(lines);
    });

    it("reads every other entry as ledger reads it without the invalid ones", () => {
      const blanked = blankInvalidEntries(source, tables);
      const blankedPath = join(scratch, fixture.replaceAll("/", "-"));
      writeFileSync(blankedPath, blanked);
      expect(judgeLedgerRun(runProcess, blankedPath)).toEqual({ outcome: "accepted" });
      const { transactions } = tables;
      const directives = tables.entries.filter(
        (entry): entry is DirectiveView => entry.kind === "directive",
      );
      const view = readLedgerView(runCommand, blankedPath, ledgerDecimalMarkOf(blanked));
      expect(compareTransactions(source, transactions, view.postings)).toEqual([]);
      expect(compareDeclarations(transactions, directives, view)).toEqual([]);
    });
  });
});

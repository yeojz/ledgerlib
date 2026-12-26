import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "../src/parser/parser.js";
import { generatedJournals, onlyCoreRefuses } from "../test-support/journal-generator.js";
import { propertySeed } from "../test-support/property-parameters.js";
import {
  detectLedger,
  judgeLedgerRun,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "./ledger-runner.js";
import { firstErrorLines, ledgerErrorLines } from "./recovery.js";

const detection = detectLedger(runCommand);
warnLedgerAbsent(detection, "generated journal");
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-generated-"));
// Each run starts ledger once per entry it checks, so the sample stays small and fixed.
const parameters = { seed: propertySeed, numRuns: 100 };
// A hundred journals start ledger a few hundred times, longer than one test's default limit.
const ledgerSample = { timeout: 120_000 };

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

/** Read after an entry only the core refuses, so an entry that silently ends ledger's reading fails. */
const sentinel =
  "2024-01-01 Example Sentinel\n    Expenses:Food  $1.00\n    Assets:Bank:Checking\n";

function scratchJournal(source: string): string {
  const path = join(scratch, "generated.journal");
  writeFileSync(path, source);
  return path;
}

describe.skipIf(detection.status === "absent")("generated journals agree with ledger", () => {
  it(
    `accepts every journal of readable entries (seed ${parameters.seed}, ${parameters.numRuns} runs)`,
    ledgerSample,
    async () => {
      await fc.assert(
        fc.property(generatedJournals, ({ readableSource }) => {
          expect(judgeLedgerRun(runProcess, scratchJournal(readableSource))).toEqual({
            outcome: "accepted",
          });
        }),
        parameters,
      );
    },
  );

  it(
    `reads every entry only the core refuses and the transaction after it (seed ${parameters.seed}, ${parameters.numRuns} runs)`,
    ledgerSample,
    async () => {
      let checked = 0;
      await fc.assert(
        fc.property(generatedJournals, ({ entries }) => {
          for (const entry of entries.filter(onlyCoreRefuses)) {
            const { status, stdout, stderr } = runProcess("ledger", [
              "-f",
              scratchJournal(`${entry.text}\n${sentinel}`),
              "print",
            ]);
            expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
            expect(stdout).toContain("Example Sentinel");
            checked += 1;
          }
        }),
        parameters,
      );
      expect(checked).toBeGreaterThan(0);
    },
  );

  it(
    `refuses every entry ledger refuses on its own, at the line of its first error (seed ${parameters.seed}, ${parameters.numRuns} runs)`,
    ledgerSample,
    async () => {
      let checked = 0;
      await fc.assert(
        fc.property(generatedJournals, ({ entries }) => {
          for (const entry of entries.filter((candidate) => candidate.refusedBy === "both")) {
            const { status, stderr } = runProcess("ledger", [
              "-f",
              scratchJournal(entry.text),
              "print",
            ]);
            const { tables, diagnostics } = parse(entry.text);
            const lines = ledgerErrorLines(stderr);
            expect(status).toBe(1);
            // Ledger also refuses a transaction that only fails to balance; that is no parse error.
            expect(stderr).not.toContain("While balancing transaction");
            expect(lines).toEqual(firstErrorLines(entry.text, tables, diagnostics));
            checked += 1;
          }
        }),
        parameters,
      );
      expect(checked).toBeGreaterThan(0);
    },
  );
});

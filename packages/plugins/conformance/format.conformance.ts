import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "@ledgerlib/core";
import { afterAll, describe, expect, it } from "vitest";
import { listJournalFixtures, repositoryRoot } from "../../core/conformance/journal-fixtures.js";
import {
  detectLedger,
  judgeLedgerRun,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { formatJournal, readFormatStyle } from "../src/index.js";
import type { FormatStyle } from "../src/index.js";

// ledger reads a journal through these four; formatting must leave every one of them byte for byte.
const ledgerReadings = [["print"], ["csv"], ["bal"], ["reg"]] as const;

// A wide style, and the narrowest one, whose column every account overflows.
const fixedStyles: readonly FormatStyle[] = [
  { indent: 2, amountColumn: 48 },
  { indent: 8, amountColumn: 1 },
];

const detection = detectLedger(runCommand);
warnLedgerAbsent(detection, "journal");
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-format-"));
const fixtures = listJournalFixtures(repositoryRoot);

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

function scratchJournal(name: string, source: string): string {
  const path = join(scratch, name);
  writeFileSync(path, source);
  return path;
}

function ledgerReads(path: string): readonly string[] {
  return ledgerReadings.map((args) => runCommand("ledger", ["-f", path, ...args]));
}

function stylesFor(source: string): readonly FormatStyle[] {
  const { style } = readFormatStyle(parse(source).tables, "fixture");
  return style === undefined ? fixedStyles : [style, ...fixedStyles];
}

describe.skipIf(detection.status === "absent")(
  "ledger reads a formatted journal as the original",
  () => {
    it("covers the format fixtures", () => {
      expect(fixtures.filter((path) => path.includes("conformance/fixtures/format/"))).toHaveLength(
        4,
      );
    });

    for (const fixture of fixtures) {
      const source = readFileSync(join(repositoryRoot, fixture), "utf8");
      const { tables, diagnostics } = parse(source);
      const invalidEntries = tables.entries.filter((entry) => entry.kind === "invalid");

      if (invalidEntries.length > 0) {
        it(`keeps every invalid entry of ${fixture} byte for byte`, () => {
          for (const style of fixedStyles) {
            const formatted = formatJournal(tables, style);
            let from = 0;
            for (const entry of invalidEntries) {
              const at = formatted.indexOf(entry.text, from);
              expect(at, entry.text).toBeGreaterThanOrEqual(from);
              from = at + entry.text.length;
            }
          }
        });
      }

      if (diagnostics.length > 0) {
        continue;
      }

      it(`${fixture} reads the same in ledger's print, csv, bal and reg once formatted`, () => {
        const original = scratchJournal("original.journal", source);
        if (judgeLedgerRun(runProcess, original).outcome !== "accepted") {
          return;
        }
        const before = ledgerReads(original);
        for (const style of stylesFor(source)) {
          const formatted = formatJournal(tables, style);
          expect(formatJournal(parse(formatted).tables, style)).toBe(formatted);
          if (formatted !== source) {
            expect(ledgerReads(scratchJournal("formatted.journal", formatted))).toEqual(before);
          }
        }
      });
    }
  },
);

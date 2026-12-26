import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parse } from "@ledgerlib/core";
import { readFormatStyle, type TransactionRow } from "@ledgerlib/plugins";
import { joinPatternWords } from "@ledgerlib/plugins/internal";
import { afterAll, describe, expect, it } from "vitest";
import { listJournalFixtures, repositoryRoot } from "../../core/conformance/journal-fixtures.js";
import {
  detectLedger,
  judgeLedgerRun,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "../src/index.js";
import type { PrintRequest } from "../src/index.js";
import { requestIssuesOf } from "../src/diagnostics.js";

/*
 * The print report's proof (P2): ledger 3.4.1 reads what ledgerlib prints as the transactions
 * ledger itself selects. For every fixture ledger accepts and a set of selections, ledger's own
 * `print --raw` with the same words is the original selection: ledgerlib's text as written is that
 * text byte for byte, and ledger's csv, bal and print of ledgerlib's text, laid out in a style or
 * not, are ledger's csv, bal and print of it.
 */

const fixedClock = new Date(2025, 0, 2, 3, 4, 5);
const style = "#ledgerlib option format indent 2\n#ledgerlib option format amount-column 48\n";
const readings = [["csv"], ["bal"], ["print"]] as const;

const detection = detectLedger(runCommand);
warnLedgerAbsent(detection, "journal");
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-print-"));

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

/** Every file of a folder by its path below the folder, so an include line reads its parts. */
function layoutOf(folder: string, below = ""): Record<string, string> {
  const layout: Record<string, string> = {};
  for (const entry of readdirSync(join(folder, below), { withFileTypes: true })) {
    const place = below === "" ? entry.name : `${below}/${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(layout, layoutOf(folder, place));
    } else if (entry.name.endsWith(".journal") || entry.name.endsWith(".ledger")) {
      layout[place] = readFileSync(join(folder, place), "utf8");
    }
  }
  return layout;
}

type Selection = {
  readonly name: string;
  readonly request: Omit<PrintRequest, "journals">;
};

/** The words ledger takes for a request: dates, then the patterns joined as the orchestrator joins them. */
function ledgerWords({ begin, end, period, patterns = [], payees = [] }: Selection["request"]) {
  return [
    ...(begin === undefined ? [] : ["-b", begin]),
    ...(end === undefined ? [] : ["-e", end]),
    ...(period === undefined ? [] : ["-p", period]),
    ...joinPatternWords({ accounts: patterns, payees }),
  ];
}

/** A word of letters from a name, which reads the same as a pattern in ledger and in ledgerlib. */
function letters(text: string | undefined): string | undefined {
  return /[A-Za-z]{2,}/u.exec(text ?? "")?.[0];
}

/** Selections that each select something of these transactions, read from their rows. */
function selectionsOf(rows: readonly TransactionRow[]): readonly Selection[] {
  const middle = rows[Math.floor(rows.length / 2)];
  const last = rows.at(-1);
  const account = letters(middle?.postings[0]?.account.split(":").at(-1));
  const other = letters(rows[0]?.postings.at(-1)?.account.split(":")[0]);
  const payee = letters(middle?.payee);
  const selections: Selection[] = [
    { name: "everything", request: {} },
    { name: "everything raw", request: { raw: true } },
  ];
  if (middle !== undefined) {
    selections.push({ name: `from ${middle.date}`, request: { begin: middle.date } });
    selections.push({
      name: `the year ${middle.date.slice(0, 4)}`,
      request: { period: middle.date.slice(0, 4) },
    });
  }
  if (middle !== undefined && last !== undefined && last.date > middle.date) {
    selections.push({
      name: `from ${middle.date} to ${last.date}`,
      request: { begin: middle.date, end: last.date },
    });
  }
  if (account !== undefined) {
    selections.push({ name: `account ${account}`, request: { patterns: [account] } });
  }
  if (payee !== undefined) {
    selections.push({ name: `payee ${payee}`, request: { payees: [payee] } });
  }
  if (account !== undefined && payee !== undefined) {
    selections.push({
      name: `${account} and @${payee}`,
      request: { patterns: [account], payees: [payee] },
    });
  }
  if (account !== undefined && other !== undefined && payee !== undefined) {
    selections.push({
      name: `( ${account} ${other} ) and @${payee}`,
      request: { patterns: [account, other], payees: [payee] },
    });
  }
  return selections;
}

let written = 0;

function scratchJournal(text: string): string {
  written += 1;
  const folder = join(scratch, String(written));
  mkdirSync(folder);
  const path = join(folder, "selection.journal");
  writeFileSync(path, text);
  return path;
}

/** What ledger reads from a journal: each reading's exit status and output, and whether it complained. */
function ledgerReads(path: string) {
  return readings.map((args) => {
    const { status, stdout, stderr } = runProcess("ledger", ["-f", path, ...args]);
    return { status, stdout, complained: stderr !== "" };
  });
}

const fixtures = listJournalFixtures(repositoryRoot);
const covered: string[] = [];

describe.skipIf(detection.status === "absent")(
  "ledger reads printed transactions as the transactions it selects",
  () => {
    for (const fixture of fixtures) {
      const path = join(repositoryRoot, fixture);
      const source = readFileSync(path, "utf8");
      const folder = dirname(path);
      const address = basename(path);

      it(`${fixture}: every selection reads back as ledger's own`, async () => {
        if (judgeLedgerRun(runProcess, path).outcome !== "accepted") {
          return;
        }
        const layout = layoutOf(folder);
        // Style lines go first, so a file that opens with frontmatter or a byte order mark keeps its own top.
        const styled =
          source.startsWith("#ledgerlib") || source.startsWith("\uFEFF")
            ? undefined
            : `${style}${source}`;
        const declaresStyle = readFormatStyle(parse(source).tables, "fixture").style !== undefined;
        const journals = [{ name: "fixture", address }] as const;
        const plain = createOrchestrator({
          store: createMemoryStore(layout),
          config: builtinConfig,
          now: () => fixedClock,
        });
        const listed = await plain.transactions({ journals });
        if (!listed.ok) {
          return;
        }
        covered.push(fixture);
        const rows = (listed.rows ?? []) as readonly TransactionRow[];
        const withStyle =
          styled === undefined
            ? undefined
            : createOrchestrator({
                store: createMemoryStore({ ...layout, [address]: styled }),
                config: builtinConfig,
                now: () => fixedClock,
              });
        for (const { name, request } of selectionsOf(rows)) {
          const words = ledgerWords(request);
          const original = runProcess("ledger", ["-f", path, "print", "--raw", ...words]);
          expect(original.status, name).toBe(0);
          const printed = await plain.print({ journals, ...request });
          expect(requestIssuesOf(printed.diagnostics), name).toEqual([]);
          const asWritten = source.includes("\r") ? undefined : original.stdout;
          if (asWritten !== undefined && (request.raw === true || !declaresStyle)) {
            expect(printed.output, name).toBe(asWritten);
          }
          const theirs = ledgerReads(scratchJournal(original.stdout));
          expect(ledgerReads(scratchJournal(printed.output ?? "")), name).toEqual(theirs);
          if (withStyle !== undefined) {
            const laidOut = await withStyle.print({ journals, ...request });
            expect(requestIssuesOf(laidOut.diagnostics), name).toEqual([]);
            expect(ledgerReads(scratchJournal(laidOut.output ?? "")), `${name}, styled`).toEqual(
              theirs,
            );
          }
        }
      });
    }

    it("covers every kind of fixture folder", () => {
      // The others are fixtures ledger refuses or whose diagnostics include an error, which print does not run on.
      expect(covered.length).toBeGreaterThanOrEqual(146);
      // Periodic transactions are never printed, so these check that print leaves them out as ledger does.
      expect(covered).toEqual(
        expect.arrayContaining([
          "packages/core/fixtures/accepted/43-periodic-transactions.journal",
          "packages/core/fixtures/accepted/44-periodic-transactions-crlf.journal",
        ]),
      );
      for (const folder of ["format/", "include/", "lots/", "multi-journal/", "periods/"]) {
        expect(
          covered.some((fixture) => fixture.includes(folder)),
          folder,
        ).toBe(true);
      }
    });
  },
);

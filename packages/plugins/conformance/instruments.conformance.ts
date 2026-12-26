import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountTreeKey,
  accountsPlugin,
  balancedAmountsKey,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  lotsPlugin,
  pricesPlugin,
  summariseBalances,
  balanceQuery,
  tagsPlugin,
} from "../src/index.js";
import { instrumentsPlugin } from "../src/instruments/instruments.js";
import { compareBalances } from "./compare-balances.js";
import { readLedgerBalances, totalOfLedgerBalances } from "./ledger-balance.js";

const instrumentsDirectory = join(import.meta.dirname, "fixtures/instruments");
const instrumentTagLine =
  /^[ \t]+; (?:instrument|maturity|rate|day-count|compounding|payout|face):.*\n/gm;
const reportCommands = ["csv", "bal", "reg"] as const;

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(instrumentsDirectory)
  .filter((name) => name.endsWith(".journal"))
  .toSorted();

warnLedgerAbsent(detection, "balance");

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    lotsPlugin,
    instrumentsPlugin,
    balancePlugin,
  ],
});

async function ourBalances(path: string) {
  const parsed = parse(readFileSync(path, "utf8"));
  const { diagnostics } = parsed;
  const result = await host.run(journalSetOf(parsed));
  const summary = summariseBalances(
    result.use(journalTablesKey),
    {
      tree: result.use(accountTreeKey),
      balanced: result.use(balancedAmountsKey),
      postings: result.use(journalReferencesKey),
    },
    balanceQuery(),
  );
  return { diagnostics: [...diagnostics, ...result.diagnostics], summary };
}

describe("instrument fixtures", () => {
  it("are found", () => {
    expect(fixtureNames.length).toBeGreaterThan(0);
  });
});

describe.skipIf(detection.status === "absent")("instruments against ledger", () => {
  it.each(fixtureNames)("passes ledger --pedantic for %s", (name) => {
    const { status, stderr } = runProcess("ledger", [
      "--pedantic",
      "-f",
      join(instrumentsDirectory, name),
      "print",
    ]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  });

  it.each(fixtureNames)(
    "gives ledger the same csv, bal and reg for %s with and without the instrument tags",
    (name) => {
      const path = join(instrumentsDirectory, name);
      const source = readFileSync(path, "utf8");
      expect(source).toMatch(instrumentTagLine);
      const directory = mkdtempSync(join(tmpdir(), "ledgerlib-instruments-"));
      try {
        const untagged = join(directory, "untagged.journal");
        writeFileSync(untagged, source.replace(instrumentTagLine, ""));
        for (const command of reportCommands) {
          expect(runCommand("ledger", ["-f", untagged, command])).toBe(
            runCommand("ledger", ["-f", path, command]),
          );
        }
      } finally {
        rmSync(directory, { recursive: true });
      }
    },
  );

  it("refuses the instrument tags on a posting unless they are declared, then carries them in csv", () => {
    const source = readFileSync(join(instrumentsDirectory, "term-deposit.journal"), "utf8");
    const tagLines = source.match(instrumentTagLine) ?? [];
    expect(tagLines.length).toBeGreaterThan(0);
    const untaggedSource = source.replace(instrumentTagLine, "");
    const openingPosting = "    Assets:Deposits:Term          SGD 10,000.00\n";
    expect(untaggedSource).toContain(openingPosting);
    const onPosting = untaggedSource.replace(openingPosting, openingPosting + tagLines.join(""));
    const declarations = tagLines
      .map((line) => `tag ${line.trim().slice(2).split(":")[0]}\n`)
      .join("");
    const directory = mkdtempSync(join(tmpdir(), "ledgerlib-instruments-"));
    try {
      const untagged = join(directory, "untagged.journal");
      const undeclared = join(directory, "undeclared.journal");
      const declared = join(directory, "declared.journal");
      writeFileSync(untagged, untaggedSource);
      writeFileSync(undeclared, onPosting);
      writeFileSync(declared, declarations + onPosting);

      const refused = runProcess("ledger", ["--pedantic", "-f", undeclared, "print"]);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("Unknown metadata tag");

      expect(runProcess("ledger", ["--pedantic", "-f", declared, "print"]).status).toBe(0);
      const taggedCsv = runCommand("ledger", ["-f", declared, "csv"]);
      expect(taggedCsv).not.toBe(runCommand("ledger", ["-f", untagged, "csv"]));
      expect(taggedCsv).toContain("instrument: deposit");
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  it.each(fixtureNames)("shows the same balances as ledger for %s", async (name) => {
    const path = join(instrumentsDirectory, name);
    const report = await ourBalances(path);
    expect(report.diagnostics).toEqual([]);
    const ledgerBalances = readLedgerBalances(runCommand, path);
    expect(
      compareBalances(
        report.summary.accounts.map((line) => ({ account: line.account, amounts: line.amounts })),
        ledgerBalances,
      ),
    ).toEqual([]);
    expect(
      compareBalances(
        [{ account: "Total", amounts: report.summary.total }],
        [{ account: "Total", amounts: totalOfLedgerBalances(ledgerBalances) }],
      ),
    ).toEqual([]);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser/parser.js";
import type { DirectiveView } from "../src/tables/views.js";
import { compareDeclarations, compareTransactions } from "./compare.js";
import {
  describeVersionMismatch,
  detectLedger,
  judgeLedgerRun,
  readLedgerView,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "./ledger-runner.js";
import { describeAcceptanceIssue } from "./ledger-acceptance.js";
import { ledgerDecimalMarkOf } from "./ledger-csv.js";
import { listJournalFixtures, repositoryRoot } from "./journal-fixtures.js";
import { negativeCases } from "./negative-cases.js";

const acceptedDirectory = join(import.meta.dirname, "../fixtures/accepted");
const recordedVersion: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "ledger-version.json"), "utf8"),
);

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(acceptedDirectory).filter((name) => name.endsWith(".journal"));

function readRecordedVersion(): string {
  if (
    typeof recordedVersion === "object" &&
    recordedVersion !== null &&
    "version" in recordedVersion &&
    typeof recordedVersion.version === "string"
  ) {
    return recordedVersion.version;
  }
  throw new Error("ledger-version.json must hold an object with a string `version`");
}

warnLedgerAbsent(detection, "journal");
if (detection.status === "present") {
  console.info(`conformance: ledger ${detection.version}`);
}

describe.skipIf(detection.status === "absent")("ledger conformance", () => {
  it("runs against the recorded ledger version", () => {
    if (detection.status === "absent") {
      return;
    }
    expect(describeVersionMismatch(detection.version, readRecordedVersion())).toBeUndefined();
  });

  it.each(fixtureNames)("agrees with ledger on %s", (name) => {
    const path = join(acceptedDirectory, name);
    const source = readFileSync(path, "utf8");
    const { tables, diagnostics } = parse(source);
    const { transactions } = tables;
    const directives = tables.entries.filter(
      (entry): entry is DirectiveView => entry.kind === "directive",
    );
    const view = readLedgerView(runCommand, path, ledgerDecimalMarkOf(source));
    expect(diagnostics).toEqual([]);
    expect(compareTransactions(source, transactions, view.postings)).toEqual([]);
    expect(compareDeclarations(transactions, directives, view)).toEqual([]);
  });
});

const journalFixtures = listJournalFixtures(repositoryRoot);
const expectedMessages: ReadonlyMap<string, string> = new Map(
  negativeCases.map((negativeCase) => [negativeCase.fixture, negativeCase.expectedMessage]),
);

describe("negative cases", () => {
  it.each(negativeCases.map((negativeCase) => negativeCase.fixture))(
    "%s is one of the journal fixtures in the repository",
    (fixture) => {
      expect(journalFixtures, `${fixture} has no fixture file`).toContain(fixture);
    },
  );
});

describe.skipIf(detection.status === "absent")("ledger acceptance of every journal fixture", () => {
  it.each(journalFixtures)("ledger and the negative-case list agree on %s", (fixture) => {
    const run = judgeLedgerRun(runProcess, join(repositoryRoot, fixture));
    expect(describeAcceptanceIssue(fixture, run, expectedMessages.get(fixture))).toBeUndefined();
  });
});

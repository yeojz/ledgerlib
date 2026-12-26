import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { afterAll, describe, expect, it } from "vitest";
import { addDecimals } from "../../core/conformance/compare.js";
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
  balancingPlugin,
  balanceQuery,
  commoditiesPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  summariseBalances,
} from "../src/index.js";
import { compareBalances } from "./compare-balances.js";
import { readLedgerBalances } from "./ledger-balance.js";

const fixtureDirectory = join(import.meta.dirname, "fixtures/aggregates");
const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(fixtureDirectory).filter((name) => name.endsWith(".journal"));

warnLedgerAbsent(detection, "journal");

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
});

// ledgerlib's own lines under an account directive: the journal tags and the aggregated account.
const ledgerlibTagLine = /^ {4}; (?:journal|aggregates): .*\n/gmu;

// The aggregating account of the household and the account each member keeps for it.
const aggregating = "Equity:Members:Funds";
const aggregated = "Assets:Shared:Household";
const members = ["member-a", "member-b"];

const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-aggregates-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The text of one fixture. */
function sourceOf(name: string): string {
  return readFileSync(join(fixtureDirectory, name), "utf8");
}

/** A decimal's exact value, with no trailing zeros: `-300`, `12.5`. */
function exactText({
  quantity,
  scale,
}: {
  readonly quantity: bigint;
  readonly scale: number;
}): string {
  let digits = quantity;
  let places = scale;
  while (places > 0 && digits % 10n === 0n) {
    digits /= 10n;
    places -= 1;
  }
  const sign = digits < 0n ? "-" : "";
  const text = (digits < 0n ? -digits : digits).toString().padStart(places + 1, "0");
  return places === 0
    ? `${sign}${text}`
    : `${sign}${text.slice(0, -places)}.${text.slice(-places)}`;
}

/** Each commodity's total, as `<exact value> <commodity>`, of the given accounts' rolled-up balances in ledger. */
function ledgerTotal(paths: readonly (readonly [string, string])[]): readonly string[] {
  const totals = new Map<string, { quantity: bigint; scale: number }>();
  for (const [path, account] of paths) {
    const line = readLedgerBalances(runCommand, path).find((each) => each.account === account);
    for (const amount of line?.amounts ?? []) {
      const sum = totals.get(amount.commodity) ?? { quantity: 0n, scale: 0 };
      totals.set(amount.commodity, addDecimals(sum, amount));
    }
  }
  return [...totals]
    .filter(([, total]) => total.quantity !== 0n)
    .map(([commodity, total]) => `${exactText(total)} ${commodity}`);
}

describe("aggregate fixtures", () => {
  it("are found, and the household's names both members and the account they keep", () => {
    expect(fixtureNames.toSorted()).toEqual([
      "household.journal",
      "member-a.journal",
      "member-b.journal",
    ]);
    expect(sourceOf("household.journal")).toContain(
      `account ${aggregating}\n    ; journal: member-a\n    ; journal: member-b\n    ; aggregates: ${aggregated}\n`,
    );
  });

  it("drop exactly their journal and aggregates lines when read without them", () => {
    const source = sourceOf("household.journal");
    const dropped =
      source.split("\n").length - source.replaceAll(ledgerlibTagLine, "").split("\n").length;
    expect(dropped).toBe(3);
  });
});

describe.skipIf(detection.status === "absent")("aggregate fixtures against ledger", () => {
  it.each(fixtureNames)("%s is accepted by ledger --pedantic, with nothing on stderr", (name) => {
    const { status, stderr } = runProcess("ledger", [
      "-f",
      join(fixtureDirectory, name),
      "--pedantic",
      "bal",
    ]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  });

  it.each(fixtureNames)(
    "%s reads the same in ledger without its journal and aggregates lines",
    (name) => {
      const stripped = join(scratch, name);
      writeFileSync(stripped, sourceOf(name).replaceAll(ledgerlibTagLine, ""));
      for (const command of ["csv", "bal", "reg"]) {
        expect(
          runCommand("ledger", ["-f", join(fixtureDirectory, name), "--pedantic", command]),
        ).toBe(runCommand("ledger", ["-f", stripped, "--pedantic", command]));
      }
    },
  );

  it.each(fixtureNames)("%s alone shows the same balances as ledger", async (name) => {
    const path = join(fixtureDirectory, name);
    const result = await host.run(journalSetOf(parse(sourceOf(name))));
    const summary = summariseBalances(
      result.use(journalTablesKey),
      {
        tree: result.use(accountTreeKey),
        balanced: result.use(balancedAmountsKey),
        postings: result.use(journalReferencesKey),
      },
      balanceQuery(),
    );
    expect(summary.total).toEqual([]);
    const ourBalances = summary.accounts.map((line) => ({
      account: line.account,
      amounts: line.amounts,
    }));
    expect(compareBalances(ourBalances, readLedgerBalances(runCommand, path))).toEqual([]);
  });

  it("add up to zero in ledger's balances, as ledgerlib finds", () => {
    expect(
      ledgerTotal([
        [join(fixtureDirectory, "household.journal"), aggregating],
        ...members.map(
          (member) => [join(fixtureDirectory, `${member}.journal`), aggregated] as const,
        ),
      ]),
    ).toEqual([]);
  });

  it("are off by what ledger's balances are off by when a member's last entry is dropped", async () => {
    const source = sourceOf("member-b.journal");
    const dropped = source.replace(/\n\d{4}-\d{2}-\d{2} [^\n]*\n(?: {4}[^\n]*\n)+$/u, "\n");
    expect(dropped).not.toBe(source);
    const droppedPath = join(scratch, "member-b-dropped.journal");
    writeFileSync(droppedPath, dropped);
    expect(
      ledgerTotal([
        [join(fixtureDirectory, "household.journal"), aggregating],
        [join(fixtureDirectory, "member-a.journal"), aggregated],
        [droppedPath, aggregated],
      ]),
    ).toEqual(["-300 USD"]);
    const result = await host.run(
      journalSetOf(
        new Map([
          ["household", parse(sourceOf("household.journal"))],
          ["member-a", parse(sourceOf("member-a.journal"))],
          ["member-b", parse(dropped)],
        ]),
        "household",
      ),
    );
    expect(result.diagnostics.map((found) => found.message)).toEqual([
      'The USD balances of this account and of "Assets:Shared:Household" in the journals it aggregates do not add up to zero; they are off by -300.00 USD. This account holds -1,600.00 USD, journal "member-a" 1,000.00 USD and journal "member-b" 300.00 USD. Find the entry recorded on one side only, or correct its amount.',
    ]);
  });
});

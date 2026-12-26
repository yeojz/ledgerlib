import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { afterAll, describe, expect, it } from "vitest";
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

const fixtureDirectory = join(import.meta.dirname, "fixtures/one-sided");
const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(fixtureDirectory).filter((name) => name.endsWith(".journal"));

warnLedgerAbsent(detection, "journal");

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
});

// ledgerlib's own lines under an account directive: the journal tag and the remote account.
const ledgerlibTagLine = /^ {4}; (?:journal|remote): .*\n/gmu;

const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-one-sided-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("one-sided journal reference fixtures", () => {
  it("are found, and one of them names a remote account", () => {
    expect(fixtureNames.toSorted()).toEqual(["household.journal", "member.journal"]);
    expect(readFileSync(join(fixtureDirectory, "member.journal"), "utf8")).toContain(
      "    ; remote: Equity:Contributions:Members\n",
    );
  });

  it("drop exactly their journal and remote lines when read without them", () => {
    const source = readFileSync(join(fixtureDirectory, "member.journal"), "utf8");
    const dropped =
      source.split("\n").length - source.replaceAll(ledgerlibTagLine, "").split("\n").length;
    expect(dropped).toBe(2);
  });
});

describe.skipIf(detection.status === "absent")(
  "one-sided journal reference fixtures against ledger",
  () => {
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
      "%s reads the same in ledger without its journal and remote lines",
      (name) => {
        const source = readFileSync(join(fixtureDirectory, name), "utf8");
        const stripped = join(scratch, name);
        writeFileSync(stripped, source.replaceAll(ledgerlibTagLine, ""));
        for (const command of ["csv", "bal", "reg"]) {
          expect(
            runCommand("ledger", ["-f", join(fixtureDirectory, name), "--pedantic", command]),
          ).toBe(runCommand("ledger", ["-f", stripped, "--pedantic", command]));
        }
      },
    );

    it.each(fixtureNames)("%s alone shows the same balances as ledger", async (name) => {
      const path = join(fixtureDirectory, name);
      const parsed = parse(readFileSync(path, "utf8"));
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
      expect(summary.total).toEqual([]);
      const ourBalances = summary.accounts.map((line) => ({
        account: line.account,
        amounts: line.amounts,
      }));
      expect(compareBalances(ourBalances, readLedgerBalances(runCommand, path))).toEqual([]);
    });
  },
);

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountTreeKey,
  accountsPlugin,
  balancedAmountsKey,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  summariseBalances,
  balanceQuery,
} from "../src/index.js";
import { compareBalances } from "./compare-balances.js";
import { readLedgerBalances } from "./ledger-balance.js";

const fixtureDirectory = join(import.meta.dirname, "fixtures/multi-journal");
const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(fixtureDirectory).filter((name) => name.endsWith(".journal"));

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, journalReferencesPlugin],
});

describe("multi-journal fixtures", () => {
  it("are found", () => {
    expect(fixtureNames.toSorted()).toEqual(["household.journal", "personal.journal"]);
  });
});

describe.skipIf(detection.status === "absent")("multi-journal fixtures against ledger", () => {
  it.each(fixtureNames)("show the same balances as ledger for %s alone", async (name) => {
    const path = join(fixtureDirectory, name);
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
    expect([...diagnostics, ...result.diagnostics]).toMatchObject([
      { code: "journal-references/unknown-journal", severity: "warning" },
    ]);
    expect(summary.total).toEqual([]);
    const ourBalances = summary.accounts.map((line) => ({
      account: line.account,
      amounts: line.amounts,
    }));
    expect(compareBalances(ourBalances, readLedgerBalances(runCommand, path))).toEqual([]);
  });
});

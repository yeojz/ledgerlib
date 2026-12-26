import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { budgetFixtures, cases, differingCases, ledgerText } from "./budget-cases.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountsPlugin,
  balancingPlugin,
  budgetPlugin,
  commoditiesPlugin,
  journalReferencesPlugin,
} from "../src/index.js";

const detection = detectLedger(runCommand);

if (detection.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the budget conformance tests were skipped. Install ledger to run them.",
  );
}

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    budgetPlugin,
  ],
});

async function ourText(fixture: string, words: readonly string[]): Promise<string> {
  const run = await host.run(
    journalSetOf(parse(readFileSync(join(budgetFixtures, fixture), "utf8"))),
  );
  return run.report("budget", words).text;
}

describe.skipIf(detection.status === "absent")("the budget report against ledger's", () => {
  it.each(cases)("prints $fixture with $words as ledger does", async ({ fixture, words }) => {
    expect(await ourText(fixture, words)).toBe(ledgerText(fixture, words));
  });

  it.each(differingCases)(
    "differs from ledger on $fixture with $words, $why",
    async ({ fixture, words }) => {
      expect(await ourText(fixture, words)).not.toBe(ledgerText(fixture, words));
    },
  );

  // Every month of these fixtures holds a transaction, and only monthly or yearly budgets or none.
  it.each([
    ["plan.journal", []],
    ["halves.journal", []],
    ["unplanned.journal", ["--add-budget"]],
    ["unplanned.journal", ["--unbudgeted"]],
  ] as const)(
    "prints each block of %s with %j under --monthly as ledger prints that month",
    async (fixture, flags) => {
      const blocks = (await ourText(fixture, [...flags, "--monthly"])).split("\n\n");
      for (const block of blocks) {
        const [heading = "", ...lines] = block.split("\n");
        const month = heading.slice(0, 7);
        expect(lines.join("\n").trimEnd()).toBe(
          ledgerText(fixture, [...flags, "-p", month]).trimEnd(),
        );
      }
    },
  );
});

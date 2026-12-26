import { join } from "node:path";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import {
  budgetFixtures,
  cases,
  differingCases,
  ledgerText,
} from "../../plugins/conformance/budget-cases.js";
import { runCli } from "../src/main.js";

const detection = detectLedger(runCommand);

if (detection.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the budget command's conformance tests were skipped. Install ledger to run them.",
  );
}

/** What `ledgerlib budget` prints for a fixture and words, read from the fixture's folder with every built-in plugin. */
async function cliRun(
  fixture: string,
  words: readonly string[],
): Promise<{ readonly status: number; readonly stdout: string; readonly stderr: string }> {
  let stdout = "";
  let stderr = "";
  const status = await runCli(["budget", join(budgetFixtures, fixture), ...words], {
    ...createNodeConfigIo(),
    ...createNodeFolderIo(),
    cwd: () => budgetFixtures,
    // The budget report reads its journals through the store; only format and uuid read a file's bytes.
    readFileBytes: () => {
      throw new Error("The budget command must not read a file's bytes.");
    },
    writeStdout: (text) => {
      stdout += text;
    },
    writeStderr: (text) => {
      stderr += text;
    },
    // The budget report never reads today's date, so a run that reads the clock fails.
    now: () => {
      throw new Error("The budget command must not read the clock.");
    },
    newUuid: () => {
      throw new Error("The budget command makes no uuid.");
    },
  });
  return { status, stdout, stderr };
}

// The plugin's comparison classifies each case as agreeing with ledger or not; the command prints the same text.
describe.skipIf(detection.status === "absent")("the budget command against ledger's", () => {
  it.each(cases)("prints $fixture with $words as ledger does", async ({ fixture, words }) => {
    expect(await cliRun(fixture, words)).toEqual({
      status: 0,
      stdout: ledgerText(fixture, words),
      stderr: "",
    });
  });

  it.each(differingCases)(
    "differs from ledger on $fixture with $words, $why",
    async ({ fixture, words }) => {
      const run = await cliRun(fixture, words);
      expect(run.status).toBe(0);
      expect(run.stdout).not.toBe(ledgerText(fixture, words));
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
      const blocks = (await cliRun(fixture, [...flags, "--monthly"])).stdout.split("\n\n");
      expect(blocks.length).toBeGreaterThan(1);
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

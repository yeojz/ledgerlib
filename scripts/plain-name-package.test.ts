/*
 * The package with the plain name ledgerlib, which `npx ledgerlib` runs: the built command-line
 * tool, reached through it, answers as it does when run on its own.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const packagesFolder = join(import.meta.dirname, "..", "packages");
const plainName = join(packagesFolder, "ledgerlib", "bin.js");
const tool = join(packagesFolder, "cli", "dist", "bin.js");

describe("the package named ledgerlib", () => {
  let journals = "";

  beforeAll(() => {
    journals = mkdtempSync(join(tmpdir(), "ledgerlib-plain-name-"));
    writeFileSync(
      join(journals, "personal.journal"),
      "2024-01-05 * Grocery store\n    Expenses:Groceries    50.00 USD\n    Assets:Bank:Checking\n",
    );
  });

  afterAll(() => {
    rmSync(journals, { recursive: true, force: true });
  });

  function answerOf(bin: string, args: readonly string[]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [bin, ...args], {
      cwd: journals,
      encoding: "utf8",
    });
    return { status, stdout, stderr };
  }

  it.each([
    { args: ["--version"], status: 0 },
    { args: ["balance", "personal.journal"], status: 0 },
    { args: ["balance", "missing.journal"], status: 1 },
    { args: ["no-such-command"], status: 2 },
  ])("prints what the tool prints for $args, and exits with $status", ({ args, status }) => {
    const answer = answerOf(plainName, args);
    expect(answer).toEqual(answerOf(tool, args));
    expect(answer.status).toBe(status);
    expect(`${answer.stdout}${answer.stderr}`).not.toBe("");
  });
});

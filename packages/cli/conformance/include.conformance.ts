import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { runCli } from "../src/main.js";

// The orchestrator's nesting case: main.journal includes parts/a.journal, which includes sub/b.journal, which climbs with ../c.journal.
const caseFolder = resolve(
  import.meta.dirname,
  "../../orchestrator/conformance/fixtures/include/nesting",
);
const main = join(caseFolder, "main.journal");

const detection = detectLedger(runCommand);

if (detection.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the command-line tool's include conformance tests were skipped. Install ledger to run them.",
  );
}

const workingFolders = [
  ["the journal's own folder", caseFolder],
  ["the folder above it", dirname(caseFolder)],
  ["the system's root", parse(caseFolder).root],
] as const;

function isFileIn(cwd: string, path: string): boolean {
  try {
    return statSync(resolve(cwd, path)).isFile();
  } catch {
    return false;
  }
}

/** What `ledgerlib` prints when started in `cwd`, every relative path read from there as the process would. */
async function ledgerlibIn(cwd: string, argv: readonly string[]) {
  let stdout = "";
  let stderr = "";
  const status = await runCli(argv, {
    ...createNodeConfigIo(),
    ...createNodeFolderIo(),
    cwd: () => cwd,
    isFile: (path) => isFileIn(cwd, path),
    readFile: (path) => readFileSync(resolve(cwd, path), "utf8"),
    readFileBytes: (path) => readFileSync(resolve(cwd, path)),
    writeStdout: (text) => {
      stdout += text;
    },
    writeStderr: (text) => {
      stderr += text;
    },
    now: () => new Date(2025, 0, 2, 3, 4, 5),
    newUuid: () => "00000000-0000-4000-8000-000000000001",
  });
  return { status, stdout, stderr };
}

function ledgerIn(cwd: string, args: readonly string[]): string {
  const ran = spawnSync("ledger", args, { cwd, encoding: "utf8" });
  expect({ status: ran.status, stderr: ran.stderr }).toEqual({
    status: 0,
    stderr: "",
  });
  return ran.stdout;
}

describe.skipIf(detection.status === "absent")(
  "a journal with parts named by its absolute path, against ledger 3.4.1",
  () => {
    it.each(workingFolders)("registers as ledger does from %s", async (_, cwd) => {
      expect(await ledgerlibIn(cwd, ["register", main])).toEqual({
        status: 0,
        stdout: ledgerIn(cwd, ["-f", main, "reg", "-y", "%Y-%m-%d"]),
        stderr: "",
      });
    });

    it.each(workingFolders)("balances as ledger does from %s", async (_, cwd) => {
      expect(await ledgerlibIn(cwd, ["balance", main])).toEqual({
        status: 0,
        stdout: ledgerIn(cwd, ["-f", main, "bal"]),
        stderr: "",
      });
    });
  },
);

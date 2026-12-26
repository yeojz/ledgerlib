import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { runCli } from "../src/main.js";
import { unreadableFileMessage } from "../src/unreadable-file.js";

// Every path is read from the core's fixtures folder, which holds the folder `accepted` and neither missing file.
const fixtures = resolve(import.meta.dirname, "../../core/fixtures");

const detection = detectLedger(runCommand);

if (detection.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the command-line tool's unreadable journal conformance tests were skipped. Install ledger to run them.",
  );
}

function isFileIn(cwd: string, path: string): boolean {
  try {
    return statSync(resolve(cwd, path)).isFile();
  } catch {
    return false;
  }
}

/** What `ledgerlib` gives when started in `cwd`, every relative path read from there as the process would. */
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

function ledgerStatusIn(cwd: string, args: readonly string[]): number | null {
  return spawnSync("ledger", args, { cwd, encoding: "utf8" }).status;
}

/** The ways the command-line tool names one journal, each with the ledger command it answers for. */
const forms = [
  ["register, given the file", (path: string) => ["register", path], "register"],
  ["register, given -j", (path: string) => ["register", "-j", `books=${path}`], "register"],
  ["balance, given the file", (path: string) => ["balance", path], "balance"],
  ["balance, given -j", (path: string) => ["balance", "-j", `books=${path}`], "balance"],
  ["format", (path: string) => ["format", path], "print"],
  ["uuid", (path: string) => ["uuid", path], "print"],
] as const;

async function expectLedgerStatus(
  { cwd, path }: { cwd: string; path: string },
  argv: readonly string[],
  ledgerCommand: string,
): Promise<void> {
  const ledgerStatus = ledgerStatusIn(cwd, ["-f", path, ledgerCommand]);
  expect(ledgerStatus).toBe(1);
  expect(await ledgerlibIn(cwd, argv)).toEqual({
    status: ledgerStatus,
    stdout: "",
    stderr: `${unreadableFileMessage(path)}\n`,
  });
}

const opening =
  "2024-01-05 Example Grocer\n    Expenses:Food  12.50 USD\n    Assets:Bank:Checking\n";

// Root reads a file whatever its mode, so a file kept from reading is only unreadable to another user.
const runsAsRoot = process.getuid?.() === 0;

/**
 * What ledger 3.4.1 gives for a file it may not read, on each host its conformance runs on. The
 * build differs: the pinned nixpkgs build on Linux reads the file as an empty journal, and the
 * Homebrew build on macOS refuses it.
 */
const ledgerOnFileItMayNotRead: Partial<
  Record<NodeJS.Platform, { status: number; stdout: string; stderr: string }>
> = {
  linux: { status: 0, stdout: "", stderr: "" },
  darwin: { status: 1, stdout: "", stderr: "Error: Could not open file: Permission denied\n" },
};

describe.skipIf(detection.status === "absent")(
  "a journal path that cannot be read, against ledger 3.4.1",
  () => {
    let scratch = "";

    beforeAll(() => {
      scratch = mkdtempSync(join(tmpdir(), "ledgerlib-cli-unreadable-"));
      mkdirSync(join(scratch, "(old)"));
      writeFileSync(join(scratch, "(old)/a.journal"), opening);
      writeFileSync(join(scratch, "(ok).journal"), opening);
      for (const locked of ["locked.journal", "(locked).journal"]) {
        writeFileSync(join(scratch, locked), opening);
        chmodSync(join(scratch, locked), 0o000);
      }
      mkdirSync(join(scratch, "shut"));
      writeFileSync(join(scratch, "shut/inside.journal"), opening);
      writeFileSync(join(scratch, "shut/(inside).journal"), opening);
      chmodSync(join(scratch, "shut"), 0o000);
    });

    afterAll(() => {
      // The folder is opened again so that its files can be removed.
      chmodSync(join(scratch, "shut"), 0o755);
      rmSync(scratch, { recursive: true, force: true });
    });

    describe.each([
      ["the system's root folder", "fixtures", "/"],
      ["a folder", "fixtures", "accepted"],
      ["a folder whose name is no journal name", "scratch", "(old)"],
      ["a path that does not exist", "fixtures", "does-not-exist.journal"],
      [
        "a path that does not exist, whose name is no journal name",
        "fixtures",
        "(missing).journal",
      ],
    ] as const)("%s", (_, folder, path) => {
      it.each(forms)("exits with ledger's status from %s", async (_form, argvOf, ledgerCommand) => {
        const cwd = folder === "fixtures" ? fixtures : scratch;
        await expectLedgerStatus({ cwd, path }, argvOf(path), ledgerCommand);
      });
    });

    describe.skipIf(runsAsRoot).each([
      ["a file inside a folder that cannot be entered", "shut/inside.journal"],
      [
        "a file inside a folder that cannot be entered, whose name is no journal name",
        "shut/(inside).journal",
      ],
    ])("%s", (_, path) => {
      it.each(forms)("exits with ledger's status from %s", async (_form, argvOf, ledgerCommand) => {
        await expectLedgerStatus({ cwd: scratch, path }, argvOf(path), ledgerCommand);
      });
    });

    // A deliberate difference: on Linux ledger reads a file it may not read as an empty journal and
    // exits 0; on macOS it exits 1 with its own message. ledgerlib exits 1 with its own on both.
    describe.skipIf(runsAsRoot).each([
      ["a file without read permission", "locked.journal"],
      ["a file without read permission, whose name is no journal name", "(locked).journal"],
    ])("%s", (_, path) => {
      it.each(forms)(
        "exits 1 from %s, where ledger gives its result for this host",
        async (_form, argvOf, ledgerCommand) => {
          const ledger = spawnSync("ledger", ["-f", path, ledgerCommand], {
            cwd: scratch,
            encoding: "utf8",
          });
          const expected = ledgerOnFileItMayNotRead[process.platform];
          expect(
            expected,
            `no ledger 3.4.1 result is recorded for a file it may not read on ${process.platform}`,
          ).toBeDefined();
          expect({ status: ledger.status, stdout: ledger.stdout, stderr: ledger.stderr }).toEqual(
            expected,
          );
          expect(await ledgerlibIn(scratch, argvOf(path))).toEqual({
            status: 1,
            stdout: "",
            stderr: `${unreadableFileMessage(path)}\n`,
          });
        },
      );
    });

    describe("a file that can be read, whose name is no journal name", () => {
      it("balances as ledger does when -j names it", async () => {
        const ledger = spawnSync("ledger", ["-f", "(ok).journal", "bal"], {
          cwd: scratch,
          encoding: "utf8",
        });
        expect(await ledgerlibIn(scratch, ["balance", "-j", "books=(ok).journal"])).toEqual({
          status: ledger.status,
          stdout: ledger.stdout,
          stderr: ledger.stderr,
        });
      });

      // A deliberate difference: the file's name is the journal's, and ledgerlib refuses it once it can read the file.
      it("is refused by its name with status 2 when given on its own, where ledger reads it", async () => {
        expect(ledgerStatusIn(scratch, ["-f", "(ok).journal", "bal"])).toBe(0);
        const ran = await ledgerlibIn(scratch, ["balance", "(ok).journal"]);
        expect(ran.status).toBe(2);
        expect(ran.stderr).toMatch(/^"\(ok\)" cannot be used as a journal name\./);
      });
    });
  },
);

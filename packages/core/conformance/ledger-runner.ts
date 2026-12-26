import { spawnSync } from "node:child_process";
import { ledgerCsvFormat, parseLedgerCsv, parseNameList } from "./ledger-csv.js";
import type { LedgerDecimalMark } from "./ledger-csv.js";
import type { LedgerDeclarations } from "./compare.js";
import type { LedgerPosting } from "./ledger-csv.js";

/** Runs a program and returns its standard output; throws when it cannot run or exits non-zero. */
export type CommandRunner = (command: string, args: readonly string[]) => string;

export type ProcessResult = {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
};

/** Runs a program to completion and reports its exit status and both streams; throws when it cannot run or is killed. */
export type ProcessRunner = (command: string, args: readonly string[]) => ProcessResult;

export function runProcess(command: string, args: readonly string[]): ProcessResult {
  const result = spawnSync(command, [...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status === null) {
    throw new Error(`${command} was terminated by ${String(result.signal)}`);
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function runCommand(command: string, args: readonly string[]): string {
  const { status, stdout, stderr } = runProcess(command, args);
  if (status !== 0) {
    throw new Error(`${command} exited with status ${status}: ${stderr}`);
  }
  return stdout;
}

export type LedgerDetection =
  | { readonly status: "absent" }
  | { readonly status: "present"; readonly version: string };

export type LedgerView = LedgerDeclarations & {
  readonly postings: readonly LedgerPosting[];
};

function isMissingCommand(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Only a missing command means ledger is not installed. Any other failure, or
 * a version line we cannot read, throws so the run fails instead of skipping.
 */
export function detectLedger(run: CommandRunner): LedgerDetection {
  let output: string;
  try {
    output = run("ledger", ["--version"]);
  } catch (error) {
    if (isMissingCommand(error)) {
      return { status: "absent" };
    }
    throw error;
  }
  const version = /^Ledger (\S+?),/.exec(output)?.[1];
  if (version === undefined) {
    throw new Error(
      `could not read a version from the output of ledger --version: ${JSON.stringify(output)}`,
    );
  }
  return { status: "present", version };
}

export function describeVersionMismatch(detected: string, recorded: string): string | undefined {
  if (detected === recorded) {
    return undefined;
  }
  return (
    `ledger ${detected} is on PATH but the fixtures were recorded against ${recorded}. ` +
    "Re-verify the fixtures against the new version, then update packages/core/conformance/ledger-version.json."
  );
}

/**
 * `ledger commodities` prints the null commodity of bare numbers as an empty
 * line, which parseNameList would drop, so keep every line before the final newline.
 */
export function parseCommodityNames(output: string): readonly string[] {
  const lines = output.split("\n");
  lines.pop();
  return lines;
}

export function readLedgerView(
  run: CommandRunner,
  journalPath: string,
  decimalMark: LedgerDecimalMark,
): LedgerView {
  const csv = run("ledger", ["-f", journalPath, "csv", "--csv-format", ledgerCsvFormat]);
  return {
    postings: parseLedgerCsv(csv, decimalMark),
    accounts: parseNameList(run("ledger", ["-f", journalPath, "accounts"])),
    commodities: parseCommodityNames(run("ledger", ["-f", journalPath, "commodities"])),
  };
}

export type LedgerRun =
  | { readonly outcome: "accepted" }
  | { readonly outcome: "rejected"; readonly message: string };

/**
 * `print` shows ledger parsed and balanced the whole file, not that it read
 * every line: some constructs are swallowed silently (an unclosed comment
 * block, for one), and only the output comparisons in ledger.conformance.ts catch
 * those. Ledger reports some failures, such as a failed check, on stderr while
 * still exiting zero, so any stderr output counts as a rejection too.
 */
export function judgeLedgerRun(run: ProcessRunner, journalPath: string): LedgerRun {
  const { status, stderr } = run("ledger", ["-f", journalPath, "print"]);
  if (status !== 0 || stderr !== "") {
    return { outcome: "rejected", message: stderr };
  }
  return { outcome: "accepted" };
}

/** Prints once per suite run, so the skip is visible without repeating in every spec. */
export function warnLedgerAbsent(
  detection: LedgerDetection,
  suite: "journal" | "balance" | "register" | "periods" | "generated journal",
): void {
  if (detection.status === "absent") {
    console.warn(
      `ledger was not found on PATH: the ${suite} conformance tests were skipped. Install ledger to run them.`,
    );
  }
}

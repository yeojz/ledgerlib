import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkCommitMessage, checkText, scannedPaths, type Finding } from "./text-checks.ts";

function trackedTextFiles(): readonly string[] {
  return scannedPaths(execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n"));
}

function report(path: string, findings: readonly Finding[]): number {
  for (const finding of findings) {
    process.stdout.write(`${path}:${finding.line}: ${finding.rule}: ${finding.message}\n`);
  }
  return findings.length;
}

function main(args: readonly string[]): number {
  if (args[0] === "--commit-msg") {
    const path = args[1] ?? ".git/COMMIT_EDITMSG";
    return report(path, checkCommitMessage(readFileSync(path, "utf8")));
  }
  const paths = args.length > 0 ? args : trackedTextFiles();
  let count = 0;
  for (const path of paths) {
    count += report(path, checkText(path, readFileSync(path, "utf8")));
  }
  return count;
}

process.exitCode = main(process.argv.slice(2)) === 0 ? 0 : 1;

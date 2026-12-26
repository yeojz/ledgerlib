import type { LedgerRun } from "./ledger-runner.js";

export function describeAcceptanceIssue(
  fixture: string,
  run: LedgerRun,
  expectedMessage: string | undefined,
): string | undefined {
  if (run.outcome === "rejected" && expectedMessage === undefined) {
    return `ledger rejects ${fixture}, which is not a negative case. Fix the syntax ledgerlib accepts, or list the fixture in negative-cases.ts.\n${run.message}`;
  }
  if (run.outcome === "rejected" && expectedMessage !== undefined) {
    return run.message.includes(expectedMessage)
      ? undefined
      : `ledger rejects ${fixture} for a different reason than listed. Expected a message containing ${JSON.stringify(expectedMessage)}, got:\n${run.message}`;
  }
  if (run.outcome === "accepted" && expectedMessage !== undefined) {
    return `${fixture} is listed as a negative case but ledger accepts it: the entry is stale. Remove it from negative-cases.ts.`;
  }
  return undefined;
}

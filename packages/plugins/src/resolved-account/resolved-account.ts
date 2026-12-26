import type { AccountTree } from "../accounts/accounts.js";
import type { BalancedAmounts } from "../balancing/balancing.js";
import type { JournalReferences } from "../journal-references/journal-references-service.js";

/** What a report reads from the plugins it requires. */
export type ReportServices = {
  readonly tree: AccountTree;
  readonly balanced: BalancedAmounts;
  readonly postings: JournalReferences;
};

/** The account segment ledgerlib reserves; the journal-references plugin warns about accounts that use it. */
export const reservedSegment = "@";

export const remoteSeparator = `:${reservedSegment}:`;

export function displayedAccount(localName: string, remoteAccount: string): string {
  return `${localName}${remoteSeparator}${remoteAccount}`;
}

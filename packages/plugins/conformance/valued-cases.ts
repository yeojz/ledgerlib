import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import { readLedgerValuationCommodities, valuationCases } from "./ledger-valuation.js";
import type { LedgerValuation, ValuationCase } from "./ledger-valuation.js";
import type { ValuedFixture } from "./valued-fixtures.js";

/** A valuation where ledgerlib deliberately differs from ledger, with the reason. */
export type KnownDifference = {
  readonly fixture: string;
  readonly label: string;
  readonly reason: string;
};

/**
 * Ledger leaves a fixated lot in its own commodity when asked for that commodity
 * (`-X ACME` keeps `10 ACME {=USD 22.00}` as 10 ACME). Ledgerlib values a fixated
 * posting at its fixation under every valuation, so ledgerlib shows it in the
 * fixation's commodity, USD 220.00. Each entry must still differ from ledger or it is stale.
 */
export const knownValuedDifferences: readonly KnownDifference[] = [];

export type ValuedCase = {
  readonly title: string;
  readonly knownDifference: string | undefined;
  readonly fixture: ValuedFixture;
  readonly now: string;
  readonly valuation: ValuationCase;
};

/** Every valuation of every fixture at each of its dates: market, then each commodity ledger lists. */
export function valuedCasesOf(
  run: CommandRunner,
  fixtures: readonly ValuedFixture[],
): readonly ValuedCase[] {
  return fixtures.flatMap((fixture) => {
    const commodities = readLedgerValuationCommodities(
      run,
      fixture.journalPath,
      fixture.priceJournalPath,
    );
    return fixture.nows.flatMap((now) =>
      valuationCases(commodities).map((valuation) => ({
        title: `${fixture.name} ${valuation.label} at ${now}`,
        knownDifference: knownValuedDifferences.find(
          (known) => known.fixture === fixture.name && known.label === valuation.label,
        )?.reason,
        fixture,
        now,
        valuation,
      })),
    );
  });
}

export function ledgerValuationOf(valued: ValuedCase): LedgerValuation {
  return {
    journalPath: valued.fixture.journalPath,
    priceJournalPath: valued.fixture.priceJournalPath,
    now: valued.now,
    ledgerFlags: valued.valuation.ledgerFlags,
  };
}

export function ourValuationArgs(valued: ValuedCase): readonly string[] {
  return [...valued.valuation.ourFlags, "--now", valued.now];
}

import { parseCommodityNames } from "../../core/conformance/ledger-runner.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import { rejectQuotedCommodity } from "./ledger-commodity-runs.js";

/** One way of valuing a journal, as our report args and as the flags ledger takes for the same thing. */
export type ValuationCase = {
  readonly label: string;
  readonly ourFlags: readonly string[];
  readonly ledgerFlags: readonly string[];
};

/** What one ledger run needs besides the report: the journal, an optional price journal, and the date to value at. */
export type LedgerValuation = {
  readonly journalPath: string;
  readonly priceJournalPath: string | undefined;
  readonly now: string;
  readonly ledgerFlags: readonly string[];
};

/**
 * At cost, then market valuation, then one exchange valuation per commodity. The null
 * commodity of bare numbers is listed as an empty name and cannot be asked for.
 */
export function valuationCases(commodities: readonly string[]): readonly ValuationCase[] {
  return [
    { label: "-B", ourFlags: ["--basis"], ledgerFlags: ["-B"] },
    { label: "-V", ourFlags: ["--market"], ledgerFlags: ["-V"] },
    ...commodities
      .filter((commodity) => commodity !== "")
      .map((commodity) => ({
        label: `-X ${commodity}`,
        ourFlags: ["--exchange", commodity],
        ledgerFlags: ["-X", commodity],
      })),
  ];
}

function ledgerSources(journalPath: string, priceJournalPath: string | undefined): string[] {
  return [
    "-f",
    journalPath,
    ...(priceJournalPath === undefined ? [] : ["--price-db", priceJournalPath]),
  ];
}

export function readLedgerValuationCommodities(
  run: CommandRunner,
  journalPath: string,
  priceJournalPath: string | undefined,
): readonly string[] {
  return parseCommodityNames(
    run("ledger", [...ledgerSources(journalPath, priceJournalPath), "commodities"]),
  ).map(rejectQuotedCommodity);
}

// `--now` and `--price-db` are global options, so ledger wants them before the command word.
function ledgerArgs(
  valuation: LedgerValuation,
  command: string,
  commandArgs: readonly string[],
): readonly string[] {
  return [
    ...ledgerSources(valuation.journalPath, valuation.priceJournalPath),
    "--now",
    valuation.now,
    command,
    ...valuation.ledgerFlags,
    ...commandArgs,
  ];
}

export function readLedgerValuedBalanceText(
  run: CommandRunner,
  valuation: LedgerValuation,
): string {
  return run("ledger", ledgerArgs(valuation, "bal", []));
}

const revaluedMarker = "<Revalued>";
const adjustmentMarker = "<Adjustment>";
// The account column starts at index 32; a line blank before the amount columns carries only a total.
const totalOnlyIndent = 48;

function isTotalOnlyLine(line: string): boolean {
  return line.trim() !== "" && line.slice(0, totalOnlyIndent).trim() === "";
}

/**
 * Ledger adds a `<Revalued>` row whenever a price changes between postings,
 * together with total-only lines when the total holds several commodities.
 * Our register deliberately prints neither, so they are dropped before the
 * comparison. An `<Adjustment>` row would need its own comparison, so it fails
 * the run instead of passing silently.
 */
export function dropRevaluedRows(text: string): string {
  if (text.includes(adjustmentMarker)) {
    throw new Error(
      `ledger printed an ${adjustmentMarker} row, which the register comparison does not cover; change the fixture's amounts so ledger prints none`,
    );
  }
  const kept: string[] = [];
  let inRevaluedRow = false;
  for (const line of text.split("\n")) {
    if (line.includes(revaluedMarker)) {
      inRevaluedRow = true;
    } else if (inRevaluedRow && isTotalOnlyLine(line)) {
      continue;
    } else {
      inRevaluedRow = false;
      kept.push(line);
    }
  }
  return kept.join("\n");
}

export function readLedgerValuedRegisterText(
  run: CommandRunner,
  valuation: LedgerValuation,
  patterns: readonly string[],
): string {
  return dropRevaluedRows(
    run("ledger", ledgerArgs(valuation, "reg", ["-y", "%Y-%m-%d", ...patterns])),
  );
}

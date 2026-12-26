import type { Decimal } from "../../core/conformance/ledger-csv.js";
import { parseCommodityNames } from "../../core/conformance/ledger-runner.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";

export type LedgerAmount = Decimal & { readonly commodity: string };

export type LedgerCommodityRun = {
  readonly commodity: string;
  readonly output: string;
};

export function rejectQuotedCommodity(listed: string): string {
  if (listed.startsWith('"')) {
    throw new Error(
      `ledger lists the commodity ${listed}: quoted commodities are outside the supported grammar, so remove it from the journal.`,
    );
  }
  return listed;
}

const unquotableInRegex = /[\\^\]/]/;
const asciiPunctuation = /[!-/:-@[-`{-~]/g;

/**
 * Matches a commodity and every annotated form of it. `commodity=="ACME"` leaves out
 * a fixated lot such as `10 ACME {=USD 22.00}`, and with it that lot's share of the
 * totals, so a name is matched as the start of the amount's commodity instead.
 */
export function commodityLimit(commodity: string): string {
  if (commodity === "") {
    return 'commodity==""';
  }
  // Ledger's expression lexer eats a backslash, so a symbol such as "$" is written as a bracket class.
  if (unquotableInRegex.test(commodity)) {
    throw new Error(
      `the commodity ${JSON.stringify(commodity)} cannot be written in a ledger regex`,
    );
  }
  return `commodity=~/^${commodity.replace(asciiPunctuation, "[$&]")}( |$)/`;
}

/**
 * Runs a report once per commodity ledger lists. `commodity()` and
 * `quantity()` need a single commodity, so each run is restricted to one with
 * `--limit`; a total of several commodities cannot be split inside a format
 * string, and a total holding one commodity in several annotated forms is read as text,
 * see sumTotalText. `reportArgs` receives that limit expression and returns the report's
 * own arguments, which must pass it to `--limit`.
 */
export function readCommodityRuns(
  run: CommandRunner,
  journalPath: string,
  reportArgs: (limit: string) => readonly string[],
): readonly LedgerCommodityRun[] {
  return parseCommodityNames(run("ledger", ["-f", journalPath, "commodities"]))
    .map(rejectQuotedCommodity)
    .map((commodity) => ({
      commodity,
      output: run("ledger", ["-f", journalPath, ...reportArgs(commodityLimit(commodity))]),
    }));
}

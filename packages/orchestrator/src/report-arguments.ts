import type { ReadCommand } from "./types.js";

export type ReportCommand = Exclude<ReadCommand, "validate">;

export function isReportCommand(command: ReadCommand): command is ReportCommand {
  return command !== "validate";
}

/** The words each report reads, as the command-line tool writes them: options, then `--` and the patterns. */
export type ReportWords = {
  readonly valuation: readonly string[];
  readonly filters: readonly string[];
  readonly patterns: readonly string[];
};

/** transactions takes no arguments, lots reads patterns only, instruments valuation and patterns, and balance, register, budget and print every word, print refusing those it does not read. */
export function reportArguments(command: ReportCommand, words: ReportWords): readonly string[] {
  switch (command) {
    case "transactions":
      return [];
    case "lots":
      return words.patterns;
    case "instruments":
      return [...words.valuation, "--", ...words.patterns];
    case "balance":
    case "register":
    case "budget":
    case "print":
      return [...words.valuation, ...words.filters, "--", ...words.patterns];
  }
}

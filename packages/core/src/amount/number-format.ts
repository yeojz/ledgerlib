import type { DecimalMark, GroupMark } from "./commodity-style.js";

/**
 * A journal's number format: the mark its amounts' decimals start with and the mark
 * between their groups of three digits, and what set them: ledger's `--decimal-comma` line, the
 * `#ledgerlib config decimal-mark full-stop` line, or the default the caller parsed with.
 */
export type NumberFormat = {
  readonly decimalMark: DecimalMark;
  readonly groupMark: GroupMark;
  readonly declaredBy: "line" | "tag" | "default";
};

/**
 * A message's example number, written with a full stop and no groups, as a journal with the given
 * decimal mark writes it, so the example a diagnostic offers reads in the journal it is about.
 */
export function inDecimalMark(example: string, decimalMark: DecimalMark): string {
  return decimalMark === "." ? example : example.replace(".", ",");
}

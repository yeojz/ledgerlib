/** The mark that starts an amount's decimals. */
export type DecimalMark = "." | ",";

/** The mark between an amount's groups of three digits, the other mark from its decimal mark. */
export type GroupMark = "," | ".";

/**
 * An amount's decimal mark and group mark, null when the number is written without groups. The
 * group mark is always the other mark, so a style cannot name the same mark twice.
 */
export type NumberMarks =
  | { readonly decimalMark: "."; readonly groupMark: "," | null }
  | { readonly decimalMark: ","; readonly groupMark: "." | null };

/** How a commodity is written in one amount; the parser records one per amount it reads. */
export type CommodityStyle = {
  readonly commodity: string;
  readonly placement: "prefix" | "suffix";
  readonly spaced: boolean;
  readonly precision: number;
} & NumberMarks;

/** The marks of a number written with `decimalMark`, with the other mark between its groups when `grouped`. */
export function numberMarksOf(decimalMark: DecimalMark, grouped: boolean): NumberMarks {
  if (decimalMark === ".") {
    return { decimalMark, groupMark: grouped ? "," : null };
  }
  return { decimalMark, groupMark: grouped ? "." : null };
}

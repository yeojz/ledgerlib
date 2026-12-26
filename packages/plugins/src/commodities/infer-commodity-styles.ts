import type { CommodityStyle, NumberMarks } from "@ledgerlib/core";

/** The first observation's decimal mark, with a group mark from either when they share it. */
function mergedMarks(earlier: CommodityStyle, later: CommodityStyle): NumberMarks {
  if (earlier.decimalMark === ".") {
    const groupMark = later.decimalMark === "." ? later.groupMark : null;
    return { decimalMark: ".", groupMark: earlier.groupMark ?? groupMark };
  }
  const groupMark = later.decimalMark === "," ? later.groupMark : null;
  return { decimalMark: ",", groupMark: earlier.groupMark ?? groupMark };
}

// Observed on the ledger 3.4.1 binary: any suffix, any space and any group
// mark wins over the first observation, and precision is the maximum seen.
// A journal writes every number with one decimal mark, so the first one stays.
export function mergeStyles(earlier: CommodityStyle, later: CommodityStyle): CommodityStyle {
  return {
    commodity: earlier.commodity,
    placement: earlier.placement === "suffix" || later.placement === "suffix" ? "suffix" : "prefix",
    spaced: earlier.spaced || later.spaced,
    ...mergedMarks(earlier, later),
    precision: Math.max(earlier.precision, later.precision),
  };
}

/**
 * Whether merging an observation, given field by field as read from an amount's columns, into
 * `merged` would give `merged` back, so a pass over every amount builds a style only when one
 * changes. Its test holds it to `mergeStyles` over every combination, so the two cannot drift.
 */
export function addsNothing(
  merged: CommodityStyle,
  prefix: boolean,
  spaced: boolean,
  grouped: boolean,
  precision: number,
): boolean {
  return (
    (merged.placement === "suffix" || prefix) &&
    (merged.spaced || !spaced) &&
    (merged.groupMark !== null || !grouped) &&
    merged.precision >= precision
  );
}

/** Merges observations in order, one style per commodity in first-seen order, skipping amounts with no commodity. */
export function inferCommodityStyles(
  observed: readonly CommodityStyle[],
): ReadonlyMap<string, CommodityStyle> {
  const styles = new Map<string, CommodityStyle>();
  for (const observation of observed) {
    if (observation.commodity === "") {
      continue;
    }
    const existing = styles.get(observation.commodity);
    styles.set(
      observation.commodity,
      existing === undefined ? observation : mergeStyles(existing, observation),
    );
  }
  return styles;
}

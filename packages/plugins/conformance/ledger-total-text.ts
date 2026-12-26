import { parseDecimal, type LedgerDecimalMark } from "../../core/conformance/ledger-csv.js";
import type { Decimal } from "../../core/conformance/ledger-csv.js";
import { addDecimals } from "../../core/conformance/compare.js";

const annotationStart = / [{[(]/;

function withoutAnnotation(line: string): string {
  const at = line.search(annotationStart);
  return at === -1 ? line : line.slice(0, at);
}

function withoutCommodity(line: string, commodity: string): string {
  const trimmed = line.trim();
  // A total of zero prints no commodity.
  if (commodity === "" || trimmed === "0") {
    return trimmed;
  }
  if (trimmed.startsWith(commodity)) {
    return trimmed.slice(commodity.length).trim();
  }
  if (trimmed.endsWith(commodity)) {
    return trimmed.slice(0, -commodity.length).trim();
  }
  throw new Error(`total line ${JSON.stringify(line)} is not in ${JSON.stringify(commodity)}`);
}

// Ledger prints "1,010.00" where `quantity()` printed "1010", so trailing zeros go to keep one reading.
function withoutTrailingZeros(value: Decimal): Decimal {
  let { quantity, scale } = value;
  while (scale > 0 && quantity % 10n === 0n) {
    quantity /= 10n;
    scale -= 1;
  }
  return { quantity, scale };
}

/**
 * The quantity a total holds in one commodity, read from the text ledger prints. A
 * total that keeps a fixated lot apart from the rest of its commodity prints one line
 * per lot, which `quantity()` refuses, so the lines are summed here.
 */
export function sumTotalText(
  text: string,
  commodity: string,
  decimalMark: LedgerDecimalMark = ".",
): Decimal {
  const groupMark = decimalMark === "." ? "," : ".";
  const sum = text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) =>
      parseDecimal(
        withoutCommodity(withoutAnnotation(line), commodity).replaceAll(groupMark, ""),
        decimalMark,
      ),
    )
    .reduce(addDecimals, { quantity: 0n, scale: 0 });
  return withoutTrailingZeros(sum);
}

import type { Amount } from "@ledgerlib/core";
import { compareAmounts } from "../amount/amount-arithmetic.js";
import { compareCodePoints } from "../collation/collation.js";
import { ReportArgsError } from "../report-args/report-args-error.js";

export type SortKey<Name extends string> = {
  readonly name: Name;
  readonly descending: boolean;
};

function listed(names: readonly string[]): string {
  return names.length === 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1) ?? ""}`;
}

/** Reads ledger's `--sort` text as a comma list of the names `allowed` gives, each with an optional `-` for descending. */
export function parseSortKeys<Name extends string>(
  text: string,
  allowed: readonly Name[],
  report: string,
): readonly SortKey<Name>[] {
  if (text.trim() === "") {
    throw new ReportArgsError(`The sort keys are empty. Give one of ${listed(allowed)}.`);
  }
  const keys: SortKey<Name>[] = [];
  for (const written of text.split(",").map((part) => part.trim())) {
    const descending = written.startsWith("-");
    const bare = descending ? written.slice(1) : written;
    const name = allowed.find((candidate) => candidate === bare);
    if (name === undefined) {
      throw new ReportArgsError(
        `"${written}" is not a sort key of the ${report}. Use ${listed(allowed)}, with - before a key for descending order.`,
      );
    }
    if (keys.some((key) => key.name === name)) {
      throw new ReportArgsError(`"${name}" is given twice in the sort keys. Keep one.`);
    }
    keys.push({ name, descending });
  }
  return keys;
}

/** Orders amounts in several commodities by each commodity in turn, then by its quantity, as ledger orders `--sort amount`. */
export function compareAmountLists(left: readonly Amount[], right: readonly Amount[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined || b === undefined) {
      break;
    }
    const byCommodity = compareCodePoints(a.commodity, b.commodity);
    if (byCommodity !== 0) {
      return byCommodity;
    }
    const byQuantity = compareAmounts(a, b);
    if (byQuantity !== 0) {
      return byQuantity;
    }
  }
  return left.length - right.length;
}

/** Sorts by each key in turn; items that tie on every key keep their order. */
export function sortByKeys<Item, Name extends string>(
  items: readonly Item[],
  keys: readonly SortKey<Name>[],
  compareBy: (name: Name, left: Item, right: Item) => number,
): readonly Item[] {
  if (keys.length === 0) {
    return items;
  }
  return items.toSorted((left, right) => {
    for (const { name, descending } of keys) {
      const order = compareBy(name, left, right);
      if (order !== 0) {
        return descending ? -order : order;
      }
    }
    return 0;
  });
}

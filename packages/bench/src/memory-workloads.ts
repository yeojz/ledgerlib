import { generateJournals } from "./generate-journals.js";

export type MemoryWorkloadName = "mixed" | "simple" | "commodities";

const seed = 20240601;
const firstDay = Date.UTC(2020, 0, 1);
const millisecondsPerDay = 86_400_000;
const transactionsPerDay = 10;
const defaultCommodityCount = 10;

type MemoryWorkload = { readonly main: string; readonly prices: string };

function requirePositiveInteger(value: number, label: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite integer.`);
  }
}

function dateFor(index: number): string {
  return new Date(firstDay + Math.floor(index / transactionsPerDay) * millisecondsPerDay)
    .toISOString()
    .slice(0, 10);
}

function simpleWorkload(transactions: number): MemoryWorkload {
  const header = ["commodity USD", "account Assets:Bank:Checking", "account Equity:Opening"];
  const entries = Array.from({ length: transactions }, (_, index) =>
    [
      `${dateFor(index)} Example deposit ${String(index + 1)}`,
      "    Assets:Bank:Checking  USD 1.00",
      "    Equity:Opening  USD -1.00",
    ].join("\n"),
  );
  return { main: `${header.join("\n")}\n\n${entries.join("\n\n")}\n`, prices: "" };
}

function commodityName(index: number): string {
  let suffix = "";
  let remaining = index;
  do {
    suffix = String.fromCharCode(65 + (remaining % 26)) + suffix;
    remaining = Math.floor(remaining / 26) - 1;
  } while (remaining >= 0);
  return `COMMODITY${suffix}`;
}

function commoditiesWorkload(transactions: number, count: number): MemoryWorkload {
  if (count > transactions) {
    throw new RangeError("The commodity count cannot exceed the transaction count.");
  }
  const commodities = Array.from({ length: count }, (_, index) => commodityName(index));
  const header = [
    ...commodities.map((commodity) => `commodity ${commodity}`),
    "account Assets:Commodity",
    "account Equity:Opening",
  ];
  const entries = Array.from({ length: transactions }, (_, index) => {
    const commodity = commodities[index % count];
    if (commodity === undefined) {
      throw new RangeError("The commodity count must be positive.");
    }
    return [
      `${dateFor(index)} Example commodity holding ${String(index + 1)}`,
      `    Assets:Commodity  1 ${commodity}`,
      `    Equity:Opening  -1 ${commodity}`,
    ].join("\n");
  });
  return { main: `${header.join("\n")}\n\n${entries.join("\n\n")}\n`, prices: "" };
}

export function createMemoryWorkload(
  name: MemoryWorkloadName,
  transactions: number,
  commodities = defaultCommodityCount,
): MemoryWorkload {
  requirePositiveInteger(transactions, "The transaction count");
  if (name === "mixed") {
    return generateJournals(transactions, seed);
  }
  if (name === "simple") {
    return simpleWorkload(transactions);
  }
  requirePositiveInteger(commodities, "The commodity count");
  return commoditiesWorkload(transactions, commodities);
}

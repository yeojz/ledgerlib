import { createSeededRandom, type SeededRandom } from "./seeded-random.js";

/*
 * A journal of the shape hledger's published performance page describes for its benchmark journals,
 * written from that description alone: two postings a transaction, 1,000 accounts with short names
 * three levels deep, 26 commodities, an @ cost on about two thirds of the transactions, one P
 * directive per transaction, and no lot annotations, balance assertions or comments. Every name is invented.
 * The accounts and commodities are declared, so ledger reads the journal with --pedantic.
 */

const levelSize = 10;
const transactionsPerDay = 100;
const firstDay = Date.UTC(2000, 0, 1);
const millisecondsPerDay = 86_400_000;
const costShare = 2 / 3;

const commodities: readonly string[] = Array.from({ length: 26 }, (_, index) =>
  String.fromCharCode(65 + index).repeat(3),
);

const accounts: readonly string[] = Array.from({ length: levelSize ** 3 }, (_, index) => {
  const top = Math.floor(index / levelSize ** 2);
  const middle = Math.floor(index / levelSize) % levelSize;
  const leaf = index % levelSize;
  return `A${String(top)}:B${String(middle)}:C${String(leaf)}`;
});

function dateOf(index: number): string {
  const day = Math.floor(index / transactionsPerDay);
  return new Date(firstDay + day * millisecondsPerDay).toISOString().slice(0, 10);
}

function twoDistinct<Item>(random: SeededRandom, items: readonly Item[]): readonly [Item, Item] {
  const first = random.integerBelow(items.length);
  const second = (first + 1 + random.integerBelow(items.length - 1)) % items.length;
  return [items[first] as Item, items[second] as Item];
}

function cents(value: number): string {
  return (value / 100).toFixed(2);
}

/**
 * How many distinct lots ledger makes of the @ costs, since it turns each cost into a lot of its
 * commodity, price and date. With many, every costed transaction draws a fresh price on a day of
 * its own, so nearly every cost is a lot of its own. With few, every transaction is on one date and
 * each commodity's price is one of 10, so the journal holds at most 260 lots.
 */
export type LotDensity = "many" | "few";

type Price = { readonly quote: string; readonly cents: number };

const fewPricesPerCommodity = 10;

// Each commodity's 10 prices for the few-lots journal, drawn once from the seed.
function fewPrices(random: SeededRandom): ReadonlyMap<string, readonly Price[]> {
  return new Map(
    commodities.map((commodity) => [
      commodity,
      Array.from({ length: fewPricesPerCommodity }, () => ({
        quote: random.pick(commodities.filter((other) => other !== commodity)),
        cents: random.integerBetween(100, 9999),
      })),
    ]),
  );
}

function priceOf(
  random: SeededRandom,
  commodity: string,
  quote: string,
  prices: ReadonlyMap<string, readonly Price[]> | null,
): Price {
  if (prices === null) {
    return { quote, cents: random.integerBetween(100, 9999) };
  }
  return random.pick(prices.get(commodity) ?? []);
}

function transactionLines(
  random: SeededRandom,
  index: number,
  prices: ReadonlyMap<string, readonly Price[]> | null,
): readonly string[] {
  const date = prices === null ? dateOf(index) : dateOf(0);
  const [from, to] = twoDistinct(random, accounts);
  const [commodity, drawnQuote] = twoDistinct(random, commodities);
  const quantity = random.integerBetween(1, 100);
  const { quote, cents: priceCents } = priceOf(random, commodity, drawnQuote, prices);
  const head = `${date} Example ${String(index + 1)}`;
  const price = `P ${date} ${commodity} ${cents(priceCents)} ${quote}`;
  if (random.chance(costShare)) {
    return [
      price,
      head,
      `    ${from}  ${String(quantity)} ${commodity} @ ${cents(priceCents)} ${quote}`,
      `    ${to}  -${cents(quantity * priceCents)} ${quote}`,
    ];
  }
  return [
    price,
    head,
    `    ${from}  ${String(quantity)} ${commodity}`,
    `    ${to}  -${String(quantity)} ${commodity}`,
  ];
}

export function generateHledgerShapeJournal(
  transactions: number,
  seed: number,
  density: LotDensity,
): string {
  const random = createSeededRandom(seed);
  const prices = density === "few" ? fewPrices(random) : null;
  const parts: string[] = [
    ...commodities.map((commodity) => `commodity ${commodity}`),
    ...accounts.map((account) => `account ${account}`),
    "",
  ];
  for (let index = 0; index < transactions; index += 1) {
    parts.push(...transactionLines(random, index, prices), "");
  }
  return parts.join("\n");
}

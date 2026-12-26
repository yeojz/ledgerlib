import { createSeededRandom, type SeededRandom } from "./seeded-random.js";

export type GeneratedJournals = { readonly main: string; readonly prices: string };

type Currency = "USD" | "EUR" | "SGD" | "GBP";
type ForeignCurrency = Exclude<Currency, "USD">;
type Ticker = "ACME" | "BETA" | "GAMMA" | "DELTA";
type PricedCommodity = ForeignCurrency | Ticker;

type MarketSpec = {
  readonly commodity: PricedCommodity;
  readonly quote: Currency;
  // Prices are whole numbers of ten-thousandths so no float ever reaches the text.
  readonly start: number;
  readonly volatility: number;
};

type OpenLot = {
  quantity: number;
  readonly priceCents: number;
  readonly date: string;
  readonly dated: boolean;
};

type Brokerage = {
  readonly account: string;
  readonly sellable: Record<Ticker, OpenLot[]>;
  readonly usedPrices: Record<Ticker, Set<number>>;
};

type PriceSeries = ReadonlyMap<PricedCommodity, readonly number[]>;

type DayContext = {
  readonly random: SeededRandom;
  readonly date: string;
  readonly day: number;
  readonly prices: PriceSeries;
  readonly brokerages: readonly Brokerage[];
};

type SpendingCategory = { readonly account: string; readonly payees: readonly string[] };

const transactionsPerDay = 10;
const minimumTransactions = 100;
const maxOpenLots = 60;
const firstDayMilliseconds = Date.UTC(2010, 0, 1);
const millisecondsPerDay = 86_400_000;

const foreignCurrencies: readonly ForeignCurrency[] = ["EUR", "SGD", "GBP"];
const tickers: readonly Ticker[] = ["ACME", "BETA", "GAMMA", "DELTA"];
const tickerCurrency: Readonly<Record<Ticker, Currency>> = {
  ACME: "USD",
  BETA: "EUR",
  GAMMA: "SGD",
  DELTA: "GBP",
};

const marketSpecs: readonly MarketSpec[] = [
  { commodity: "EUR", quote: "USD", start: 11_000, volatility: 30 },
  { commodity: "SGD", quote: "USD", start: 7_400, volatility: 25 },
  { commodity: "GBP", quote: "USD", start: 12_700, volatility: 35 },
  { commodity: "ACME", quote: "USD", start: 200_000, volatility: 150 },
  { commodity: "BETA", quote: "EUR", start: 80_000, volatility: 120 },
  { commodity: "GAMMA", quote: "SGD", start: 150_000, volatility: 140 },
  { commodity: "DELTA", quote: "GBP", start: 400_000, volatility: 160 },
];

const usdPayers = ["Assets:Bank:Checking", "Assets:Cash:USD", "Liabilities:CreditCard"] as const;

const spendingCategories: readonly SpendingCategory[] = [
  { account: "Expenses:Food:Groceries", payees: ["Grocer", "Example Market"] },
  { account: "Expenses:Food:Dining", payees: ["Example Cafe", "Corner Kitchen"] },
  { account: "Expenses:Transport:Fuel", payees: ["Example Fuel"] },
  { account: "Expenses:Transport:Fares", payees: ["Example Transit"] },
  { account: "Expenses:Housing:Rent", payees: ["Example Landlord"] },
  { account: "Expenses:Housing:Utilities", payees: ["Example Power", "Example Water"] },
  { account: "Expenses:Health:Pharmacy", payees: ["Example Pharmacy"] },
  { account: "Expenses:Health:Insurance", payees: ["Example Cover"] },
  { account: "Expenses:Leisure:Books", payees: ["Example Books"] },
  { account: "Expenses:Leisure:Travel", payees: ["Example Travel"] },
  { account: "Expenses:Household:Supplies", payees: ["Example Hardware"] },
  { account: "Expenses:Clothing", payees: ["Example Outfitters"] },
  { account: "Expenses:Education", payees: ["Example Academy"] },
  { account: "Expenses:Gifts", payees: ["Example Gifts"] },
  { account: "Expenses:Fees:Bank", payees: ["Example Bank"] },
];

const otherIncome = [
  { account: "Income:Bonus", payee: "Example Employer" },
  { account: "Income:Dividends", payee: "Example Broker" },
  { account: "Income:Interest", payee: "Example Bank" },
] as const;

function accountLines(
  name: string,
  tags: readonly (readonly [key: string, value: string])[],
): string {
  return [`account ${name}`, ...tags.map(([key, value]) => `    ; ${key}: ${value}`)].join("\n");
}

function isoDate(day: number): string {
  return new Date(firstDayMilliseconds + day * millisecondsPerDay).toISOString().slice(0, 10);
}

function formatDecimal(scaled: number, scale: number): string {
  const unit = 10 ** scale;
  const magnitude = Math.abs(scaled);
  const whole = String(Math.floor(magnitude / unit)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = String(magnitude % unit).padStart(scale, "0");
  return `${scaled < 0 ? "-" : ""}${whole}.${fraction}`;
}

function formatAmount(currency: Currency, cents: number): string {
  return `${currency} ${formatDecimal(cents, 2)}`;
}

function posting(account: string, amount: string): string {
  return `    ${account.padEnd(36)}  ${amount}`;
}

function elidedPosting(account: string): string {
  return `    ${account}`;
}

function transaction(
  random: SeededRandom,
  date: string,
  payee: string,
  postings: readonly string[],
): string {
  const status = random.chance(0.5) ? "* " : "";
  return [`${date} ${status}${payee}`, ...postings].join("\n");
}

function roundishCents(random: SeededRandom, lowWhole: number, highWhole: number): number {
  return random.integerBetween(lowWhole, highWhole) * 100 + random.pick([0, 0, 25, 50, 75, 99]);
}

function walk(random: SeededRandom, days: number, spec: MarketSpec): readonly number[] {
  const floor = Math.round(spec.start / 4);
  const series: number[] = [spec.start];
  let current = spec.start;
  for (let day = 1; day < days; day += 1) {
    const shock = (random.next() * 2 - 1) * spec.volatility;
    const pull = (spec.start - current) * 0.005;
    current = Math.max(floor, Math.round(current + (current * shock) / 10_000 + pull));
    series.push(current);
  }
  return series;
}

function buildPriceSeries(random: SeededRandom, days: number): PriceSeries {
  return new Map(marketSpecs.map((spec) => [spec.commodity, walk(random, days, spec)]));
}

function priceAt(prices: PriceSeries, commodity: PricedCommodity, day: number): number {
  const price = prices.get(commodity)?.[day];
  if (price === undefined) {
    throw new RangeError(`No price for ${commodity} on day ${day}.`);
  }
  return price;
}

function priceCentsAt(prices: PriceSeries, commodity: PricedCommodity, day: number): number {
  return Math.max(1, Math.round(priceAt(prices, commodity, day) / 100));
}

function buildPricesJournal(prices: PriceSeries, days: number): string {
  const lines: string[] = [];
  for (let day = 0; day < days; day += 1) {
    const date = isoDate(day);
    for (const spec of marketSpecs) {
      const price = formatDecimal(priceAt(prices, spec.commodity, day), 4);
      lines.push(`P ${date} ${spec.commodity} ${spec.quote} ${price}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function createBrokerage(account: string): Brokerage {
  return {
    account,
    sellable: { ACME: [], BETA: [], GAMMA: [], DELTA: [] },
    usedPrices: { ACME: new Set(), BETA: new Set(), GAMMA: new Set(), DELTA: new Set() },
  };
}

function spendingTransaction(context: DayContext): string {
  const { random, date } = context;
  const currency: Currency = random.chance(0.8) ? "USD" : random.pick(foreignCurrencies);
  const payer = currency === "USD" ? random.pick(usdPayers) : `Assets:Cash:${currency}`;
  const category = random.pick(spendingCategories);
  const payee = random.pick(category.payees);
  const total = roundishCents(random, 3, 250);
  if (random.chance(0.25)) {
    const household = Math.round(total / 4);
    return transaction(random, date, payee, [
      posting(category.account, formatAmount(currency, total - household)),
      posting("Expenses:Household:Supplies", formatAmount(currency, household)),
      elidedPosting(payer),
    ]);
  }
  const expenseLine = posting(category.account, formatAmount(currency, total));
  const payerLine = random.chance(0.5)
    ? posting(payer, formatAmount(currency, -total))
    : elidedPosting(payer);
  return transaction(random, date, payee, [expenseLine, payerLine]);
}

function incomeTransaction(context: DayContext): string {
  const { random, date } = context;
  if (random.chance(0.5)) {
    const gross = random.integerBetween(30, 60) * 10_000;
    return transaction(random, date, "Example Employer", [
      posting("Assets:Bank:Checking", formatAmount("USD", gross - gross / 5)),
      posting("Expenses:Tax:Withheld", formatAmount("USD", gross / 5)),
      elidedPosting("Income:Salary"),
    ]);
  }
  const source = random.pick(otherIncome);
  return transaction(random, date, source.payee, [
    posting("Assets:Bank:Savings", formatAmount("USD", roundishCents(random, 5, 400))),
    elidedPosting(source.account),
  ]);
}

function transferTransaction(context: DayContext): string {
  const { random, date } = context;
  const cents = roundishCents(random, 50, 900);
  const [from, to] = random.chance(0.6)
    ? (["Assets:Bank:Checking", "Assets:Bank:Savings"] as const)
    : (["Assets:Bank:Savings", "Assets:Bank:Checking"] as const);
  return transaction(random, date, "Example Bank Transfer", [
    posting(to, formatAmount("USD", cents)),
    elidedPosting(from),
  ]);
}

function exchangeTransaction(context: DayContext): string {
  const { random, date, day, prices } = context;
  const currency = random.pick(foreignCurrencies);
  const rateCents = priceCentsAt(prices, currency, day);
  const target = `Assets:Cash:${currency}`;
  if (random.chance(0.5)) {
    const whole = random.integerBetween(1, 15) * 100;
    return transaction(random, date, "Example Exchange", [
      posting(
        target,
        `${currency} ${formatDecimal(whole * 100, 2)} @ ${formatAmount("USD", rateCents)}`,
      ),
      elidedPosting("Assets:Bank:Checking"),
    ]);
  }
  const cents = random.integerBetween(100, 1500) * 100 + random.pick([0, 50]);
  const totalCents = Math.round((cents * rateCents) / 100);
  return transaction(random, date, "Example Exchange", [
    posting(target, `${formatAmount(currency, cents)} @@ ${formatAmount("USD", totalCents)}`),
    elidedPosting("Assets:Bank:Checking"),
  ]);
}

function lotPrice(fixated: boolean, currency: Currency, priceCents: number): string {
  return `{${fixated ? "=" : ""}${formatAmount(currency, priceCents)}}`;
}

function buyTransaction(context: DayContext): string {
  const { random, date, day, prices } = context;
  const brokerage = random.pick(context.brokerages);
  const ticker = random.pick(tickers);
  const currency = tickerCurrency[ticker];
  const used = brokerage.usedPrices[ticker];
  // A lot price names one lot, so a sale never matches two of them.
  // Whole-unit lot prices keep the number of distinct annotations small, which a reader's cost depends on.
  let priceCents = Math.max(1, Math.round(priceCentsAt(prices, ticker, day) / 100)) * 100;
  while (used.has(priceCents)) {
    priceCents += 100;
  }
  used.add(priceCents);
  const quantity = random.integerBetween(1, 20);
  const fixated = random.chance(0.04);
  const dated = random.chance(0.2);
  // Month starts keep the number of distinct date annotations small, as whole-unit prices do for lot prices.
  const lotDate = `${date.slice(0, 8)}01`;
  if (!fixated) {
    brokerage.sellable[ticker].push({ quantity, priceCents, date: lotDate, dated });
  }
  const dateAnnotation = dated ? ` [${lotDate}]` : "";
  const cash = `Assets:Cash:${currency}`;
  const cost = quantity * priceCents;
  const brokerageLine = posting(
    brokerage.account,
    `${quantity} ${ticker} ${lotPrice(fixated, currency, priceCents)}${dateAnnotation}`,
  );
  if (random.chance(0.2)) {
    const fee = random.pick([5, 10, 15]) * 100;
    return transaction(random, date, "Example Brokerage Purchase", [
      brokerageLine,
      posting("Expenses:Fees:Brokerage", formatAmount(currency, fee)),
      posting(cash, formatAmount(currency, -(cost + fee))),
    ]);
  }
  const cashLine = posting(cash, formatAmount(currency, -cost));
  return transaction(random, date, "Example Brokerage Purchase", [brokerageLine, cashLine]);
}

type SaleChoice = { readonly brokerage: Brokerage; readonly ticker: Ticker };

function chooseSale(context: DayContext): SaleChoice | undefined {
  const choices = context.brokerages.flatMap((brokerage) =>
    tickers
      .filter((ticker) => brokerage.sellable[ticker].length > 0)
      .map((ticker) => ({ brokerage, ticker })),
  );
  return choices.length === 0 ? undefined : context.random.pick(choices);
}

function closeUnits(choice: SaleChoice, index: number, quantity: number): void {
  const lots = choice.brokerage.sellable[choice.ticker];
  const lot = lots[index];
  if (lot === undefined) {
    throw new RangeError("No open lot at that index.");
  }
  if (quantity < lot.quantity) {
    lot.quantity -= quantity;
    return;
  }
  const last = lots.pop();
  if (last !== undefined && last !== lot) {
    lots[index] = last;
  }
  choice.brokerage.usedPrices[choice.ticker].delete(lot.priceCents);
}

function saleTransaction(context: DayContext, choice: SaleChoice): string {
  const { random, date, day, prices } = context;
  const { brokerage, ticker } = choice;
  const currency = tickerCurrency[ticker];
  const index = random.integerBelow(brokerage.sellable[ticker].length);
  const lot = brokerage.sellable[ticker][index];
  if (lot === undefined) {
    throw new RangeError("No open lot at that index.");
  }
  const quantity = random.chance(0.8) ? lot.quantity : random.integerBetween(1, lot.quantity);
  const sellCents = priceCentsAt(prices, ticker, day);
  // Ledger sums amounts that carry identical annotations, so a sale repeats its lot's annotation exactly.
  const dateAnnotation = lot.dated ? ` [${lot.date}]` : "";
  const brokerageLine = posting(
    brokerage.account,
    `-${quantity} ${ticker} ${lotPrice(false, currency, lot.priceCents)}${dateAnnotation} @ ${formatAmount(currency, sellCents)}`,
  );
  const cashLine = posting(`Assets:Cash:${currency}`, formatAmount(currency, quantity * sellCents));
  const gainsLine = random.chance(0.5)
    ? posting("Income:Gains", formatAmount(currency, quantity * (lot.priceCents - sellCents)))
    : elidedPosting("Income:Gains");
  closeUnits(choice, index, quantity);
  return transaction(random, date, "Example Brokerage Sale", [cashLine, brokerageLine, gainsLine]);
}

function openLotCount(brokerages: readonly Brokerage[]): number {
  return brokerages.reduce(
    (total, { sellable }) =>
      total + tickers.reduce((sum, ticker) => sum + sellable[ticker].length, 0),
    0,
  );
}

// Open lots stay bounded so that a reader's cost per posting does not grow with the journal.
function buyUnlessFullTransaction(context: DayContext): string {
  const choice = openLotCount(context.brokerages) >= maxOpenLots ? chooseSale(context) : undefined;
  return choice === undefined ? buyTransaction(context) : saleTransaction(context, choice);
}

function sellOrBuyTransaction(context: DayContext): string {
  const choice = chooseSale(context);
  return choice === undefined ? buyTransaction(context) : saleTransaction(context, choice);
}

function randomTransaction(context: DayContext): string {
  const roll = context.random.next();
  if (roll < 0.55) {
    return spendingTransaction(context);
  }
  if (roll < 0.67) {
    return incomeTransaction(context);
  }
  if (roll < 0.78) {
    return transferTransaction(context);
  }
  if (roll < 0.9) {
    return exchangeTransaction(context);
  }
  if (roll < 0.95) {
    return buyUnlessFullTransaction(context);
  }
  return sellOrBuyTransaction(context);
}

function openingTransaction(date: string): string {
  return [
    `${date} * Opening balances`,
    posting("Assets:Bank:Checking", formatAmount("USD", 2_000_000)),
    posting("Assets:Bank:Savings", formatAmount("USD", 5_000_000)),
    posting("Assets:Cash:USD", formatAmount("USD", 3_000_000)),
    posting("Assets:Cash:EUR", formatAmount("EUR", 2_000_000)),
    posting("Assets:Cash:SGD", formatAmount("SGD", 4_000_000)),
    posting("Assets:Cash:GBP", formatAmount("GBP", 1_500_000)),
    elidedPosting("Equity:Opening"),
  ].join("\n");
}

type InstrumentDays = {
  readonly depositPlaced: number;
  readonly depositToppedUp: number;
  readonly depositMatures: number;
  readonly billBought: number;
  readonly billMatures: number;
  readonly bondBought: number;
  readonly bondRateStep: number;
  readonly bondMatures: number;
};

function planInstrumentDays(days: number): InstrumentDays {
  const at = (fraction: number): number => Math.floor(days * fraction);
  return {
    depositPlaced: at(0.1),
    depositToppedUp: at(0.3),
    depositMatures: at(0.6),
    billBought: at(0.2),
    billMatures: at(0.7),
    bondBought: at(0.15),
    bondRateStep: at(0.5),
    bondMatures: at(0.9),
  };
}

function simpleInterestCents(principalCents: number, fromDay: number, toDay: number): number {
  return Math.round((principalCents * 0.035 * (toDay - fromDay)) / 365);
}

function instrumentEvents(
  random: SeededRandom,
  plan: InstrumentDays,
): ReadonlyMap<number, string[]> {
  const events = new Map<number, string[]>();
  const schedule = (day: number, text: string): void => {
    events.set(day, [...(events.get(day) ?? []), text]);
  };
  const first = 1_000_000;
  const second = 500_000;
  const interest =
    simpleInterestCents(first, plan.depositPlaced, plan.depositMatures) +
    simpleInterestCents(second, plan.depositToppedUp, plan.depositMatures);
  schedule(
    plan.depositPlaced,
    transaction(random, isoDate(plan.depositPlaced), "Place term deposit", [
      posting("Assets:Deposits:Term", formatAmount("SGD", first)),
      elidedPosting("Assets:Cash:SGD"),
    ]),
  );
  schedule(
    plan.depositToppedUp,
    transaction(random, isoDate(plan.depositToppedUp), "Top up term deposit", [
      posting("Assets:Deposits:Term", formatAmount("SGD", second)),
      elidedPosting("Assets:Cash:SGD"),
    ]),
  );
  schedule(
    plan.depositMatures,
    transaction(random, isoDate(plan.depositMatures), "Term deposit matures", [
      posting("Assets:Cash:SGD", formatAmount("SGD", first + second + interest)),
      posting("Assets:Deposits:Term", formatAmount("SGD", -(first + second))),
      elidedPosting("Income:Interest"),
    ]),
  );
  schedule(
    plan.billBought,
    transaction(random, isoDate(plan.billBought), "Buy treasury bill", [
      posting("Assets:Bills:Six", "10 TBILLA @ SGD 980.00"),
      elidedPosting("Assets:Cash:SGD"),
    ]),
  );
  schedule(
    plan.billMatures,
    transaction(random, isoDate(plan.billMatures), "Treasury bill matures", [
      posting("Assets:Bills:Six", "-10 TBILLA {SGD 980.00} @ SGD 1,000.00"),
      posting("Assets:Cash:SGD", formatAmount("SGD", 1_000_000)),
      elidedPosting("Income:Interest"),
    ]),
  );
  schedule(
    plan.bondBought,
    transaction(random, isoDate(plan.bondBought), "Buy savings bond", [
      posting("Assets:Bonds:Savings", formatAmount("SGD", 500_000)),
      elidedPosting("Assets:Cash:SGD"),
    ]),
  );
  schedule(
    plan.bondMatures,
    transaction(random, isoDate(plan.bondMatures), "Savings bond matures", [
      posting("Assets:Cash:SGD", formatAmount("SGD", 500_000)),
      elidedPosting("Assets:Bonds:Savings"),
    ]),
  );
  return events;
}

function buildHeader(plan: InstrumentDays): string {
  const frontmatter = '#ledgerlib option prices from ["market"]';
  const accounts = [
    accountLines("Assets:Bank:Checking", []),
    accountLines("Assets:Bank:Savings", []),
    accountLines("Assets:Bills:Six", [
      ["instrument", "bill"],
      ["maturity", isoDate(plan.billMatures)],
      ["day-count", "act/365"],
      ["face", "SGD 1,000.00"],
    ]),
    accountLines("Assets:Bonds:Savings", [
      ["instrument", "bond"],
      ["maturity", isoDate(plan.bondMatures)],
      ["rate", `${isoDate(0)} 2.50%`],
      ["rate", `${isoDate(plan.bondRateStep)} 2.75%`],
      ["day-count", "30/360"],
      ["compounding", "simple"],
      ["payout", "maturity"],
    ]),
    accountLines("Assets:Brokerage:Fifo", [["booking", "fifo"]]),
    accountLines("Assets:Brokerage:Lifo", [["booking", "lifo"]]),
    accountLines("Assets:Cash:EUR", []),
    accountLines("Assets:Cash:GBP", []),
    accountLines("Assets:Cash:SGD", []),
    accountLines("Assets:Cash:USD", []),
    accountLines("Assets:Deposits:Term", [
      ["instrument", "deposit"],
      ["maturity", isoDate(plan.depositMatures)],
      ["rate", "3.50%"],
      ["day-count", "act/365"],
      ["compounding", "simple"],
      ["payout", "maturity"],
    ]),
    ...spendingCategories.map(({ account }) => accountLines(account, [])),
    accountLines("Expenses:Fees:Brokerage", []),
    accountLines("Expenses:Tax:Withheld", []),
    accountLines("Equity:Opening", []),
    accountLines("Income:Bonus", []),
    accountLines("Income:Dividends", []),
    accountLines("Income:Gains", []),
    accountLines("Income:Interest", []),
    accountLines("Income:Salary", []),
    accountLines("Liabilities:CreditCard", []),
  ];
  const commodities = ["USD", "EUR", "SGD", "GBP", ...tickers, "TBILLA"].map(
    (commodity) => `commodity ${commodity}`,
  );
  return [frontmatter, accounts.join("\n\n"), commodities.join("\n")].join("\n\n");
}

function buildTransactions(
  random: SeededRandom,
  transactions: number,
  days: number,
  prices: PriceSeries,
  plan: InstrumentDays,
): readonly string[] {
  const events = instrumentEvents(random, plan);
  const brokerages = [
    createBrokerage("Assets:Brokerage:Fifo"),
    createBrokerage("Assets:Brokerage:Lifo"),
  ];
  const entries: string[] = [openingTransaction(isoDate(0))];
  for (let day = 0; day < days; day += 1) {
    const context: DayContext = { random, date: isoDate(day), day, prices, brokerages };
    const dayStart = entries.length;
    entries.push(...(events.get(day) ?? []));
    while (entries.length - dayStart < transactionsPerDay && entries.length < transactions) {
      entries.push(randomTransaction(context));
    }
  }
  return entries.slice(0, transactions);
}

export function generateJournals(transactions: number, seed: number): GeneratedJournals {
  if (!Number.isInteger(transactions) || transactions < minimumTransactions) {
    throw new RangeError(`Generating needs at least ${minimumTransactions} transactions.`);
  }
  const days = Math.ceil(transactions / transactionsPerDay);
  const prices = buildPriceSeries(createSeededRandom(seed), days);
  const plan = planInstrumentDays(days);
  const entries = buildTransactions(
    createSeededRandom(seed ^ 0x5bd1e995),
    transactions,
    days,
    prices,
    plan,
  );
  return {
    main: `${buildHeader(plan)}\n\n${entries.join("\n\n")}\n`,
    prices: buildPricesJournal(prices, days),
  };
}

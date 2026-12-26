import { createHost, HostConfigError, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { priceOptionsKey } from "./price-options.js";
import { priceTableKey } from "./price-table.js";
import type { PriceMoment } from "./price-table.js";
import { pricesPlugin } from "./prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { optionLines } from "../../../core/test-support/ledgerlib-lines.js";

const frontmatter = (options: string) => optionLines("prices", options);

async function run(sources: Readonly<Record<string, string>>) {
  const names = Object.keys(sources);
  const set = journalSetOf(
    new Map(names.map((name) => [name, parse(sources[name] ?? "")])),
    names[0] ?? "",
  );
  return createHost({ plugins: [pricesPlugin, tagsPlugin] }).run(set);
}

const moment = (day: number, hour = 0): PriceMoment => ({
  date: { year: 2024, month: 1, day },
  time: { hour, minute: 0, second: 0 },
});

const describeDiagnostics = (result: Awaited<ReturnType<typeof run>>) =>
  result.diagnostics.map(({ journal, code, severity }) => `${journal}:${code}:${severity}`);

describe("pricesPlugin requirements", () => {
  it("requires the tags plugin", () => {
    expect(pricesPlugin.requires).toEqual(["tags"]);
  });

  it("is refused by a host built without tags", () => {
    expect(() => createHost({ plugins: [pricesPlugin] })).toThrow(HostConfigError);
    expect(() => createHost({ plugins: [pricesPlugin] })).toThrow(
      'plugin "prices" requires "tags", which is not loaded',
    );
  });
});

describe("pricesPlugin prices", () => {
  it("builds the table from the journal's own P directives", async () => {
    const result = await run({
      main: "P 2024-01-15 ACME $20.00\nP 2024-01-15 12:00:00 ACME EUR 18\n",
    });
    const table = result.use(priceTableKey);
    expect(result.diagnostics).toEqual([]);
    expect(table.latest("ACME", moment(15))?.price.commodity).toBe("$");
    expect(table.latest("ACME", moment(15, 12))?.price.commodity).toBe("EUR");
    expect([...table.commodities].toSorted()).toEqual(["$", "ACME", "EUR"]);
  });

  it("reads a P line without a time as midnight", async () => {
    const table = (await run({ main: "P 2024-01-15 ACME $20.00\n" })).use(priceTableKey);
    expect(table.latest("ACME", moment(15))?.moment).toEqual(moment(15));
    expect(table.latest("ACME", moment(14, 23))).toBeUndefined();
  });

  it("reports a price in the priced commodity and keeps it out of the table", async () => {
    const result = await run({ main: "P 2024-01-15 ACME 2 ACME\n" });
    expect(describeDiagnostics(result)).toEqual(["main:prices/self-price:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'A price must be in a different commodity than the one it prices, but "ACME" is priced in itself. Write the price in another commodity, or remove the line.',
    );
    const table = result.use(priceTableKey);
    expect(table.latest("ACME", moment(31))).toBeUndefined();
    expect(table.commodities.size).toBe(0);
  });

  it("gives a journal without prices an empty table", async () => {
    const table = (await run({ main: "" })).use(priceTableKey);
    expect(table.commodities.size).toBe(0);
  });

  it("does not read the P lines of a journal the frontmatter does not name", async () => {
    const result = await run({ main: "", market: "P 2024-01-15 ACME $20.00\n" });
    expect(result.use(priceTableKey).latest("ACME", moment(31))).toBeUndefined();
  });
});

describe("pricesPlugin from", () => {
  const market = "P 2024-01-15 ACME $20.00\n";

  it("adds the prices of each journal named under from", async () => {
    const result = await run({
      main: `${frontmatter('{ "from": ["market"] }')}P 2024-01-10 EUR $1.10\n`,
      market,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.use(priceOptionsKey)).toEqual({ from: ["market"] });
    const table = result.use(priceTableKey);
    expect(table.latest("ACME", moment(31))?.price.perUnit).toEqual({
      numerator: 20n,
      denominator: 1n,
    });
    expect(table.latest("EUR", moment(31))?.price.perUnit).toEqual({
      numerator: 11n,
      denominator: 10n,
    });
  });

  it("gives each journal its own table", async () => {
    const result = await run({
      main: frontmatter('{ "from": ["market"] }'),
      other: "",
      market,
    });
    expect(result.useIn("main", priceTableKey).commodities.has("ACME")).toBe(true);
    expect(result.useIn("other", priceTableKey).commodities.has("ACME")).toBe(false);
    expect(result.useIn("market", priceTableKey).commodities.has("ACME")).toBe(true);
  });

  it("is not transitive", async () => {
    const result = await run({
      main: frontmatter('{ "from": ["middle"] }'),
      middle: frontmatter('{ "from": ["market"] }'),
      market,
    });
    expect(result.use(priceTableKey).commodities.size).toBe(0);
    expect(result.useIn("middle", priceTableKey).commodities.has("ACME")).toBe(true);
  });

  // ledger reads the price journals, in the order listed, before the journal's own lines.
  it("takes the price commodity of the first line at a same-moment tie: from journals in order, then own lines", async () => {
    const result = await run({
      main: `${frontmatter('{ "from": ["first", "second"] }')}P 2024-01-15 ACME $1.00\n`,
      first: "P 2024-01-15 ACME EUR 2\n",
      second: "P 2024-01-15 ACME GBP 3\n",
    });
    expect(result.use(priceTableKey).latest("ACME", moment(15))?.price.commodity).toBe("EUR");
    const reversed = await run({
      main: `${frontmatter('{ "from": ["second", "first"] }')}P 2024-01-15 ACME $1.00\n`,
      first: "P 2024-01-15 ACME EUR 2\n",
      second: "P 2024-01-15 ACME GBP 3\n",
    });
    expect(reversed.use(priceTableKey).latest("ACME", moment(15))?.price.commodity).toBe("GBP");
  });

  it("lets the journal's own line win over a price journal's in the same commodity", async () => {
    const result = await run({
      main: `${frontmatter('{ "from": ["market"] }')}P 2024-01-15 ACME $20.00\n`,
      market: "P 2024-01-15 ACME $30.00\n",
    });
    expect(result.use(priceTableKey).latest("ACME", moment(15))?.price.perUnit).toEqual({
      numerator: 20n,
      denominator: 1n,
    });
  });

  it("takes the price commodity of the first line at a same-moment tie within one journal", async () => {
    const result = await run({ main: "P 2024-01-15 ACME $1.00\nP 2024-01-15 ACME EUR 2\n" });
    expect(result.use(priceTableKey).latest("ACME", moment(15))?.price.commodity).toBe("$");
  });

  it("reports a self-price in a price journal on that journal", async () => {
    const result = await run({
      main: frontmatter('{ "from": ["market"] }'),
      market: "P 2024-01-15 ACME 2 ACME\n",
    });
    expect(describeDiagnostics(result)).toEqual(["market:prices/self-price:error"]);
  });
});

async function issues(options: string) {
  return issuesOf(frontmatter(options));
}

async function issuesOf(main: string) {
  const result = await run({ main, market: "" });
  return { result, codes: describeDiagnostics(result) };
}

describe("pricesPlugin options", () => {
  it("defaults from to an empty list", async () => {
    const { result, codes } = await issues("{}");
    expect(codes).toEqual([]);
    expect(result.use(priceOptionsKey)).toEqual({ from: [] });
    expect((await run({ main: "" })).use(priceOptionsKey)).toEqual({ from: [] });
  });

  it("reports any other key", async () => {
    const { result, codes } = await issues('{ "source": "market" }');
    expect(codes).toEqual(["main:core/unknown-option:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The plugin "prices" has no option "source". Remove it; its options are: "from".',
    );
  });

  it("reports a from that is not a list, and uses the default", async () => {
    const { result, codes } = await issues('{ "from": "market" }');
    expect(codes).toEqual(["main:prices/invalid-option:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" must be a list of journal names. Write it as "from": ["market"].',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: [] });
  });

  it("reports an entry that is not text and keeps the valid entries", async () => {
    const { result, codes } = await issues('{ "from": [3, "market"] }');
    expect(codes).toEqual(["main:prices/invalid-option:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" lists 3, which is not a journal name. Write each journal name in quotes, or remove the entry.',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: ["market"] });
  });

  it("reports an entry nested 10,000 lists deep as a diagnostic", async () => {
    const nested = `${"[".repeat(10_000)}0${"]".repeat(10_000)}`;
    // Written as the line itself, since JSON.stringify cannot write a list this deep back.
    const { result, codes } = await issuesOf(
      `#ledgerlib option prices from [${nested}, "market"]\n`,
    );
    expect(codes).toEqual(["main:prices/invalid-option:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" lists a list, which is not a journal name. Write each journal name in quotes, or remove the entry.',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: ["market"] });
  });

  it("reports an object entry by its kind", async () => {
    const { result } = await issues('{ "from": [{ "name": "market" }] }');
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" lists an object, which is not a journal name. Write each journal name in quotes, or remove the entry.',
    );
  });

  it("reports a journal that is not in the set and drops it", async () => {
    const { result, codes } = await issues('{ "from": ["missing", "market"] }');
    expect(codes).toEqual(["main:prices/unknown-price-journal:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" names the journal "missing", which is not in this run. Add it with --journal, or remove it from "from".',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: ["market"] });
  });

  it("reports a repeated journal and keeps the first", async () => {
    const { result, codes } = await issues('{ "from": ["market", "market"] }');
    expect(codes).toEqual(["main:prices/repeated-price-journal:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" names the journal "market" more than once. Remove the repeats.',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: ["market"] });
  });

  it("reports a journal that names itself and drops it", async () => {
    const { result, codes } = await issues('{ "from": ["main"] }');
    expect(codes).toEqual(["main:prices/price-journal-is-self:error"]);
    expect(result.diagnostics[0]?.message).toBe(
      'The prices option "from" names this journal, "main". A journal already reads its own prices, so remove it from "from".',
    );
    expect(result.use(priceOptionsKey)).toEqual({ from: [] });
  });
});

const buy = (day: number, posting: string, cash = "") =>
  `2024-01-${String(day).padStart(2, "0")} Trade\n  Assets:Stock  ${posting}\n  Assets:Cash${cash}\n\n`;

const tableOf = async (journal: string) => (await run({ main: journal })).use(priceTableKey);

const worth = async (journal: string, day = 31) =>
  (await tableOf(journal)).latest("ACME", moment(day))?.price;
const usd = (numerator: bigint, denominator = 1n) => ({
  commodity: "USD",
  perUnit: { numerator, denominator },
});

describe("pricesPlugin costs", () => {
  const opening = "2024-01-01 Opening\n  Assets:Cash  USD 10,000.00\n  Equity:Opening\n\n";

  it("records the unit cost of @ at the date of its transaction", async () => {
    expect(await worth(opening + buy(10, "10 ACME @ USD 20.00"))).toEqual(usd(20n));
  });

  it("records a total cost per unit and keeps the quotient exact", async () => {
    expect(await worth(opening + buy(10, "10 ACME @@ USD 300.00"))).toEqual(usd(30n));
    expect(await worth(opening + buy(10, "3 ACME @@ USD 100.00"))).toEqual(usd(100n, 3n));
  });

  // 150,000 is above the engine's limit on spread arguments, so the size stays; the explicit
  // timeout is because the run takes seconds and more on a loaded machine.
  it(
    "records every cost of one transaction with a very large number of postings",
    { timeout: 30_000 },
    async () => {
      const postingCount = 150000;
      const source =
        "2024-01-02 Broker\n" +
        "  Assets:Stock  1 ACME @ 1 USD\n".repeat(postingCount) +
        "  Assets:Cash\n";
      const result = await run({ main: source });
      expect(result.diagnostics).toEqual([]);
      expect(result.use(priceTableKey).latest("ACME", moment(2))?.price).toEqual(usd(1n));
    },
  );

  it("records the cost of a fixated cost", async () => {
    expect(await worth(opening + buy(10, "10 ACME @ =USD 20.00"))).toEqual(usd(20n));
  });

  it("records the cost rather than the lot price, in whatever commodity", async () => {
    expect(await worth(opening + buy(10, "10 ACME {USD 20.00} @ USD 21.00"))).toEqual(usd(21n));
    expect(await worth(opening + buy(10, "10 ACME {SGD 30.00} @ USD 20.00"))).toEqual(usd(20n));
  });

  it("records nothing for a fixated lot price, with a cost or without", async () => {
    expect(await worth(opening + buy(10, "10 ACME {=SGD 30.00} @ USD 20.00"))).toBeUndefined();
    expect(await worth(opening + buy(10, "10 ACME {=SGD 30.00} @ =USD 20.00"))).toBeUndefined();
    expect(await worth(opening + buy(10, "10 ACME {=USD 20.00}", "  USD -200.00"))).toBeUndefined();
    const table = await tableOf(opening + buy(10, "USD 200.00 {=SGD 1.30}", "  SGD -260.00"));
    expect(table.commodities.size).toBe(0);
  });

  it("records the price of a lot price that has no cost", async () => {
    expect(await worth(opening + buy(10, "10 ACME {USD 20.00}", "  USD -200.00"))).toEqual(
      usd(20n),
    );
  });

  it("records the cost of a sale and of a short sale", async () => {
    const sale =
      opening +
      buy(10, "10 ACME {USD 20.00} @ USD 20.00") +
      buy(20, "-5 ACME {USD 20.00} @ USD 40.00");
    expect(await worth(sale, 15)).toEqual(usd(20n));
    expect(await worth(sale, 25)).toEqual(usd(40n));
    expect(await worth(opening + buy(10, "-10 ACME @ USD 20.00"))).toEqual(usd(20n));
  });

  it("holds a recorded price from the start of its transaction's date", async () => {
    const table = await tableOf(opening + buy(10, "10 ACME @ USD 20.00"));
    expect(table.latest("ACME", moment(9, 23))).toBeUndefined();
    expect(table.latest("ACME", moment(10))?.price).toEqual(usd(20n));
  });

  it("orders costs and P lines by line", async () => {
    const trade = buy(10, "10 ACME @ USD 20.00");
    expect(await worth(`${opening}${trade}P 2024-01-10 ACME USD 30\n`)).toEqual(usd(30n));
    expect(await worth(`P 2024-01-10 ACME USD 30\n${opening}${trade}`)).toEqual(usd(20n));
  });

  it("lets the later posting win among costs on one date", async () => {
    const twice = `${opening}2024-01-10 Trade\n  Assets:Stock  10 ACME @ USD 20.00\n  Assets:Stock  10 ACME @ USD 22.00\n  Assets:Cash\n`;
    expect(await worth(twice)).toEqual(usd(22n));
  });

  it("counts the commodity a cost is written in as a price commodity and converts through it", async () => {
    const journal = `${opening}${buy(10, "10 ACME @ USD 20.00")}P 2024-06-01 USD SGD 1.40\n`;
    const table = await tableOf(journal);
    expect([...table.priceCommodities].toSorted()).toEqual(["SGD", "USD"]);
    expect(
      table.convert({ numerator: 10n, denominator: 1n }, "ACME", "SGD", {
        date: { year: 2025, month: 1, day: 1 },
        time: { hour: 0, minute: 0, second: 0 },
      }),
    ).toEqual({ numerator: 280n, denominator: 1n });
    const fixated = await tableOf(
      `${opening}${buy(10, "10 ACME {=USD 20.00}", "  USD -200.00")}P 2024-06-01 USD SGD 1.40\n`,
    );
    expect([...fixated.priceCommodities]).toEqual(["SGD"]);
  });

  it("records nothing for a posting without a commodity or one costed in its own commodity", async () => {
    const table = await tableOf(
      `${opening}${buy(10, "10 @ USD 20.00")}${buy(11, "USD 10 @ USD 1.00", "  USD -10.00")}`,
    );
    expect(table.commodities.size).toBe(0);
  });

  it("reads costs from the journal only, and P lines from the journals named under from", async () => {
    const result = await run({
      main: `${frontmatter('{ "from": ["market"] }')}${buy(10, "10 ACME @ USD 20.00")}`,
      market: `${buy(12, "10 ACME @ USD 99.00")}P 2024-01-15 EUR USD 1.10\n`,
    });
    const table = result.use(priceTableKey);
    expect(table.latest("ACME", moment(31))?.price).toEqual(usd(20n));
    expect(table.latest("EUR", moment(31))?.price.commodity).toBe("USD");
  });
});

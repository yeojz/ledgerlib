import { createHost, parse, parseParts, type Config, type Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { lotsPlugin } from "./lots.js";

const journal = [
  "account Assets:Broker",
  "    ; booking: fifo",
  "account Assets:Cash",
  "account Equity:Opening",
  "account Income:Gifts",
  "",
  "2024-01-01 Opening",
  "    Assets:Cash  USD 10,000.00",
  "    Equity:Opening",
  "",
  "2024-01-10 Buy",
  "    ; UUID: buy-1",
  "    Assets:Broker  10 ACME {USD 20.00} [2024-01-10]",
  "    Assets:Cash  USD -200.00",
  "",
  "2024-01-20 Buy more",
  "    ; UUID: buy-2",
  "    Assets:Broker  3 ACME @@ USD 100.00",
  "    Assets:Cash",
  "",
  "2024-02-15 Sell",
  "    ; UUID: sell-1",
  "    Assets:Broker  -12 ACME @ USD 37.50",
  "    Assets:Cash",
  "",
  "2024-03-01 Gift",
  "    Assets:Broker  5 ACME (gift)",
  "    Income:Gifts",
  "",
  "2024-03-10 Sell again",
  "    Assets:Broker  -4 ACME @ USD 40.00",
  "    Assets:Cash",
  "",
].join("\n");

const lotsPlugins: readonly Plugin[] = [
  accountsPlugin,
  commoditiesPlugin,
  balancingPlugin,
  lotsPlugin,
];

async function rowsOf(config: Config, args: readonly string[] = []) {
  const result = await createHost(config).run(journalSetOf(parse(journal)));
  expect(result.diagnostics).toEqual([]);
  return result.report("lots", args);
}

/** Every uuid the rows hold, nested ones included, as JSON text. */
const uuids = (rows: readonly object[]): unknown[] =>
  JSON.stringify(rows).match(/"uuid":(null|"[^"]*")/gu) ?? [];

const lotOne = {
  date: "2024-01-10",
  price: { commodity: "USD", quantity: "20.00", fixated: false },
  note: null,
  uuid: "buy-1",
};
const lotTwo = {
  date: "2024-01-20",
  price: {
    commodity: "USD",
    quantity: "33.33333",
    fraction: { numerator: "100", denominator: "3" },
    fixated: false,
  },
  note: null,
  uuid: "buy-2",
};
const gift = { date: "2024-03-01", price: null, note: "gift", uuid: null };

describe("the lots report's rows", () => {
  it("gives each open lot, each disposal and the realised gain, each amount under the decimals cap", async () => {
    const { rows } = await rowsOf({ plugins: [...lotsPlugins, tagsPlugin, uuidPlugin] });
    expect(rows).toEqual([
      {
        kind: "lot",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "2" },
        price: null,
        basis: null,
        date: "2024-03-01",
        note: "gift",
        uuid: null,
      },
      {
        kind: "disposal",
        date: "2024-02-15",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "-10" },
        proceeds: { commodity: "USD", quantity: "375.00" },
        basis: { commodity: "USD", quantity: "200.00" },
        gain: { commodity: "USD", quantity: "175.00" },
        lot: lotOne,
        uuid: "sell-1",
      },
      {
        kind: "disposal",
        date: "2024-02-15",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "-2" },
        proceeds: { commodity: "USD", quantity: "75.00" },
        basis: {
          commodity: "USD",
          quantity: "66.66667",
          fraction: { numerator: "200", denominator: "3" },
        },
        gain: {
          commodity: "USD",
          quantity: "8.33333",
          fraction: { numerator: "25", denominator: "3" },
        },
        lot: lotTwo,
        uuid: "sell-1",
      },
      {
        kind: "disposal",
        date: "2024-03-10",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "-1" },
        proceeds: { commodity: "USD", quantity: "40.00" },
        basis: {
          commodity: "USD",
          quantity: "33.33333",
          fraction: { numerator: "100", denominator: "3" },
        },
        gain: {
          commodity: "USD",
          quantity: "6.66667",
          fraction: { numerator: "20", denominator: "3" },
        },
        lot: lotTwo,
        uuid: null,
      },
      {
        kind: "disposal",
        date: "2024-03-10",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "-3" },
        proceeds: { commodity: "USD", quantity: "120.00" },
        basis: null,
        gain: null,
        lot: gift,
        uuid: null,
      },
      {
        kind: "realised-gain",
        amounts: [{ commodity: "USD", quantity: "190.00" }],
        disposalsLeftOut: 1,
      },
    ]);
  });

  it("gives a null uuid everywhere when the uuid plugin is not loaded, with the same text", async () => {
    const withUuids = await rowsOf({ plugins: [...lotsPlugins, tagsPlugin, uuidPlugin] });
    const without = await rowsOf({ plugins: lotsPlugins });
    expect(uuids(withUuids.rows)).toContain('"uuid":"buy-1"');
    expect(uuids(without.rows).every((uuid) => uuid === '"uuid":null')).toBe(true);
    expect(without.text).toBe(withUuids.text);
  });

  it("rounds a value that never ends to the places the text shows under a cap of 0, its fraction beside it", async () => {
    const { rows } = await rowsOf({ plugins: lotsPlugins, decimalsMax: 0 });
    const disposal: Readonly<Record<string, unknown>> = rows[2] ?? {};
    expect(disposal["basis"]).toEqual({
      commodity: "USD",
      quantity: "66.67",
      fraction: { numerator: "200", denominator: "3" },
    });
    expect((disposal["lot"] as { price: unknown }).price).toEqual({
      commodity: "USD",
      quantity: "33.33",
      fraction: { numerator: "100", denominator: "3" },
      fixated: false,
    });
  });

  it("names a lot and a disposal in a part an include line reads by uuid alone, with no place", async () => {
    const topText = `${journal.split("\n2024-01-10")[0] ?? ""}\ninclude parts/trades.journal\n`;
    const trades = [
      "2024-01-10 Buy",
      "    ; UUID: buy-1",
      "    Assets:Broker  10 ACME {USD 20.00} [2024-01-10]",
      "    Assets:Cash  USD -200.00",
      "",
      "2024-02-15 Sell",
      "    ; UUID: sell-1",
      "    Assets:Broker  -4 ACME @ USD 37.50",
      "    Assets:Cash",
      "",
    ].join("\n");
    const parsed = parseParts({
      address: "main.journal",
      text: topText,
      includes: new Map([
        [topText.indexOf("include"), [{ address: "parts/trades.journal", text: trades }]],
      ]),
    });
    const host = createHost({ plugins: [...lotsPlugins, tagsPlugin, uuidPlugin] });
    const result = await host.run({ focus: "main", journals: new Map([["main", parsed.tables]]) });
    expect(result.diagnostics).toEqual([]);
    const lotRows = result.report("lots", []).rows;
    const lot = { ...lotOne, uuid: "buy-1" };
    expect(lotRows.slice(0, 2)).toEqual([
      {
        kind: "lot",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "6" },
        price: lot.price,
        basis: { commodity: "USD", quantity: "120.00" },
        date: "2024-01-10",
        note: null,
        uuid: "buy-1",
      },
      {
        kind: "disposal",
        date: "2024-02-15",
        account: "Assets:Broker",
        commodity: "ACME",
        quantity: { commodity: "ACME", quantity: "-4" },
        proceeds: { commodity: "USD", quantity: "150.00" },
        basis: { commodity: "USD", quantity: "80.00" },
        gain: { commodity: "USD", quantity: "70.00" },
        lot,
        uuid: "sell-1",
      },
    ]);
  });

  it("gives the rows of the lots and disposals in the accounts that match, and the gain of those", async () => {
    const { rows } = await rowsOf({ plugins: lotsPlugins }, ["Nowhere"]);
    expect(rows).toEqual([{ kind: "realised-gain", amounts: [], disposalsLeftOut: 0 }]);
  });
});

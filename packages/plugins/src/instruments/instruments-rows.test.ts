import { createHost, parse, parseParts, type Config, type Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { instrumentsPlugin } from "./instruments.js";

const terms = (maturity: string): string[] => [
  "    ; instrument: deposit",
  `    ; maturity: ${maturity}`,
  "    ; rate: 3.50%",
  "    ; day-count: act/365",
  "    ; compounding: simple",
  "    ; payout: maturity",
];

const journal = [
  "account Assets:Bank:Checking",
  "account Assets:Deposits:Term",
  ...terms("2026-07-15"),
  "account Assets:Deposits:Short",
  ...terms("2026-12-31"),
  "account Equity:Opening",
  "",
  "commodity SGD",
  "",
  "2026-01-01 Opening",
  "    Assets:Bank:Checking          SGD 30,000.00",
  "    Equity:Opening",
  "",
  "2026-01-15 Place term deposit",
  "    ; UUID: place-1",
  "    Assets:Deposits:Term          SGD 10,000.00",
  "    Assets:Bank:Checking",
  "",
  "2026-01-15 Place short deposit",
  "    Assets:Deposits:Short         SGD 5,000.00",
  "    Assets:Bank:Checking",
  "",
  "2026-03-15 Withdraw short deposit",
  "    Assets:Bank:Checking          SGD 5,000.00",
  "    Assets:Deposits:Short         SGD -5,000.00",
  "",
].join("\n");

const instrumentsPlugins: readonly Plugin[] = [
  commoditiesPlugin,
  accountsPlugin,
  balancingPlugin,
  pricesPlugin,
  tagsPlugin,
  lotsPlugin,
  instrumentsPlugin,
];

async function reportOf(config: Config, args: readonly string[] = ["--now", "2026-04-15"]) {
  const result = await createHost(config).run(journalSetOf(parse(journal)));
  expect(result.diagnostics).toEqual([]);
  return result.report("instruments", args);
}

const sgd = (quantity: string) => ({ commodity: "SGD", quantity });
/** An amount rounded from a value whose decimals never end, its exact fraction over 73 beside it. */
const sgdOf = (quantity: string, numerator: string) => ({
  ...sgd(quantity),
  fraction: { numerator, denominator: "73" },
});

describe("the instruments report's rows", () => {
  it("gives the date first, then each placement, open ones before closed ones, under the decimals cap", async () => {
    const { rows } = await reportOf({ plugins: [...instrumentsPlugins, uuidPlugin] });
    expect(rows).toEqual([
      { kind: "as-of", date: "2026-04-15" },
      {
        kind: "placement",
        account: "Assets:Deposits:Term",
        instrument: "deposit",
        maturity: "2026-07-15",
        date: "2026-01-15",
        closedOn: null,
        quantity: sgd("10000.00"),
        principal: sgd("10000.00"),
        accrued: sgdOf("86.30137", "6300"),
        value: sgdOf("10086.30137", "736300"),
        maturityValue: sgdOf("10173.56164", "742670"),
        earned: sgdOf("86.30137", "6300"),
        uuid: "place-1",
      },
      {
        kind: "placement",
        account: "Assets:Deposits:Short",
        instrument: "deposit",
        maturity: "2026-12-31",
        date: "2026-01-15",
        closedOn: "2026-03-15",
        quantity: sgd("0.00"),
        principal: sgd("0.00"),
        accrued: sgd("0.00"),
        value: sgd("0.00"),
        maturityValue: sgd("0.00"),
        earned: sgdOf("28.28767", "2065"),
        uuid: null,
      },
    ]);
  });

  it("names a placement in a part an include line reads by uuid alone, with no place", async () => {
    const [declarations = "", entries = ""] = journal.split("\n2026-01-15 Place term deposit");
    const topText = `${declarations}\ninclude parts/deposits.journal\n`;
    const parsed = parseParts({
      address: "main.journal",
      text: topText,
      includes: new Map([
        [
          topText.indexOf("include"),
          [{ address: "parts/deposits.journal", text: `2026-01-15 Place term deposit${entries}` }],
        ],
      ]),
    });
    const host = createHost({ plugins: [...instrumentsPlugins, uuidPlugin] });
    const result = await host.run({ focus: "main", journals: new Map([["main", parsed.tables]]) });
    expect(result.diagnostics).toEqual([]);
    const placements = result.report("instruments", ["--now", "2026-04-15"]).rows.slice(1);
    expect(placements.map((row) => Object.keys(row).toSorted())).toEqual(
      Array.from({ length: 2 }, () =>
        [
          "accrued",
          "account",
          "closedOn",
          "date",
          "earned",
          "instrument",
          "kind",
          "maturity",
          "maturityValue",
          "principal",
          "quantity",
          "uuid",
          "value",
        ].toSorted(),
      ),
    );
    expect(placements.map((row) => row["uuid"])).toEqual(["place-1", null]);
  });

  it("gives a null uuid when the uuid plugin is not loaded, with the same text", async () => {
    const withUuids = await reportOf({ plugins: [...instrumentsPlugins, uuidPlugin] });
    const without = await reportOf({ plugins: instrumentsPlugins });
    expect(without.rows.map((row) => row["uuid"])).toEqual([undefined, null, null]);
    expect(without.text).toBe(withUuids.text);
  });

  it("rounds a value that never ends to the places the text shows under a cap of 0, its fraction beside it", async () => {
    const { rows } = await reportOf({ plugins: instrumentsPlugins, decimalsMax: 0 });
    expect(rows[1]?.["accrued"]).toEqual(sgdOf("86.30", "6300"));
  });

  it("gives the date alone when no placement matches", async () => {
    const { rows } = await reportOf({ plugins: instrumentsPlugins }, [
      "--now",
      "2026-04-15",
      "--",
      "Nowhere",
    ]);
    expect(rows).toEqual([{ kind: "as-of", date: "2026-04-15" }]);
  });
});

import { createHost, parse, parseCalendarDate } from "@ledgerlib/core";
import type { CalendarDate } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import type { ExactAmount } from "../rational/rational.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";
import type { Placement, PlacementStatement } from "./instruments-service.js";
import { statementOf } from "./statement.js";

const host = createHost({
  plugins: [
    accountsPlugin,
    commoditiesPlugin,
    balancingPlugin,
    pricesPlugin,
    tagsPlugin,
    lotsPlugin,
    instrumentsPlugin,
  ],
});

// 3.65% on act/365 earns exactly 0.01% of the principal a day.
const depositTerms = [
  "account Assets:Deposits:Term",
  "  ; instrument: deposit",
  "  ; maturity: 2026-07-01",
  "  ; rate: 3.65%",
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
];

const billTerms = [
  "account Assets:Bills:Six",
  "  ; instrument: bill",
  "  ; maturity: 2026-08-01",
  "  ; day-count: act/365",
  "  ; face: SGD 1,000.00",
];

function dateOf(text: string): CalendarDate {
  const date = parseCalendarDate(text);
  if (date === undefined) {
    throw new Error(`not a date: ${text}`);
  }
  return date;
}

async function placementsOf(lines: readonly string[]): Promise<readonly Placement[]> {
  const parsed = parse(lines.join("\n"));
  const result = await host.run(journalSetOf(parsed));
  expect(result.diagnostics).toEqual([]);
  return result.use(instrumentsKey).placements();
}

async function firstStatement(lines: readonly string[], asOf: string): Promise<PlacementStatement> {
  const [placement] = await placementsOf(lines);
  if (placement === undefined) {
    throw new Error("no placement");
  }
  return statementOf(placement, dateOf(asOf));
}

async function statementsOf(
  lines: readonly string[],
  asOf: string,
): Promise<readonly PlacementStatement[]> {
  const placements = await placementsOf(lines);
  return placements.map((placement) => statementOf(placement, dateOf(asOf)));
}

function sgd(numerator: bigint, denominator = 1n): ExactAmount {
  return { commodity: "SGD", quantity: { numerator, denominator } };
}

describe("statementOf a deposit", () => {
  const placeAndTopUp = [
    ...depositTerms,
    "",
    "2026-01-01 Place",
    "  Assets:Deposits:Term  SGD 1,000.00",
    "  Assets:Bank:Checking",
    "",
    "2026-02-01 Top up",
    "  Assets:Deposits:Term  SGD 500.00",
    "  Assets:Bank:Checking",
    "",
  ];

  it("lets a top-up earn from its own date and not from the first placement's", async () => {
    // 2026-01-01 to 2026-03-01 is 31 + 28 = 59 days: 1,000.00 x 59 x 0.0001 = 5.90.
    // 2026-02-01 to 2026-03-01 is 28 days: 500.00 x 28 x 0.0001 = 1.40.
    const [first, topUp] = await statementsOf(placeAndTopUp, "2026-03-01");
    expect(first?.accrued).toEqual(sgd(59n, 10n));
    expect(topUp?.accrued).toEqual(sgd(7n, 5n));
    expect(topUp?.principal).toEqual(sgd(500n));
    expect(topUp?.value).toEqual(sgd(2507n, 5n));
  });

  it("stops a partly withdrawn placement earning on the withdrawn units at the withdrawal's date", async () => {
    const lines = [
      ...depositTerms,
      "",
      "2026-01-01 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-01 Withdraw part",
      "  Assets:Deposits:Term  SGD -400.00",
      "  Assets:Bank:Checking",
      "",
    ];
    // Open 600.00 for 59 days: 600.00 x 59 x 0.0001 = 3.54.
    // The 400.00 withdrawn on 2026-02-01 earned for 31 days: 400.00 x 31 x 0.0001 = 1.24.
    const statement = await firstStatement(lines, "2026-03-01");
    expect(statement.openQuantity).toEqual({ commodity: "SGD", quantity: 60_000n, scale: 2 });
    expect(statement.principal).toEqual(sgd(600n));
    expect(statement.accrued).toEqual(sgd(177n, 50n));
    expect(statement.earned).toEqual(sgd(239n, 50n));
    expect(statement.closedOn).toBeUndefined();
  });

  it("ignores a withdrawal dated after asOf", async () => {
    const lines = [
      ...depositTerms,
      "",
      "2026-01-01 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-05-01 Withdraw part",
      "  Assets:Deposits:Term  SGD -400.00",
      "  Assets:Bank:Checking",
      "",
    ];
    const statement = await firstStatement(lines, "2026-03-01");
    expect(statement.principal).toEqual(sgd(1000n));
    expect(statement.earned).toEqual(sgd(59n, 10n));
  });

  it("shows nothing earned when asOf is before the lot", async () => {
    const statement = await firstStatement(placeAndTopUp, "2025-12-01");
    expect(statement.principal).toEqual(sgd(1000n));
    expect(statement.accrued).toEqual(sgd(0n));
    expect(statement.earned).toEqual(sgd(0n));
    expect(statement.closedOn).toBeUndefined();
  });

  it("stops earning at maturity while units are still open", async () => {
    // 2026-01-01 to 2026-07-01 is 31 + 28 + 31 + 30 + 31 + 30 = 181 days: 1,000.00 x 181 x 0.0001 = 18.10.
    const statement = await firstStatement(placeAndTopUp, "2027-01-01");
    expect(statement.accrued).toEqual(sgd(181n, 10n));
    expect(statement.maturityValue).toEqual(sgd(10_181n, 10n));
    expect(statement.value).toEqual(statement.maturityValue);
    expect(statement.closedOn).toBeUndefined();
  });

  it("is closed on the date of the last withdrawal that empties it", async () => {
    const lines = [
      ...depositTerms,
      "",
      "2026-01-01 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-01 Withdraw part",
      "  Assets:Deposits:Term  SGD -400.00",
      "  Assets:Bank:Checking",
      "",
      "2026-03-01 Withdraw the rest",
      "  Assets:Deposits:Term  SGD -600.00",
      "  Assets:Bank:Checking",
      "",
    ];
    // 400.00 for 31 days is 1.24; 600.00 for 59 days is 3.54.
    const statement = await firstStatement(lines, "2026-04-01");
    expect(statement.closedOn).toEqual(dateOf("2026-03-01"));
    expect(statement.principal).toEqual(sgd(0n));
    expect(statement.earned).toEqual(sgd(239n, 50n));
  });
});

describe("statementOf a bill", () => {
  it("accretes the discount of the units still held and of those sold, at one rate per unit", async () => {
    const lines = [
      ...billTerms,
      "",
      "2026-02-01 Buy",
      "  Assets:Bills:Six  10 TBILLA @ SGD 980.00",
      "  Assets:Bank:Checking",
      "",
      "2026-05-01 Sell four",
      "  Assets:Bills:Six  -4 TBILLA {SGD 980.00} @ SGD 990.00",
      "  Assets:Bank:Checking  SGD 3,960.00",
      "  Income:Gains",
      "",
    ];
    // 2026-02-01 to 2026-05-01 is 89 days of 181: each unit has accreted 20 x 89/181 = 1780/181.
    // Six units held: 10680/181. Four units sold: 7120/181. Together 17800/181.
    const statement = await firstStatement(lines, "2026-05-01");
    expect(statement.openQuantity).toEqual({ commodity: "TBILLA", quantity: 6n, scale: 0 });
    expect(statement.principal).toEqual(sgd(5880n));
    expect(statement.accrued).toEqual(sgd(10_680n, 181n));
    expect(statement.maturityValue).toEqual(sgd(6000n));
    expect(statement.earned).toEqual(sgd(17_800n, 181n));
  });
});

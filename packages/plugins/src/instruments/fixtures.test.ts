import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse, parseCalendarDate } from "@ledgerlib/core";
import type { CalendarDate, CommodityStyle } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { displayExact } from "../exact-display/exact-display.js";
import type { ExactAmount, Rational } from "../rational/rational.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";
import { statementOf } from "./statement.js";
import type { PlacementStatement } from "./instruments-service.js";

const fixtures = join(import.meta.dirname, "../../conformance/fixtures/instruments");

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    pricesPlugin,
    tagsPlugin,
    lotsPlugin,
    instrumentsPlugin,
  ],
});

function dateOf(text: string): CalendarDate {
  const date = parseCalendarDate(text);
  if (date === undefined) {
    throw new Error(`not a date: ${text}`);
  }
  return date;
}

async function statementsOf(fixture: string, asOf: string): Promise<readonly PlacementStatement[]> {
  const parsed = parse(readFileSync(join(fixtures, fixture), "utf8"));
  const { diagnostics } = parsed;
  const result = await host.run(journalSetOf(parsed));
  expect([...diagnostics, ...result.diagnostics]).toEqual([]);
  return result
    .use(instrumentsKey)
    .placements()
    .map((placement) => statementOf(placement, dateOf(asOf)));
}

async function onlyStatement(fixture: string, asOf: string): Promise<PlacementStatement> {
  const statements = await statementsOf(fixture, asOf);
  expect(statements).toHaveLength(1);
  const [statement] = statements;
  if (statement === undefined) {
    throw new Error("no placement");
  }
  return statement;
}

const styles: ReadonlyMap<string, CommodityStyle> = new Map([
  [
    "SGD",
    {
      commodity: "SGD",
      placement: "prefix",
      spaced: true,
      decimalMark: ".",
      groupMark: ",",
      precision: 2,
    },
  ],
]);

const fraction = (numerator: bigint, denominator = 1n): Rational => ({ numerator, denominator });
const sgd = (numerator: bigint, denominator = 1n): ExactAmount => ({
  commodity: "SGD",
  quantity: fraction(numerator, denominator),
});

// What the report shows: the commodity's display precision, ties away from zero.
function cents(amount: ExactAmount): string {
  return displayExact(amount, styles);
}

describe("term deposit: SGD 10,000.00 at 3.50% simple, act/365, 2026-01-15 to 2026-07-15", () => {
  it("has accrued 10,000 x 0.035 x 90/365 = SGD 86.30 after 90 days, on 2026-04-15", async () => {
    // Jan 15 to Apr 15 is 16 + 28 + 31 + 15 = 90 days; 350 x 90/365 = 6300/73 = 86.3013...
    const statement = await onlyStatement("term-deposit.journal", "2026-04-15");
    expect(statement.principal).toEqual(sgd(10_000n));
    expect(statement.accrued).toEqual(sgd(6300n, 73n));
    expect(statement.earned).toEqual(sgd(6300n, 73n));
    expect(statement.value).toEqual(sgd(736_300n, 73n));
    expect(cents(statement.accrued)).toBe("SGD 86.30");
    expect(cents(statement.value)).toBe("SGD 10,086.30");
    expect(statement.closedOn).toBeUndefined();
  });

  it("repays 10,000 + 350 x 181/365 = SGD 10,173.56 at maturity", async () => {
    // Jan 15 to Jul 15 is 16 + 28 + 31 + 30 + 31 + 30 + 15 = 181 days; 350 x 181/365 = 12670/73 = 173.5616...
    const statement = await onlyStatement("term-deposit.journal", "2026-04-15");
    expect(statement.maturityValue).toEqual(sgd(742_670n, 73n));
    expect(cents(statement.maturityValue)).toBe("SGD 10,173.56");
  });

  it("is closed by the withdrawal on 2026-07-15, having earned SGD 173.56", async () => {
    const statement = await onlyStatement("term-deposit.journal", "2026-08-01");
    expect(statement.closedOn).toEqual(dateOf("2026-07-15"));
    expect(statement.openQuantity.quantity).toBe(0n);
    expect(statement.principal).toEqual(sgd(0n));
    expect(statement.accrued).toEqual(sgd(0n));
    expect(statement.earned).toEqual(sgd(12_670n, 73n));
    expect(cents(statement.earned)).toBe("SGD 173.56");
  });
});

describe("treasury bill: 10 units bought at SGD 980.00, face SGD 1,000.00, act/365, 2026-02-01 to 2026-08-01", () => {
  it("has accreted 200 x 89/181 = SGD 98.34 of its discount on 2026-05-01", async () => {
    // Feb 1 to May 1 is 27 + 31 + 30 + 1 = 89 days of a 181-day term; 200 x 89/181 = 17800/181 = 98.3425...
    const statement = await onlyStatement("treasury-bill.journal", "2026-05-01");
    expect(statement.openQuantity).toEqual({ commodity: "TBILLA", quantity: 10n, scale: 0 });
    expect(statement.principal).toEqual(sgd(9800n));
    expect(statement.accrued).toEqual(sgd(17_800n, 181n));
    expect(cents(statement.accrued)).toBe("SGD 98.34");
    expect(cents(statement.value)).toBe("SGD 9,898.34");
    expect(statement.maturityValue).toEqual(sgd(10_000n));
    expect(statement.earned).toEqual(sgd(17_800n, 181n));
  });

  it("is repaid at face on 2026-08-01, having earned the whole SGD 200.00 discount", async () => {
    const statement = await onlyStatement("treasury-bill.journal", "2026-08-01");
    expect(statement.closedOn).toEqual(dateOf("2026-08-01"));
    expect(statement.earned).toEqual(sgd(200n));
  });
});

describe("savings bond: SGD 5,000.00 for five years stepping 2.50%, 2.75%, 3.00%, 30/360, paid yearly", () => {
  it("has accrued 5,000 x 0.0275 x 90/360 = SGD 34.38 since the 2027-01-01 payout, on 2027-04-01", async () => {
    // One payout of 5,000 x 0.025 x 360/360 = 125.00, then 90 days at 2.75%: 34.375, a tie shown as 34.38.
    const statement = await onlyStatement("savings-bond.journal", "2027-04-01");
    expect(statement.accrued).toEqual(sgd(275n, 8n));
    expect(cents(statement.accrued)).toBe("SGD 34.38");
    expect(statement.earned).toEqual(sgd(1275n, 8n));
    expect(cents(statement.earned)).toBe("SGD 159.38");
    expect(statement.value).toEqual(sgd(40_275n, 8n));
  });

  it("repays its principal and the last year at 3.00%, 5,000 + 150 = SGD 5,150.00", async () => {
    const statement = await onlyStatement("savings-bond.journal", "2027-04-01");
    expect(statement.maturityValue).toEqual(sgd(5150n));
  });
});

describe("compound deposit: SGD 10,000.00 at 3.65% (0.01% a day on act/365), compounding monthly", () => {
  it("adds January's 31 days of interest to the principal on 2026-02-01", async () => {
    // 10,000 x 31 x 0.0001 = 31.00; then 14 days on 10,031.00: 14.0434; accrued 45.0434.
    const statement = await onlyStatement("compound-deposit.journal", "2026-02-15");
    expect(statement.accrued).toEqual(sgd(225_217n, 5000n));
    expect(cents(statement.accrued)).toBe("SGD 45.04");
  });

  it("repays 10,000 x 1.0031 x 1.0028 x 1.0031 = SGD 10,090.27 on 2026-04-01", async () => {
    const statement = await onlyStatement("compound-deposit.journal", "2026-01-01");
    expect(statement.maturityValue).toEqual(sgd(252_256_749_227n, 25_000_000n));
    expect(cents(statement.maturityValue)).toBe("SGD 10,090.27");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunResult } from "@ledgerlib/core";
import { instrumentsKey } from "../src/instruments/instruments.js";

/**
 * Journals of instruments for the record of their outputs kept since lots moved to views and
 * columns: the four fixtures and the placements instruments refuses,
 * with withdrawals that close one placement or several, so its grouping of disposals by the
 * posting that acquired a lot is exercised.
 */

const fixtures = join(import.meta.dirname, "../conformance/fixtures/instruments");

const termDeposit = (rate: string): readonly string[] => [
  "account Assets:Deposits:Term",
  "  ; instrument: deposit",
  "  ; maturity: 2026-07-15",
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
  `  ; rate: ${rate}`,
  "",
];

export type InstrumentsCase = {
  readonly name: string;
  readonly source: string;
  readonly dates: readonly string[];
};

const fixtureCase = (file: string, dates: readonly string[]): InstrumentsCase => ({
  name: file,
  source: readFileSync(join(fixtures, file), "utf8"),
  dates,
});

export const instrumentsCases: readonly InstrumentsCase[] = [
  fixtureCase("term-deposit.journal", ["2026-04-15", "2026-07-15", "2026-08-01"]),
  fixtureCase("compound-deposit.journal", ["2026-06-30", "2027-01-15"]),
  fixtureCase("savings-bond.journal", ["2026-06-30", "2027-06-30"]),
  fixtureCase("treasury-bill.journal", ["2026-03-01", "2026-08-01"]),
  {
    name: "withdrawals closing one placement and several",
    source: [
      ...termDeposit("3.50%"),
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-15 Place more",
      "  Assets:Deposits:Term  SGD 2,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-03-15 Withdraw part",
      "  Assets:Deposits:Term  SGD -400.00",
      "  Assets:Bank:Checking",
      "",
      "2026-04-15 Withdraw across both",
      "  Assets:Deposits:Term  SGD -1,100.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
    dates: ["2026-05-01", "2026-07-15"],
  },
  {
    name: "a placement after maturity",
    source: [
      ...termDeposit("3.50%"),
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-08-01 Place late",
      "  Assets:Deposits:Term  SGD 2,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
    dates: ["2026-07-15"],
  },
  {
    name: "a placement before the first dated rate",
    source: [
      ...termDeposit("2026-03-01 2.00%"),
      "2026-01-15 Place early",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-03-15 Place",
      "  Assets:Deposits:Term  SGD 500.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
    dates: ["2026-07-15"],
  },
  {
    name: "bills without a cost in the face commodity",
    source: [
      "account Assets:Bills:Six",
      "  ; instrument: bill",
      "  ; maturity: 2026-08-01",
      "  ; day-count: act/365",
      "  ; face: SGD 1,000.00",
      "",
      "2026-02-01 Receive without a cost",
      "  Assets:Bills:Six  10 TBILLA",
      "  Assets:Other  -10 TBILLA",
      "",
      "2026-02-02 Buy in dollars",
      "  Assets:Bills:Six  10 TBILLA @ USD 98.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-03 Buy in dollars of the face",
      "  Assets:Bills:Six  10 TBILLA @ SGD 980.00",
      "  Assets:Bank:Checking",
      "",
      "2026-03-03 Sell part",
      "  Assets:Bills:Six  -4 TBILLA @ SGD 990.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
    dates: ["2026-08-01"],
  },
  {
    name: "an overdrawn deposit",
    source: [
      ...termDeposit("3.50%"),
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-15 Withdraw too much",
      "  Assets:Deposits:Term  SGD -1,500.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
    dates: ["2026-07-15"],
  },
];

type Held = { readonly start: number; readonly end: number };

const held = ({ start, end }: Held): readonly number[] => [start, end];

/** What instruments gives for a journal, as plain values: postings by their offsets. */
export function instrumentsOutcome(result: RunResult, dates: readonly string[]): unknown {
  return {
    diagnostics: result.diagnostics.map(({ code, severity, span, message }) => ({
      code,
      severity,
      span: [span.start, span.end],
      message,
    })),
    placements: result
      .use(instrumentsKey)
      .placements()
      .map(({ account, lot, disposals }) => ({
        account,
        lot: [lot.commodity, String(lot.quantity.quantity), lot.quantity.scale, lot.date],
        acquiredBy: held(lot.acquiredBy),
        disposals: disposals.map((disposal) => [
          held(disposal.posting),
          held(disposal.lot.acquiredBy),
          String(disposal.quantity.quantity),
        ]),
      })),
    reports: dates.map((date) => result.report("instruments", ["--now", date]).text),
    lots: result.report("lots", []).text,
  };
}

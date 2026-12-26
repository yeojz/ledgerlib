import { createHost, parse, parseCalendarDate } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";
import { statementOf } from "./statement.js";
import { renderInstruments } from "./render.js";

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

const depositTags = [
  "  ; instrument: deposit",
  "  ; maturity: 2026-07-01",
  "  ; rate: 3.65%",
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
];

async function reportOf(lines: readonly string[], args: readonly string[]): Promise<string> {
  const result = await host.run(journalSetOf(parse(lines.join("\n"))));
  expect(result.diagnostics).toEqual([]);
  return result.report("instruments", args).text;
}

async function placementOf(lines: readonly string[]) {
  const result = await host.run(journalSetOf(parse(lines.join("\n"))));
  expect(result.diagnostics).toEqual([]);
  const [placement] = result.use(instrumentsKey).placements();
  if (placement === undefined) {
    throw new Error("no placement");
  }
  return placement;
}

describe("renderInstruments", () => {
  // Spreading one argument per row into Math.max overflows the stack at about 150,000 rows.
  it.each([
    ["open", "2026-04-01"],
    ["closed", "2026-08-01"],
  ])("renders 150,000 %s placements", async (_section, asOf) => {
    const placement = await placementOf([
      "account Assets:Deposits:Term",
      ...depositTags,
      "",
      "2026-01-01 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-07-01 Withdraw",
      "  Assets:Deposits:Term  SGD -1,000.00",
      "  Assets:Bank:Checking",
      "",
    ]);
    const asOfDate = parseCalendarDate(asOf);
    if (asOfDate === undefined) {
      throw new Error("not a date");
    }
    const statement = statementOf(placement, asOfDate);
    const text = renderInstruments(
      { asOf: asOfDate, statements: Array.from({ length: 150_000 }, () => statement) },
      new Map(),
      ".",
    );
    expect(text.split("\n")).toHaveLength(150_000 + 5);
  });

  it("says so in plain words when there are no placements", () => {
    expect(
      renderInstruments(
        { asOf: { year: 2026, month: 4, day: 15 }, statements: [] },
        new Map(),
        ".",
      ),
    ).toBe("Instruments as of 2026-04-15\n\nNo placements to show.\n");
  });

  it("right-aligns money under its heading whatever its width", async () => {
    const text = await reportOf(
      [
        "account Assets:Deposits:Big",
        ...depositTags,
        "account Assets:Deposits:Small",
        ...depositTags,
        "",
        "2026-01-01 Place big",
        "  Assets:Deposits:Big  SGD 1,000,000.00",
        "  Assets:Bank:Checking",
        "",
        "2026-01-01 Place small",
        "  Assets:Deposits:Small  SGD 5.00",
        "  Assets:Bank:Checking",
        "",
      ],
      ["--now", "2026-01-11"],
    );
    // Ten days at 0.01% a day: 1,000,000.00 x 0.001 = 1,000.00 and 5.00 x 0.001 = 0.005, shown as 0.01 (a tie goes away from zero).
    expect(text).toBe(
      [
        "Instruments as of 2026-01-11",
        "",
        "Open",
        "Matures     Account                Kind     Started            Principal       Accrued             Value       At maturity        Earned",
        "2026-07-01  Assets:Deposits:Big    deposit  2026-01-01  SGD 1,000,000.00  SGD 1,000.00  SGD 1,001,000.00  SGD 1,018,100.00  SGD 1,000.00",
        "2026-07-01  Assets:Deposits:Small  deposit  2026-01-01          SGD 5.00      SGD 0.01          SGD 5.01          SGD 5.09      SGD 0.01",
        "",
      ].join("\n"),
    );
  });

  it("shows a commodity seen only in prices with no decimals", async () => {
    const text = await reportOf(
      [
        "account Assets:Deposits:Term",
        ...depositTags,
        "",
        "2026-01-01 Place",
        "  Assets:Deposits:Term  SGD 1,000.00",
        "  Assets:Bank:Checking",
        "",
        "P 2026-01-01 SGD USD 0.75",
        "",
      ],
      ["-X", "USD", "--now", "2026-01-11"],
    );
    // USD has no style, so it shows whole: 750; ten days earn 1.00, worth 0.75, shown as 1; 1,018.10 at maturity is 763.575, shown as 764.
    expect(text).toBe(
      [
        "Instruments as of 2026-01-11",
        "",
        "Open",
        "Matures     Account               Kind     Started     Principal  Accrued   Value  At maturity  Earned",
        "2026-07-01  Assets:Deposits:Term  deposit  2026-01-01     USD750     USD1  USD751       USD764    USD1",
        "",
      ].join("\n"),
    );
  });
});

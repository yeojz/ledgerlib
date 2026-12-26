import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import type { SpanIssue } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { AccountPatternError } from "../account-pattern/account-pattern.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";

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

type Run = {
  readonly source: string;
  readonly diagnostics: readonly SpanIssue[];
  readonly placementAccounts: () => readonly string[];
  readonly report: (args: readonly string[]) => string;
};

async function run(source: string): Promise<Run> {
  const result = await host.run(journalSetOf(parse(source)));
  return {
    source,
    diagnostics: result.diagnostics,
    placementAccounts: () =>
      result
        .use(instrumentsKey)
        .placements()
        .map((placement) => `${placement.account} ${placement.lot.date.month}`),
    report: (args) => result.report("instruments", args).text,
  };
}

function runFixture(name: string): Promise<Run> {
  return run(readFileSync(join(fixtures, name), "utf8"));
}

function textOf(source: string, diagnostic: SpanIssue): string {
  return source.slice(diagnostic.span.start, diagnostic.span.end);
}

function tags(maturity: string): readonly string[] {
  return [
    "  ; instrument: deposit",
    `  ; maturity: ${maturity}`,
    "  ; rate: 3.00%",
    "  ; day-count: act/365",
    "  ; compounding: simple",
    "  ; payout: maturity",
  ];
}

function termDeposit(extraTags: readonly string[]): readonly string[] {
  return [
    "account Assets:Deposits:Term",
    "  ; instrument: deposit",
    "  ; maturity: 2026-07-15",
    "  ; day-count: act/365",
    "  ; compounding: simple",
    "  ; payout: maturity",
    ...extraTags,
    "",
  ];
}

describe("instrumentsPlugin", () => {
  it("is named instruments and requires the account tree, balancing, lots, prices and commodities", () => {
    expect(instrumentsPlugin.name).toBe("instruments");
    expect(instrumentsPlugin.requires).toEqual([
      "accounts",
      "balancing",
      "lots",
      "prices",
      "commodities",
    ]);
  });

  it("declares its rules as warnings, because instruments never change balances", () => {
    expect(
      Object.entries(instrumentsPlugin.rules).map(([name, rule]) => [name, rule.severity]),
    ).toEqual([
      ["unknown-kind", "warning"],
      ["invalid-terms", "warning"],
      ["placement-after-maturity", "warning"],
      ["placement-before-rate", "warning"],
      ["bill-without-cost", "warning"],
      ["overdrawn", "warning"],
    ]);
  });
});

describe("instrumentsPlugin rules", () => {
  it("reports an unknown kind on the account directive's tag and reads no placements", async () => {
    const { diagnostics, placementAccounts } = await run(
      [
        "account Assets:Deposits:Term",
        "  ; instrument: annuity",
        "",
        "2026-01-15 Place",
        "  Assets:Deposits:Term  SGD 1,000.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["instruments/unknown-kind"]);
    expect(placementAccounts()).toEqual([]);
  });

  it("reports terms that cannot be read, such as a missing maturity", async () => {
    const { diagnostics, placementAccounts } = await run(
      [
        "account Assets:Deposits:Term",
        "  ; instrument: deposit",
        "  ; rate: 3.50%",
        "  ; day-count: act/365",
        "  ; compounding: simple",
        "  ; payout: maturity",
        "",
        "2026-01-15 Place",
        "  Assets:Deposits:Term  SGD 1,000.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["instruments/invalid-terms"]);
    expect(placementAccounts()).toEqual([]);
  });

  it("refuses a lot dated after maturity, on the posting that placed it", async () => {
    const source = [
      ...termDeposit(["  ; rate: 3.50%"]),
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-08-01 Place late",
      "  Assets:Deposits:Term  SGD 2,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const { diagnostics, placementAccounts } = await run(source);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "instruments/placement-after-maturity",
    ]);
    expect(textOf(source, diagnostics[0] as SpanIssue)).toContain("SGD 2,000.00");
    expect(diagnostics[0]?.message).toBe(
      'The SGD placed in "Assets:Deposits:Term" is dated 2026-08-01, after the account\'s maturity 2026-07-15, so it cannot earn anything. Date it on or before the maturity date, or place it in an account that matures later.',
    );
    expect(placementAccounts()).toEqual(["Assets:Deposits:Term 1"]);
  });

  it("accepts a lot dated on the maturity date, which earns nothing", async () => {
    const { diagnostics, report } = await run(
      [
        ...termDeposit(["  ; rate: 3.50%"]),
        "2026-07-15 Place on the day",
        "  Assets:Deposits:Term  SGD 1,000.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(report(["--now", "2026-07-15"])).toContain("SGD 1,000.00  SGD 0.00  SGD 1,000.00");
  });

  it("refuses a lot dated before the first dated rate", async () => {
    const source = [
      ...termDeposit(["  ; rate: 2026-03-01 2.00%"]),
      "2026-01-15 Place early",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const { diagnostics, placementAccounts } = await run(source);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "instruments/placement-before-rate",
    ]);
    expect(textOf(source, diagnostics[0] as SpanIssue)).toContain("SGD 1,000.00");
    expect(placementAccounts()).toEqual([]);
  });

  it("refuses a bill placed without a cost, or at a cost in another commodity", async () => {
    const source = [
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
    ].join("\n");
    const { diagnostics, placementAccounts } = await run(source);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "instruments/bill-without-cost",
      "instruments/bill-without-cost",
    ]);
    expect(diagnostics.map((diagnostic) => textOf(source, diagnostic))).toEqual([
      expect.stringContaining("10 TBILLA"),
      expect.stringContaining("USD 98.00"),
    ]);
    expect(diagnostics[0]?.message).toBe(
      'The TBILLA placed in "Assets:Bills:Six" on 2026-02-01 has no cost in SGD, so its discount cannot be worked out. Write the price paid in SGD, such as @ SGD 980.00.',
    );
    expect(placementAccounts()).toEqual(["Assets:Bills:Six 2"]);
  });

  it("gives a bill's cost example in a decimal comma journal's mark", async () => {
    const source = [
      "--decimal-comma",
      "account Assets:Bills:Six",
      "  ; instrument: bill",
      "  ; maturity: 2026-08-01",
      "  ; day-count: act/365",
      "  ; face: SGD 1.000,00",
      "",
      "2026-02-01 Receive without a cost",
      "  Assets:Bills:Six  10 TBILLA",
      "  Assets:Other  -10 TBILLA",
      "",
    ].join("\n");
    const { diagnostics } = await run(source);
    expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      'The TBILLA placed in "Assets:Bills:Six" on 2026-02-01 has no cost in SGD, so its discount cannot be worked out. Write the price paid in SGD, such as @ SGD 980,00.',
    ]);
  });

  it("refuses a withdrawal that takes more than the account held, on the withdrawing posting", async () => {
    const source = [
      ...termDeposit(["  ; rate: 3.50%"]),
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
      "2026-02-15 Withdraw too much",
      "  Assets:Deposits:Term  SGD -1,500.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const { diagnostics, placementAccounts } = await run(source);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["instruments/overdrawn"]);
    expect(textOf(source, diagnostics[0] as SpanIssue)).toContain("SGD -1,500.00");
    expect(diagnostics[0]?.message).toBe(
      'A withdrawal took more SGD out of "Assets:Deposits:Term" than the account held. Withdraw no more than the account holds, or place the missing amount in it first.',
    );
    expect(placementAccounts()).toEqual(["Assets:Deposits:Term 1"]);
  });
});

describe("instrumentsPlugin placements", () => {
  it("orders placements by maturity, then account in code-point order, then lot date", async () => {
    const { diagnostics, placementAccounts } = await run(
      [
        "account Assets:Deposits:Zeta",
        ...tags("2026-06-30"),
        "account Assets:Deposits:Alpha",
        ...tags("2026-06-30"),
        "account Assets:Deposits:alpha",
        ...tags("2026-06-30"),
        "account Assets:Deposits:Early",
        ...tags("2026-03-31"),
        "",
        "2026-02-01 Place later",
        "  Assets:Deposits:Alpha  SGD 100.00",
        "  Assets:Bank:Checking",
        "",
        "2026-01-01 Place Zeta",
        "  Assets:Deposits:Zeta  SGD 100.00",
        "  Assets:Bank:Checking",
        "",
        "2026-01-01 Place lowercase",
        "  Assets:Deposits:alpha  SGD 100.00",
        "  Assets:Bank:Checking",
        "",
        "2026-01-01 Place Alpha",
        "  Assets:Deposits:Alpha  SGD 100.00",
        "  Assets:Bank:Checking",
        "",
        "2026-01-01 Place Early",
        "  Assets:Deposits:Early  SGD 100.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(placementAccounts()).toEqual([
      "Assets:Deposits:Early 1",
      "Assets:Deposits:Alpha 1",
      "Assets:Deposits:Alpha 2",
      "Assets:Deposits:Zeta 1",
      "Assets:Deposits:alpha 1",
    ]);
  });
});

const dollarDeposit = [
  "account Assets:Deposits:Dollar",
  "  ; instrument: deposit",
  "  ; maturity: 2026-12-31",
  "  ; rate: 3.65%",
  "  ; day-count: act/365",
  "  ; compounding: simple",
  "  ; payout: maturity",
  "",
  "2026-01-01 Place dollars at a fixed rate",
  "  Assets:Deposits:Dollar  USD 1,000.00 {=SGD 1.30}",
  "  Assets:Bank:Checking  SGD -1,300.00",
  "",
  "P 2026-02-01 USD SGD 1.50",
  "",
];

describe("instruments report", () => {
  // Jan 15 to Apr 15 is 90 days: 10,000.00 x 0.035 x 90/365 = 6300/73 = 86.30.
  // Value is 10,086.30; at maturity, 181 days: 350 x 181/365 = 12670/73 = 173.56, so 10,173.56.
  it("shows the term deposit three months in", async () => {
    const { diagnostics, report } = await runFixture("term-deposit.journal");
    expect(diagnostics).toEqual([]);
    expect(report(["--now", "2026-04-15"])).toBe(
      [
        "Instruments as of 2026-04-15",
        "",
        "Open",
        "Matures     Account               Kind     Started         Principal    Accrued          Value    At maturity     Earned",
        "2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 10,000.00  SGD 86.30  SGD 10,086.30  SGD 10,173.56  SGD 86.30",
        "",
      ].join("\n"),
    );
  });

  // Feb 1 to May 1 is 89 days of the 181-day term: 10 x 20 x 89/181 = 17800/181 = 98.34 of the 200.00 discount.
  it("shows the treasury bill with its discount accreted so far", async () => {
    const { report } = await runFixture("treasury-bill.journal");
    expect(report(["--now", "2026-05-01"])).toBe(
      [
        "Instruments as of 2026-05-01",
        "",
        "Open",
        "Matures     Account           Kind  Started        Principal    Accrued         Value    At maturity     Earned",
        "2026-08-01  Assets:Bills:Six  bill  2026-02-01  SGD 9,800.00  SGD 98.34  SGD 9,898.34  SGD 10,000.00  SGD 98.34",
        "",
      ].join("\n"),
    );
  });

  it("moves a repaid placement to the closed section with what it earned", async () => {
    const { report } = await runFixture("treasury-bill.journal");
    expect(report(["--now", "2026-08-01"])).toBe(
      [
        "Instruments as of 2026-08-01",
        "",
        "Closed",
        "Closed      Account           Kind  Started         Earned",
        "2026-08-01  Assets:Bills:Six  bill  2026-02-01  SGD 200.00",
        "",
      ].join("\n"),
    );
  });

  it("shows the open section before the closed one, leaving out a section with nothing in it", async () => {
    const { report } = await run(
      [
        ...termDeposit(["  ; rate: 3.50%"]),
        "2026-01-15 Place",
        "  Assets:Deposits:Term  SGD 1,000.00",
        "  Assets:Bank:Checking",
        "",
        "2026-03-15 Withdraw",
        "  Assets:Deposits:Term  SGD -1,000.00",
        "  Assets:Bank:Checking",
        "",
        "2026-02-01 Place again",
        "  Assets:Deposits:Term  SGD 2,000.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    // Jan 15 to Mar 15 is 16 + 28 + 15 = 59 days: 1,000.00 x 0.035 x 59/365 = 5.66.
    // Feb 1 to Apr 1 is 28 + 31 = 59 days: 2,000.00 x 0.035 x 59/365 = 4130/365 = 11.32.
    // Feb 1 to Jul 15 is 164 days: 70 x 164/365 = 31.45, so 2,031.45 at maturity.
    expect(report(["--now", "2026-04-01"])).toBe(
      [
        "Instruments as of 2026-04-01",
        "",
        "Open",
        "Matures     Account               Kind     Started        Principal    Accrued         Value   At maturity     Earned",
        "2026-07-15  Assets:Deposits:Term  deposit  2026-02-01  SGD 2,000.00  SGD 11.32  SGD 2,011.32  SGD 2,031.45  SGD 11.32",
        "",
        "Closed",
        "Closed      Account               Kind     Started       Earned",
        "2026-03-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 5.66",
        "",
      ].join("\n"),
    );
  });

  it("says so when no placement has started", async () => {
    const { report } = await runFixture("term-deposit.journal");
    expect(report(["--now", "2026-01-14"])).toBe(
      "Instruments as of 2026-01-14\n\nNo placements to show.\n",
    );
  });

  it("limits the report to the accounts the patterns match", async () => {
    const { report } = await run(
      [
        ...termDeposit(["  ; rate: 3.50%"]),
        "account Assets:Bills:Six",
        "  ; instrument: bill",
        "  ; maturity: 2026-08-01",
        "  ; day-count: act/365",
        "  ; face: SGD 1,000.00",
        "",
        "2026-01-15 Place",
        "  Assets:Deposits:Term  SGD 10,000.00",
        "  Assets:Bank:Checking",
        "",
        "2026-02-01 Buy",
        "  Assets:Bills:Six  10 TBILLA @ SGD 980.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    const onlyBills = report(["--now", "2026-04-15", "--", "bills"]);
    expect(onlyBills).toContain("Assets:Bills:Six");
    expect(onlyBills).not.toContain("Assets:Deposits:Term");
    const both = report(["--now", "2026-04-15"]);
    expect(both).toContain("Assets:Bills:Six");
    expect(both).toContain("Assets:Deposits:Term");
  });

  it("values every figure at the price in force with -X, rounding only at the end", async () => {
    const { report } = await run(
      [
        ...termDeposit(["  ; rate: 3.50%"]),
        "2026-01-01 Opening",
        "  Assets:Bank:Checking  USD 100.00",
        "  Equity:Opening",
        "",
        "2026-01-15 Place",
        "  Assets:Deposits:Term  SGD 10,000.00",
        "  Assets:Bank:Checking  SGD -10,000.00",
        "",
        "P 2026-04-01 SGD USD 0.75",
        "",
      ].join("\n"),
    );
    // At 0.75 USD to the dollar: principal 7,500.00; accrued 6300/73 x 3/4 = 4725/73 = 64.73;
    // value 736300/73 x 3/4 = 552225/73 = 7,564.73; at maturity 742670/73 x 3/4 = 1114005/146 = 7,630.17.
    expect(report(["-X", "USD", "--now", "2026-04-15"])).toBe(
      [
        "Instruments as of 2026-04-15",
        "",
        "Open",
        "Matures     Account               Kind     Started       Principal    Accrued        Value  At maturity     Earned",
        "2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  USD 7500.00  USD 64.73  USD 7564.73  USD 7630.17  USD 64.73",
        "",
      ].join("\n"),
    );
  });

  it("values a fixated deposit at its fixed price under -V and -X, not at the latest price", async () => {
    const { diagnostics, report } = await run(dollarDeposit.join("\n"));
    expect(diagnostics).toEqual([]);
    // 2026-01-01 to 2026-03-02 is 60 days: 1,000.00 x 0.0001 x 60 = USD 6.00, which is SGD 7.80 at 1.30.
    // To maturity 2026-12-31 is 364 days: USD 36.40, so USD 1,036.40, which is SGD 1,347.32.
    const inDollars = [
      "Instruments as of 2026-03-02",
      "",
      "Open",
      "Matures     Account                 Kind     Started        Principal   Accrued         Value   At maturity    Earned",
      "2026-12-31  Assets:Deposits:Dollar  deposit  2026-01-01  USD 1,000.00  USD 6.00  USD 1,006.00  USD 1,036.40  USD 6.00",
      "",
    ].join("\n");
    const inSingapore = [
      "Instruments as of 2026-03-02",
      "",
      "Open",
      "Matures     Account                 Kind     Started        Principal   Accrued         Value   At maturity    Earned",
      "2026-12-31  Assets:Deposits:Dollar  deposit  2026-01-01  SGD 1,300.00  SGD 7.80  SGD 1,307.80  SGD 1,347.32  SGD 7.80",
      "",
    ].join("\n");
    expect(report(["--now", "2026-03-02"])).toBe(inDollars);
    expect(report(["-V", "--now", "2026-03-02"])).toBe(inSingapore);
    expect(report(["-X", "SGD", "--now", "2026-03-02"])).toBe(inSingapore);
    expect(report(["-X", "USD", "--now", "2026-03-02"])).toBe(inDollars);
  });

  it("asks for a date when --now is missing", async () => {
    const { report } = await runFixture("term-deposit.journal");
    expect(() => report([])).toThrow(ReportArgsError);
    expect(() => report([])).toThrow(
      'The instruments report needs the date to report at. Add --now with a date, such as "--now 2024-01-15".',
    );
    expect(() => report(["-V"])).toThrow(ReportArgsError);
  });

  it("refuses -B, because instruments report accrual and not weights", async () => {
    const { report } = await runFixture("term-deposit.journal");
    expect(() => report(["-B", "--now", "2026-04-15"])).toThrow(ReportArgsError);
    expect(() => report(["-B", "--now", "2026-04-15"])).toThrow(/"-B" does not apply/);
  });

  it("reports a bill whose 30/360 term is zero days long, earning the discount in full at maturity", async () => {
    const { diagnostics, report } = await run(
      [
        "account Assets:Bills:Short",
        "  ; instrument: bill",
        "  ; maturity: 2026-05-31",
        "  ; day-count: 30/360",
        "  ; face: SGD 1,000.00",
        "",
        "2026-05-30 Buy treasury bill",
        "  Assets:Bills:Short  1 TBILLA @ SGD 999.00",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(diagnostics).toEqual([]);
    expect(report(["--now", "2026-05-31"])).toContain(
      "2026-05-31  Assets:Bills:Short  bill  2026-05-30     SGD999     SGD1  SGD1000      SGD1000    SGD1",
    );
  });

  it("refuses a pattern that is not a regular expression", async () => {
    const { report } = await runFixture("term-deposit.journal");
    expect(() => report(["--now", "2026-04-15", "--", "("])).toThrow(AccountPatternError);
  });
});

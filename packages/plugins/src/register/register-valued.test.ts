import { createHost, parse } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { registerPlugin } from "./register.js";

const plugins = [
  commoditiesPlugin,
  balancingPlugin,
  accountsPlugin,
  journalReferencesTestPlugin(new Map([["contribution", "Equity:Contributions:Personal"]])),
  pricesPlugin,
  tagsPlugin,
  uuidPlugin,
  registerPlugin,
];

const host = createHost({ plugins });

const brokerage = [
  "2024-01-01 Opening",
  "  Assets:Brokerage  10 ACME",
  "  Assets:Bank:Checking  $1,000.00",
  "  Equity:Opening",
  "",
  "2024-02-01 Opening",
  "  Assets:Bank:Euro  100.00 EUR",
  "  Equity:Opening",
  "",
  "P 2024-01-15 ACME $20.00",
  "P 2024-03-01 ACME $25.00",
  "P 2024/03/01 12:00:00 EUR $1.10",
  "",
].join("\n");

const euros = [
  "2024-03-01 Buy",
  "  Assets:Bank:Euro  100.00 EUR",
  "  Equity:Opening",
  "",
  "2024-03-02 Later",
  "  Assets:Bank:Euro  10.00 EUR",
  "  Equity:Opening",
  "",
].join("\n");

function registerOf(text: string, args: readonly string[]): Promise<string> {
  return host.run(journalSetOf(parse(text))).then((result) => result.report("register", args).text);
}

// Expected text is the output of `ledger reg -y %Y-%m-%d --now 2025-01-01` 3.4.1 on the same
// journal with its <Revalued> rows, and the lines that continue them, removed.
describe("register at market value", () => {
  it("values each row at its date and the running total at that moment", async () => {
    expect(await registerOf(brokerage, ["--market", "--now", "2025-01-01", "Assets"])).toBe(
      [
        "2024-01-01 Opening              Assets:Brokerage            10 ACME      10 ACME",
        "                                Assets:Bank:Checking      $1,000.00    $1,000.00",
        "                                                                         10 ACME",
        "2024-02-01 Opening              Assets:Bank:Euro         100.00 EUR    $1,200.00",
        "                                                                      100.00 EUR",
        "",
      ].join("\n"),
    );
  });

  it("leaves rows unvalued when no price is dated yet and keeps the zero total", async () => {
    expect(await registerOf(brokerage, ["--exchange", "$", "--now", "2025-01-01"])).toBe(
      [
        "2024-01-01 Opening              Assets:Brokerage            10 ACME      10 ACME",
        "                                Assets:Bank:Checking      $1,000.00    $1,000.00",
        "                                                                         10 ACME",
        "                                Equity:Opening           $-1,000.00      10 ACME",
        "                                Equity:Opening             -10 ACME            0",
        "2024-02-01 Opening              Assets:Bank:Euro         100.00 EUR   100.00 EUR",
        "                                Equity:Opening          -100.00 EUR            0",
        "",
      ].join("\n"),
    );
  });

  it("values a row by a price dated before the posting", async () => {
    expect(
      await registerOf(`${brokerage}P 2023-12-01 ACME $5.00\n`, [
        "--market",
        "--now",
        "2025-01-01",
        "Assets",
      ]),
    ).toBe(
      [
        "2024-01-01 Opening              Assets:Brokerage             $50.00       $50.00",
        "                                Assets:Bank:Checking      $1,000.00    $1,050.00",
        "2024-02-01 Opening              Assets:Bank:Euro         100.00 EUR    $1,200.00",
        "                                                                      100.00 EUR",
        "",
      ].join("\n"),
    );
  });

  it("does not value a row by a price later on the same date", async () => {
    expect(
      await registerOf(`${euros}P 2024-03-01 12:00:00 EUR $1.10\n`, [
        "-V",
        "--now",
        "2025-01-01",
        "Assets",
      ]),
    ).toBe(
      [
        "2024-03-01 Buy                  Assets:Bank:Euro         100.00 EUR   100.00 EUR",
        "2024-03-02 Later                Assets:Bank:Euro                $11         $121",
        "",
      ].join("\n"),
    );
  });

  it("converts through an inverse price with -X", async () => {
    const inverse = `${euros}P 2024-03-01 $ 0.50 EUR\n`;
    expect(await registerOf(inverse, ["-X", "$", "--now", "2025-01-01", "Assets"])).toBe(
      [
        "2024-03-01 Buy                  Assets:Bank:Euro               $200         $200",
        "2024-03-02 Later                Assets:Bank:Euro                $20         $220",
        "",
      ].join("\n"),
    );
    expect(await registerOf(inverse, ["-V", "--now", "2025-01-01", "Assets"])).toBe(
      [
        "2024-03-01 Buy                  Assets:Bank:Euro         100.00 EUR   100.00 EUR",
        "2024-03-02 Later                Assets:Bank:Euro          10.00 EUR   110.00 EUR",
        "",
      ].join("\n"),
    );
  });

  it("reads prices from a price journal named in the frontmatter", async () => {
    const main = ['#ledgerlib option prices from ["market"]', euros].join("\n");
    const set = journalSetOf(
      new Map([
        ["main", parse(main)],
        ["market", parse("P 2024-03-01 EUR $1.10\n")],
      ]),
    );
    const result = await host.run(set);
    expect(result.report("register", ["-V", "--now", "2025-01-01", "Assets"]).text).toBe(
      [
        "2024-03-01 Buy                  Assets:Bank:Euro               $110         $110",
        "2024-03-02 Later                Assets:Bank:Euro                $11         $121",
        "",
      ].join("\n"),
    );
  });

  it("values resolved journal postings under their displayed name", async () => {
    const resolved = [
      "2024-03-01 Contribution",
      "  Assets:Shared:Household  100 EUR",
      "    ; link: contribution",
      "  Assets:Bank:Checking  -100 EUR",
      "",
      "P 2024-03-01 EUR $2",
      "",
    ].join("\n");
    expect(await registerOf(resolved, ["-V", "--now", "2025-01-01"])).toBe(
      [
        "2024-03-01 Contribution         ..:@:ibutions:Personal         $200         $200",
        "                                Assets:Bank:Checking          $-200            0",
        "",
      ].join("\n"),
    );
  });

  it("prints exactly the unvalued report when no valuation is asked for", async () => {
    expect(await registerOf(brokerage, ["Assets"])).toBe(
      [
        "2024-01-01 Opening              Assets:Brokerage            10 ACME      10 ACME",
        "                                Assets:Bank:Checking      $1,000.00    $1,000.00",
        "                                                                         10 ACME",
        "2024-02-01 Opening              Assets:Bank:Euro         100.00 EUR    $1,000.00",
        "                                                                         10 ACME",
        "                                                                      100.00 EUR",
        "",
      ].join("\n"),
    );
  });

  it("rejects market value without --now", async () => {
    await expect(registerOf(brokerage, ["-V"])).rejects.toThrow(ReportArgsError);
  });
});

// Expected text is the output of `ledger reg -y %Y-%m-%d --now 2025-01-01` 3.4.1 on the same journal.
describe("register at market value with fixated prices", () => {
  it("values a fixed currency leg at its fixed rate on its row", async () => {
    const source = [
      "2024-01-01 Opening",
      "  Assets:Cash:USD  USD 200.00 {=SGD 1.30}",
      "  Equity:Opening  SGD -260.00",
      "",
      "P 2024-06-01 USD SGD 1.40",
      "",
    ].join("\n");
    expect(await registerOf(source, ["-X", "SGD", "--now", "2025-01-01"])).toBe(
      [
        "2024-01-01 Opening              Assets:Cash:USD          SGD 260.00   SGD 260.00",
        "                                Equity:Opening          SGD -260.00            0",
        "",
      ].join("\n"),
    );
  });

  it("keeps the fixated part of a running total at its price and values the rest at market", async () => {
    const source = [
      "P 2024-01-01 ACME USD 25.00",
      "",
      "2024-01-02 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00}",
      "  Assets:Cash  USD -200.00",
      "",
      "2024-01-03 Buy",
      "  Assets:Brokerage  2 ACME",
      "  Assets:Cash  USD -50.00",
      "",
    ].join("\n");
    expect(await registerOf(source, ["-V", "--now", "2025-01-01", "Brokerage"])).toBe(
      [
        "2024-01-02 Buy                  Assets:Brokerage         USD 200.00   USD 200.00",
        "2024-01-03 Buy                  Assets:Brokerage          USD 50.00   USD 250.00",
        "",
      ].join("\n"),
    );
  });

  it("shows fixated and plain amounts of one commodity as a single running total without valuation", async () => {
    const source = [
      "2024-01-02 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00}",
      "  Assets:Cash  USD -200.00",
      "",
      "2024-01-03 Buy",
      "  Assets:Brokerage  2 ACME",
      "  Assets:Cash  USD -50.00",
      "",
    ].join("\n");
    expect(await registerOf(source, ["Brokerage"])).toBe(
      [
        "2024-01-02 Buy                  Assets:Brokerage            10 ACME      10 ACME",
        "2024-01-03 Buy                  Assets:Brokerage             2 ACME      12 ACME",
        "",
      ].join("\n"),
    );
  });
});

function journalOf(postingCount: number): string {
  return Array.from({ length: postingCount }, (_, index) => {
    const rate = `SGD ${1 + index / 100000}`;
    return [
      `2024-01-02 Buy ${index}`,
      `  Assets:Cash  USD 100.00 {=${rate}} @ ${rate}`,
      "  Equity:Opening",
      "",
    ].join("\n");
  })
    .concat(["P 2024-01-01 USD SGD 1.40", ""])
    .join("\n");
}

// Times one register run in CPU time, which leaves out the time the process waits for a core. Under
// load the wait is most of the wall-clock time and falls unevenly on two runs, so their wall-clock
// ratio swung from 1.4 to over 40; their CPU-time ratio stayed between 2 and 7.
async function timedRegister(
  source: string,
  args: readonly string[],
): Promise<{ readonly lines: number; readonly cpuTime: number }> {
  const started = process.cpuUsage();
  const text = await registerOf(source, args);
  const used = process.cpuUsage(started);
  return { lines: text.split("\n").length, cpuTime: used.user + used.system };
}

describe("register with many fixated prices", () => {
  const smallCount = 1500;
  const largeCount = 6000;
  // The work was quadratic in the postings. Four times the postings take about four times as long
  // when the work is linear and sixteen times when quadratic.
  const growthBound = 8;
  // Garbage collection and the odd stall only ever add time, so the fastest of a few runs of each
  // size is the closest to the work itself. Small and large runs alternate so both see the same load.
  const repeats = 5;

  it.each([
    ["plain", ["Cash"]],
    ["valued at market", ["-V", "--now", "2025-01-01", "Cash"]],
    ["valued in an exchange commodity", ["-X", "SGD", "--now", "2025-01-01", "Cash"]],
  ])(
    "lists %s rows in time that grows in step with the postings",
    async (_name, args) => {
      const small = journalOf(smallCount);
      const large = journalOf(largeCount);
      // A first run warms the engine so the small runs are not charged for compilation.
      await timedRegister(small, args);
      const smallTimes: number[] = [];
      const largeTimes: number[] = [];
      for (let run = 0; run < repeats; run += 1) {
        const smallRun = await timedRegister(small, args);
        const largeRun = await timedRegister(large, args);
        expect(smallRun.lines).toBe(smallCount + 1);
        expect(largeRun.lines).toBe(largeCount + 1);
        smallTimes.push(smallRun.cpuTime);
        largeTimes.push(largeRun.cpuTime);
      }
      expect(Math.min(...largeTimes) / Math.min(...smallTimes)).toBeLessThan(growthBound);
    },
    30_000,
  );
});

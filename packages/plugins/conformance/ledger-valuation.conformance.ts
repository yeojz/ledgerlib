import { describe, expect, it } from "vitest";
import {
  detectLedger,
  judgeLedgerRun,
  runCommand,
  runProcess,
} from "../../core/conformance/ledger-runner.js";
import {
  dropRevaluedRows,
  readLedgerValuationCommodities,
  valuationCases,
} from "./ledger-valuation.js";
import { hasOwnSettings, priceFixtureFileNames, valuedFixtures } from "./valued-fixtures.js";

const detection = detectLedger(runCommand);

const registerWithRevaluedRows = [
  "2024-01-02 Buy                  Assets:Brokerage            10 ACME      10 ACME",
  "2024-01-10 Commodities revalued <Revalued>                        0  $200.00",
  "                                                                      400.00 GBP",
  "2024-01-20 Buy more             Assets:Brokerage            $110.00      $330.00",
  "                                Equity:Opening             $-110.00  $220.00",
  "",
].join("\n");

describe("valuationCases", () => {
  it("lists cost first, then market valuation, then one exchange valuation per commodity", () => {
    expect(valuationCases(["$", "ACME"])).toEqual([
      { label: "-B", ourFlags: ["--basis"], ledgerFlags: ["-B"] },
      { label: "-V", ourFlags: ["--market"], ledgerFlags: ["-V"] },
      { label: "-X $", ourFlags: ["--exchange", "$"], ledgerFlags: ["-X", "$"] },
      { label: "-X ACME", ourFlags: ["--exchange", "ACME"], ledgerFlags: ["-X", "ACME"] },
    ]);
  });

  it("leaves out the null commodity of bare numbers", () => {
    expect(valuationCases(["", "ACME"]).map((valuation) => valuation.label)).toEqual([
      "-B",
      "-V",
      "-X ACME",
    ]);
  });
});

describe("dropRevaluedRows", () => {
  it("drops a revalued row and the total-only lines that follow it", () => {
    expect(dropRevaluedRows(registerWithRevaluedRows)).toBe(
      [
        "2024-01-02 Buy                  Assets:Brokerage            10 ACME      10 ACME",
        "2024-01-20 Buy more             Assets:Brokerage            $110.00      $330.00",
        "                                Equity:Opening             $-110.00  $220.00",
        "",
      ].join("\n"),
    );
  });

  it("keeps a posting row that follows a revalued row without a date", () => {
    const text = [
      "2024-01-10 Commodities revalued <Revalued>                        0  $200.00",
      "                                Equity:Opening             $-110.00  $220.00",
      "",
    ].join("\n");
    expect(dropRevaluedRows(text)).toBe(
      "                                Equity:Opening             $-110.00  $220.00\n",
    );
  });

  it("leaves a register without revalued rows as it is", () => {
    const text =
      "2024-01-02 Buy                  Assets:Brokerage            10 ACME      10 ACME\n";
    expect(dropRevaluedRows(text)).toBe(text);
  });

  it("fails on an adjustment row, which the comparison does not cover", () => {
    expect(() =>
      dropRevaluedRows(
        "                                <Adjustment>                  0.01 EUR    90.96 EUR\n",
      ),
    ).toThrow("<Adjustment>");
  });
});

describe("price fixtures", () => {
  it("are found", () => {
    expect(priceFixtureFileNames.length).toBeGreaterThan(0);
  });

  it("each name their own dates, so none is valued only at the default", () => {
    expect(priceFixtureFileNames.filter((name) => !hasOwnSettings(name))).toEqual([]);
  });
});

describe.skipIf(detection.status === "absent")("price fixtures against ledger", () => {
  const journalPaths = valuedFixtures.flatMap((fixture) => [
    fixture.journalPath,
    ...(fixture.priceJournalPath === undefined ? [] : [fixture.priceJournalPath]),
  ]);

  it.each(journalPaths)("are accepted by ledger: %s", (path) => {
    expect(judgeLedgerRun(runProcess, path)).toEqual({ outcome: "accepted" });
  });

  it("list the commodities of a price journal's prices beside the journal's own", () => {
    const fixture = valuedFixtures.find((candidate) => candidate.name === "price-journal");
    expect(fixture?.priceJournalPath).toBeDefined();
    expect(
      readLedgerValuationCommodities(
        runCommand,
        fixture?.journalPath ?? "",
        fixture?.priceJournalPath,
      ),
    ).toEqual(["$", "ACME", "EUR"]);
  });

  it("prints revalued rows in a filtered valued register, so dropping them is exercised", () => {
    const holdings = valuedFixtures.find((candidate) => candidate.name === "holdings.journal");
    const text = runCommand("ledger", [
      "-f",
      holdings?.journalPath ?? "",
      "--now",
      "2024-02-02",
      "reg",
      "-V",
      "Assets",
    ]);
    expect(text).toContain("<Revalued>");
  });
});

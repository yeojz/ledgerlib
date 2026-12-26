import { createHost, parse, type SpanIssue } from "@ledgerlib/core";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  instrumentsPlugin,
  journalReferencesPlugin,
  lotsPlugin,
  pricesPlugin,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
} from "@ledgerlib/plugins";
import { describe, expect, it } from "vitest";
import { expectRowsTile } from "../../core/test-support/tiling.js";
import { generateJournals } from "./generate-journals.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";

const transactionCount = 200;

function errorsOf(diagnostics: readonly SpanIssue[]): readonly SpanIssue[] {
  return diagnostics.filter(({ severity }) => severity === "error");
}

describe("generateJournals", () => {
  it("gives byte-identical journals for the same transactions and seed", () => {
    expect(generateJournals(transactionCount, 1)).toEqual(generateJournals(transactionCount, 1));
  });

  it("gives different journals for a different seed", () => {
    expect(generateJournals(transactionCount, 1).main).not.toBe(
      generateJournals(transactionCount, 2).main,
    );
  });

  it("writes exactly the requested number of transactions", () => {
    for (const requested of [100, 137, transactionCount, 1000]) {
      const { main } = generateJournals(requested, 3);
      expect(main.match(/^\d{4}-\d{2}-\d{2} /gm)).toHaveLength(requested);
    }
  });

  it("refuses a count too small to place the instruments", () => {
    expect(() => generateJournals(99, 1)).toThrow(RangeError);
  });

  it("names the price journal in frontmatter", () => {
    const { main } = generateJournals(transactionCount, 1);
    expect(main.startsWith('#ledgerlib option prices from ["market"]\n')).toBe(true);
  });

  it("holds only price lines in the price journal, sorted by date", () => {
    const lines = generateJournals(transactionCount, 1).prices.trimEnd().split("\n");
    for (const line of lines) {
      expect(line).toMatch(/^P \d{4}-\d{2}-\d{2} [A-Z]+ [A-Z]{3} \d+\.\d{4}$/);
    }
    const dates = lines.map((line) => line.split(" ")[1]);
    expect(dates).toEqual(dates.toSorted());
  });

  it("keeps every date before 2040", () => {
    const { main, prices } = generateJournals(100_000, 1);
    const dates = [
      ...main.matchAll(/^(\d{4})-\d{2}-\d{2} /gm),
      ...prices.matchAll(/^P (\d{4})-/gm),
    ];
    const latestYear = dates.reduce((latest, match) => Math.max(latest, Number(match[1])), 0);
    expect(latestYear).toBeLessThan(2040);
  });

  it("scales prices with the transaction count", () => {
    const small = generateJournals(1000, 1).prices.split("\n").length;
    const large = generateJournals(10_000, 1).prices.split("\n").length;
    expect(large - 1).toBe((small - 1) * 10);
  });

  it("round-trips through the parser", () => {
    const { main, prices } = generateJournals(transactionCount, 1);
    expectRowsTile(parse(main).tables, main);
    expectRowsTile(parse(prices).tables, prices);
  });

  it("runs on the host as a journal set with no error diagnostics", async () => {
    const { main, prices } = generateJournals(transactionCount, 1);
    const mainParse = parse(main);
    const pricesParse = parse(prices);
    expect(errorsOf(mainParse.diagnostics)).toEqual([]);
    expect(errorsOf(pricesParse.diagnostics)).toEqual([]);
    const host = createHost({
      plugins: [
        commoditiesPlugin,
        accountsPlugin,
        balancingPlugin,
        journalReferencesPlugin,
        pricesPlugin,
        balancePlugin,
        tagsPlugin,
        uuidPlugin,
        registerPlugin,
        lotsPlugin,
        instrumentsPlugin,
      ],
    });
    const result = await host.run(
      journalSetOf(
        new Map([
          ["main", mainParse],
          ["market", pricesParse],
        ]),
      ),
    );
    expect(errorsOf(result.diagnostics)).toEqual([]);
  });
});

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateHledgerShapeJournal, type LotDensity } from "./hledger-shape.js";

function shapeOf(journal: string) {
  const lines = journal.split("\n");
  return {
    lines,
    transactionHeads: lines.filter((line) => /^\d{4}-\d{2}-\d{2} /u.test(line)),
    postings: lines.filter((line) => line.startsWith("    ")),
    priceLines: lines.filter((line) => line.startsWith("P ")),
    declaredAccounts: lines
      .filter((line) => line.startsWith("account "))
      .map((line) => line.slice("account ".length)),
    declaredCommodities: lines
      .filter((line) => line.startsWith("commodity "))
      .map((line) => line.slice("commodity ".length)),
  };
}

const postingAccount = (posting: string): string => posting.trim().split("  ")[0] ?? "";

/** The distinct lots ledger makes of the @ costs: each costed commodity with its price and the transaction's date. */
function costLots(journal: string): number {
  const lots = new Set<string>();
  let date = "";
  for (const line of journal.split("\n")) {
    const head = /^(\d{4}-\d{2}-\d{2}) /u.exec(line);
    if (head !== null) {
      date = head[1] ?? "";
    }
    const cost = / ([A-Z]{3}) @ (\d+\.\d{2} [A-Z]{3})$/u.exec(line);
    if (cost !== null) {
      lots.add(`${cost[1] ?? ""} ${cost[2] ?? ""} ${date}`);
    }
  }
  return lots.size;
}

describe.each(["many", "few"] as const)(
  "generateHledgerShapeJournal with %s lots",
  (density: LotDensity) => {
    const journal = generateHledgerShapeJournal(1000, 7, density);
    const { transactionHeads, postings, priceLines, declaredAccounts, declaredCommodities } =
      shapeOf(journal);

    it("writes the requested transactions, each with two postings", () => {
      expect(transactionHeads).toHaveLength(1000);
      expect(postings).toHaveLength(2000);
    });

    it("declares 1,000 accounts of three short levels and posts only to them", () => {
      expect(new Set(declaredAccounts).size).toBe(1000);
      for (const account of declaredAccounts) {
        expect(account).toMatch(/^[A-Z]\d:[A-Z]\d:[A-Z]\d$/u);
      }
      const declared = new Set(declaredAccounts);
      expect(postings.every((posting) => declared.has(postingAccount(posting)))).toBe(true);
    });

    it("declares 26 commodities and uses no other", () => {
      expect(new Set(declaredCommodities).size).toBe(26);
      const declared = new Set(declaredCommodities);
      const used = [...journal.matchAll(/ ([A-Z]{3})\b/gu)].map((match) => match[1] ?? "");
      expect(used.every((commodity) => declared.has(commodity))).toBe(true);
    });

    it("gives about two thirds of the transactions an @ cost", () => {
      const costedCount = postings.filter((posting) => posting.includes(" @ ")).length;
      expect(costedCount / transactionHeads.length).toBeGreaterThan(0.6);
      expect(costedCount / transactionHeads.length).toBeLessThan(0.73);
    });

    it("writes one price directive per transaction", () => {
      expect(priceLines).toHaveLength(1000);
    });

    it("writes no lots, balance assertions or comments", () => {
      expect(journal).not.toMatch(/[{};=]/u);
    });

    it("balances every transaction exactly", () => {
      for (let index = 0; index < postings.length; index += 2) {
        const [first = "", second = ""] = [postings[index], postings[index + 1]];
        const cost = /  (\d+) [A-Z]{3} @ (\d+\.\d{2}) ([A-Z]{3})$/u.exec(first);
        const plain = /  (\d+) ([A-Z]{3})$/u.exec(first);
        const expected =
          cost === null
            ? `-${plain?.[1] ?? "?"} ${plain?.[2] ?? "?"}`
            : `-${((Number(cost[1]) * Math.round(Number(cost[2]) * 100)) / 100).toFixed(2)} ${cost[3] ?? "?"}`;
        expect(second.endsWith(`  ${expected}`)).toBe(true);
      }
    });

    it("writes the same journal for the same seed and another for another seed", () => {
      expect(generateHledgerShapeJournal(1000, 7, density)).toBe(journal);
      expect(generateHledgerShapeJournal(1000, 8, density)).not.toBe(journal);
    });

    it("keeps 1,000 accounts and 26 commodities at another size", () => {
      const small = generateHledgerShapeJournal(10, 7, density).split("\n");
      expect(small.filter((line) => line.startsWith("account "))).toHaveLength(1000);
      expect(small.filter((line) => line.startsWith("commodity "))).toHaveLength(26);
      expect(small.filter((line) => line.startsWith("P "))).toHaveLength(10);
    });
  },
);

function costed(journal: string): number {
  return shapeOf(journal).postings.filter((posting) => posting.includes(" @ ")).length;
}

describe("the lots of the hledger-shape journals", () => {
  it("makes nearly every @ cost a lot of its own with many lots", () => {
    const journal = generateHledgerShapeJournal(1000, 20240601, "many");
    expect(costLots(journal)).toBeGreaterThan(0.95 * costed(journal));
    expect(costLots(journal)).toBe(649);
  });

  it("draws every @ cost from 10 prices per commodity on one date with few lots", () => {
    expect(costLots(generateHledgerShapeJournal(1000, 20240601, "few"))).toBe(239);
    const journal = generateHledgerShapeJournal(100000, 20240601, "few");
    expect(costLots(journal)).toBeLessThanOrEqual(26 * 10);
    expect(new Set(shapeOf(journal).transactionHeads.map((head) => head.slice(0, 10))).size).toBe(
      1,
    );
  });
});

// The published findings were measured on these journals, so a change to the generator or its random sequence fails here.
function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("the published hledger-shape journals", () => {
  it("keeps the many-lots journal of 1,000 transactions", () => {
    expect(sha256(generateHledgerShapeJournal(1000, 20240601, "many"))).toBe(
      "3917d40278217eaddee282cf8491158825a3b93b723f59e43096aca62f90571b",
    );
  });

  it("keeps the few-lots journal of 1,000 transactions", () => {
    expect(sha256(generateHledgerShapeJournal(1000, 20240601, "few"))).toBe(
      "5d997243285dc6c0df98bc058fdd7de67b7bfd7701d9cf129498b22ea0948aa4",
    );
  });
});

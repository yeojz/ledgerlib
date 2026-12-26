import { createHost, parse, type SpanIssue } from "@ledgerlib/core";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  pricesPlugin,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
  journalReferencesPlugin,
  postingQuery,
  registerKey,
} from "@ledgerlib/plugins";
import { createAccountMatcher } from "@ledgerlib/plugins/internal";
import { describe, expect, it } from "vitest";
import { expectRowsTile } from "../../core/test-support/tiling.js";
import { createMemoryWorkload, type MemoryWorkloadName } from "./memory-workloads.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";

const names: readonly MemoryWorkloadName[] = ["mixed", "simple", "commodities"];

function transactionCount(source: string): number {
  return source.match(/^\d{4}-\d{2}-\d{2} /gm)?.length ?? 0;
}

function errorsOf(diagnostics: readonly SpanIssue[]): readonly SpanIssue[] {
  return diagnostics.filter(({ severity }) => severity === "error");
}

describe("createMemoryWorkload", () => {
  it("produces deterministic parser-round-trippable workloads with the requested transaction count", () => {
    for (const name of names) {
      const requested = name === "mixed" ? 100 : 12;
      const first = createMemoryWorkload(name, requested, 4);
      const second = createMemoryWorkload(name, requested, 4);

      expect(first).toEqual(second);
      expect(transactionCount(first.main)).toBe(requested);
      expectRowsTile(parse(first.main).tables, first.main);
      expectRowsTile(parse(first.prices).tables, first.prices);
    }
  });

  it("keeps the simple workload to two balanced postings in the declared USD commodity", async () => {
    const { main } = createMemoryWorkload("simple", 7);
    const parsed = parse(main);

    expect(errorsOf(parsed.diagnostics)).toEqual([]);
    expect(main.match(/^commodity USD$/gm) ?? []).toHaveLength(1);
    expect(main.match(/^    /gm) ?? []).toHaveLength(14);
    expect(main.match(/^\s+Assets:Bank:Checking\s+USD 1\.00$/gm) ?? []).toHaveLength(7);
    expect(main.match(/^\s+Equity:Opening\s+USD -1\.00$/gm) ?? []).toHaveLength(7);

    const host = createHost({
      plugins: [
        commoditiesPlugin,
        balancingPlugin,
        accountsPlugin,
        journalReferencesPlugin,
        pricesPlugin,
        tagsPlugin,
      ],
    });
    const result = await host.run(journalSetOf(parsed));
    expect(errorsOf(result.diagnostics)).toEqual([]);
  });

  it("accumulates balances across many invented commodities and renders host reports", async () => {
    const { main, prices } = createMemoryWorkload("commodities", 36, 12);
    const parsedMain = parse(main);
    const parsedPrices = parse(prices);
    const host = createHost({
      plugins: [
        commoditiesPlugin,
        balancingPlugin,
        accountsPlugin,
        journalReferencesPlugin,
        pricesPlugin,
        balancePlugin,
        tagsPlugin,
        uuidPlugin,
        registerPlugin,
      ],
    });
    const result = await host.run(
      journalSetOf(
        new Map([
          ["main", parsedMain],
          ["market", parsedPrices],
        ]),
      ),
    );

    expect(
      errorsOf([...parsedMain.diagnostics, ...parsedPrices.diagnostics, ...result.diagnostics]),
    ).toEqual([]);
    expect(main.match(/^commodity [A-Z]+$/gm) ?? []).toHaveLength(12);
    expect(result.report("balance", []).text).toContain("Assets:Commodity");
    const assetRows = result
      .use(registerKey)
      .postings(postingQuery({ accounts: createAccountMatcher(["Assets"]) }));
    const finalTotal = assetRows.at(-1)?.total ?? [];
    expect(finalTotal).toHaveLength(12);
    expect(finalTotal.every(({ quantity }) => quantity > 0n)).toBe(true);
    expect(result.report("register", []).text).toContain("COMMODITYA");
    expect(result.report("register", []).text.split("\n").length).toBeGreaterThan(36);
  });

  it("keeps the declared account count fixed as commodity count grows", () => {
    const one = createMemoryWorkload("commodities", 36, 1).main.match(/^account .+$/gm) ?? [];
    const many = createMemoryWorkload("commodities", 36, 12).main.match(/^account .+$/gm) ?? [];

    expect(many).toEqual(one);
  });

  it("rejects invalid transaction and commodity counts", () => {
    for (const count of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createMemoryWorkload("simple", count)).toThrow(RangeError);
    }
    expect(() => createMemoryWorkload("commodities", 4, 5)).toThrow(RangeError);
    expect(() => createMemoryWorkload("commodities", 4, 0)).toThrow(RangeError);
  });
});

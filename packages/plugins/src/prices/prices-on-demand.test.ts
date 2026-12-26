import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it, vi } from "vitest";
import type * as PriceTables from "./price-table.js";
import { priceTableKey } from "./price-table.js";
import type { PriceMoment } from "./price-table.js";
import { pricesPlugin } from "./prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

// Count the price tables the plugin builds.
const built = vi.hoisted(() => ({ tables: 0 }));

vi.mock("./price-table.js", async (importOriginal) => {
  const tables = await importOriginal<typeof PriceTables>();
  return {
    ...tables,
    createPriceTable: (...rest: Parameters<typeof tables.createPriceTable>) => {
      built.tables += 1;
      return tables.createPriceTable(...rest);
    },
  };
});

const source = [
  "P 2024-01-15 ACME $20.00",
  "",
  "2024-01-16 Example Broker",
  "    Assets:Brokerage  5 ACME @ EUR 18",
  "    Assets:Bank:Checking",
  "",
].join("\n");

async function run(text: string) {
  const set = journalSetOf(new Map([["main", parse(text)]]), "main");
  return createHost({ plugins: [pricesPlugin, tagsPlugin] }).run(set);
}

const moment = (day: number): PriceMoment => ({
  date: { year: 2024, month: 1, day },
  time: { hour: 0, minute: 0, second: 0 },
});

describe("the price table built on demand", () => {
  it("is not built by a run that reads no price", async () => {
    built.tables = 0;
    const result = await run(source);
    expect(result.diagnostics).toEqual([]);
    expect(built.tables).toBe(0);
  });

  it("is built once, on the first read, whichever member is read first", async () => {
    for (const first of ["commodities", "priceCommodities", "latest", "convert"] as const) {
      built.tables = 0;
      const table = (await run(source)).use(priceTableKey);
      expect(built.tables).toBe(0);
      if (first === "latest") {
        expect(table.latest("ACME", moment(16))?.price.commodity).toBe("EUR");
      } else if (first === "convert") {
        expect(table.convert({ numerator: 1n, denominator: 1n }, "ACME", "$", moment(15))).toEqual({
          numerator: 20n,
          denominator: 1n,
        });
      } else {
        expect([...table[first]].length).toBeGreaterThan(0);
      }
      expect(built.tables).toBe(1);
      expect([...table.commodities].toSorted()).toEqual(["$", "ACME", "EUR"]);
      expect([...table.priceCommodities].toSorted()).toEqual(["$", "EUR"]);
      expect(table.latest("ACME", moment(15))?.price.commodity).toBe("$");
      expect(built.tables).toBe(1);
    }
  });

  it("still refuses a self-priced P line in the run, before any read", async () => {
    built.tables = 0;
    const result = await run("P 2024-01-15 ACME 20 ACME\n");
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["prices/self-price"]);
    expect(built.tables).toBe(0);
  });
});

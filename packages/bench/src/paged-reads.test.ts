import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, builtinPlugins, createOrchestrator } from "@ledgerlib/orchestrator";
import type { Response, JournalInput, ReadOrchestrator } from "@ledgerlib/orchestrator";
import { createHost, parse } from "@ledgerlib/core";
import type { ReportRow, RunResult } from "@ledgerlib/core";
import { beforeAll, describe, expect, it } from "vitest";
import { generateJournals } from "./generate-journals.js";

const transactions = 100_000;
// Under the cap, and not a divisor of the row count, so the last page is a short one.
const pageSize = 9_973;

const journals: readonly [JournalInput, JournalInput] = [
  { name: "main", address: "main.journal" },
  { name: "market", address: "market.journal" },
];

type Paged = (page: { readonly offset?: number; readonly limit?: number }) => Promise<Response>;

/** Every page of `pageSize` rows from the first, then the last page asked for from the end. */
async function pagesOf(paged: Paged, rowCount: number) {
  const rows: ReportRow[] = [];
  let text = "";
  const counts = new Set<number | undefined>();
  for (let offset = 0; offset < rowCount; offset += pageSize) {
    const page = await paged({ offset, limit: pageSize });
    expect(page.ok).toBe(true);
    rows.push(...(page.rows ?? []));
    text += page.output ?? "";
    counts.add(page.rowCount);
  }
  return { rows, text, counts, last: await paged({ offset: -pageSize, limit: pageSize }) };
}

describe(`pages of ${transactions.toLocaleString("en")} transactions`, () => {
  let orchestrator: ReadOrchestrator;

  beforeAll(() => {
    const generated = generateJournals(transactions, 20240601);
    orchestrator = createOrchestrator({
      store: createMemoryStore({
        "main.journal": generated.main,
        "market.journal": generated.prices,
      }),
      config: builtinConfig,
      now: () => new Date(2030, 0, 1),
    });
  });

  it("join in order into the transactions listing, rows and text byte for byte", async () => {
    const whole = await orchestrator.transactions({ journals });
    const wholeRows = whole.rows ?? [];
    expect(wholeRows).toHaveLength(transactions);
    const pages = await pagesOf(
      (page) => orchestrator.transactions({ journals, ...page }),
      wholeRows.length,
    );
    expect(pages.counts).toEqual(new Set([transactions]));
    expect(pages.rows).toEqual(wholeRows);
    expect(pages.text).toBe(whole.output);
    expect(pages.last.rows).toEqual(wholeRows.slice(-pageSize));
  }, 120_000);

  it.each([[[] as string[]], [["Expenses"]]])(
    "join in order into print with patterns %j, rows and text byte for byte",
    async (patterns) => {
      const whole = await orchestrator.print({ journals, patterns });
      const wholeRows = whole.rows ?? [];
      expect(wholeRows.length).toBeGreaterThan(pageSize * 2);
      const pages = await pagesOf(
        (page) => orchestrator.print({ journals, patterns, ...page }),
        wholeRows.length,
      );
      expect(pages.counts).toEqual(new Set([wholeRows.length]));
      expect(pages.rows).toEqual(wholeRows);
      expect(pages.text).toBe(whole.output);
      expect(pages.last.rows).toEqual(wholeRows.slice(-pageSize));
    },
    120_000,
  );
});

describe(`register pages of ${transactions.toLocaleString("en")} transactions, over the run result`, () => {
  // The register is paged straight over one run, as the orchestrator does on a run result it keeps,
  // without reading the store again for every page.
  let run: RunResult;

  beforeAll(async () => {
    const generated = generateJournals(transactions, 20240601);
    run = await createHost({ plugins: [...builtinPlugins.values()] }).run({
      focus: "main",
      journals: new Map([
        ["main", parse(generated.main).tables],
        ["market", parse(generated.prices).tables],
      ]),
    });
  });

  it.each([
    ["plain", []],
    ["valued", ["-V", "--now", "2030-01-01"]],
    ["sorted by amount", ["--sort", "-amount"]],
    ["folded and sorted by amount", ["--depth", "1", "--sort", "amount"]],
    ["by month", ["--monthly"]],
  ] as const)(
    "join in order into the %s register, rows, text and running totals byte for byte",
    (_name, args) => {
      const whole = run.report("register", args);
      expect(whole.rows.length).toBeGreaterThan(pageSize);
      const rows: ReportRow[] = [];
      let text = "";
      for (let offset = 0; offset < whole.rows.length; offset += pageSize) {
        const page = run.report("register", args, { offset, limit: pageSize });
        expect(page.rowCount).toBe(whole.rows.length);
        rows.push(...page.rows);
        text += page.text;
      }
      expect(rows).toEqual(whole.rows);
      expect(text).toBe(whole.text);
      expect(run.report("register", args, { offset: -pageSize, limit: pageSize }).rows).toEqual(
        whole.rows.slice(-pageSize),
      );
    },
    240_000,
  );
});

describe(`lots pages of ${transactions.toLocaleString("en")} transactions, over the run result`, () => {
  // The lots report is paged straight over one run, as the orchestrator does on a run result it keeps.
  let run: RunResult;

  beforeAll(async () => {
    const generated = generateJournals(transactions, 20240601);
    run = await createHost({ plugins: [...builtinPlugins.values()] }).run({
      focus: "main",
      journals: new Map([
        ["main", parse(generated.main).tables],
        ["market", parse(generated.prices).tables],
      ]),
    });
  });

  it.each([
    ["whole", [], pageSize],
    ["first-in, first-out", ["Fifo"], 997],
  ] as const)(
    "join in order into the %s lots report, rows and text byte for byte",
    (_name, args, limit) => {
      const whole = run.report("lots", args);
      expect(whole.rows.length).toBeGreaterThan(limit);
      const rows: ReportRow[] = [];
      let text = "";
      for (let offset = 0; offset < whole.rows.length; offset += limit) {
        const page = run.report("lots", args, { offset, limit });
        expect(page.rowCount).toBe(whole.rows.length);
        rows.push(...page.rows);
        text += page.text;
      }
      expect(rows).toEqual(whole.rows);
      expect(text).toBe(whole.text);
      expect(run.report("lots", args, { offset: -1, limit: 1 }).rows).toEqual(whole.rows.slice(-1));
    },
    240_000,
  );
});

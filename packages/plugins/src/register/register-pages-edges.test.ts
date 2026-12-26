import { createHost, parse } from "@ledgerlib/core";
import type { ReportOutput, RunResult } from "@ledgerlib/core";
import { beforeAll, describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { registerPlugin } from "./register.js";
import { rowsBetweenCheckpoints } from "./register-pages.js";

const plugins = [
  commoditiesPlugin,
  balancingPlugin,
  accountsPlugin,
  unresolvedJournalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
  uuidPlugin,
  registerPlugin,
];

const runOf = (source: string): Promise<RunResult> =>
  createHost({ plugins }).run(journalSetOf(parse(source)));

/** The pages of `limit` rows from `offset` to the end, joined in order. */
function joined(
  run: RunResult,
  args: readonly string[],
  limit: number,
  offset = 0,
): {
  readonly rows: unknown[];
  readonly text: string;
  readonly rowCounts: Set<number | undefined>;
} {
  const rows: unknown[] = [];
  let text = "";
  const rowCounts = new Set<number | undefined>();
  for (let at = offset; ; at += limit) {
    const page = run.report("register", args, { offset: at, limit });
    rowCounts.add(page.rowCount);
    rows.push(...page.rows);
    text += page.text;
    if (page.rows.length < limit) {
      return { rows, text, rowCounts };
    }
  }
}

/**
 * An invented journal whose folded rows can show nothing and still count: at depth 1 each swap's
 * two lots cancel in quantity, so the register leaves its row out, yet the first swap's unfixed
 * lot is worth more once the price rises, so a valued running total after it carries what it adds.
 * One lot is priced in a commodity only its cost basis is measured in, shown in a default style.
 */
const hidden = `P 2024-01-01 ACME USD 10
P 2024-03-01 ACME USD 20

2024-01-05 Example Swap
    Assets:Brokerage:A  1 ACME @ USD 10
    Assets:Brokerage:B  -1 ACME {=USD 10}

2024-01-06 Example Swap Two
    ; uuid: 00000000-0000-4000-8000-000000000001
    Assets:Brokerage:A  1 ACME {=USD 10}
    Assets:Brokerage:B  -1 ACME {=USD 12}
    Equity:Opening  USD 2

2024-02-06 Example Buy
    Assets:Brokerage:C  2 ACME {GBP 5}
    Assets:Bank:Checking  USD -12

2024-04-06 Example Grocer
    Expenses:Food  USD 3
    Assets:Bank:Checking
`;

const hiddenShapes: readonly (readonly string[])[] = [
  ["--depth", "1"],
  ["--depth", "1", "-V", "--now", "2024-06-01"],
  ["--depth", "1", "--sort", "-date"],
  ["--depth", "1", "--monthly"],
  ["--depth", "1", "--monthly", "-V", "--now", "2024-06-01"],
];

/** The swaps' rows a register shows, as payee and account. */
function swapRows(output: ReportOutput): string[] {
  return output.rows
    .map((row) => `${String(row["payee"])}: ${String(row["account"])}`)
    .filter((row) => row.startsWith("Example Swap"));
}

describe("register pages with rows that show nothing", () => {
  let run: RunResult;
  beforeAll(async () => {
    run = await runOf(hidden);
  });

  it("leave out the swaps whose lots cancel, as the whole register does", () => {
    expect(swapRows(run.report("register", ["--depth", "1"]))).toStrictEqual([
      "Example Swap Two: Equity",
    ]);
    expect(
      swapRows(run.report("register", ["--depth", "1", "-V", "--now", "2024-06-01"])),
    ).toStrictEqual(["Example Swap Two: Assets", "Example Swap Two: Equity"]);
  });

  it.each(hiddenShapes)(
    "count only the rows shown and add the others to the running total %j",
    (...args) => {
      const whole = run.report("register", args);
      expect(whole.rows.length).toBeGreaterThan(1);
      for (const limit of [1, 2, 3]) {
        const pages = joined(run, args, limit);
        expect([...pages.rowCounts]).toStrictEqual([whole.rows.length]);
        expect(pages.rows).toStrictEqual(whole.rows);
        expect(pages.text).toBe(whole.text);
      }
    },
  );

  it("styles a page by the commodities of its own measure, whichever measure paged first", async () => {
    const fresh = await runOf(hidden);
    fresh.report("register", [], { offset: 0, limit: 1 });
    const basis = fresh.report("register", ["-B"], { offset: 0, limit: 100 });
    expect(basis.text).toBe(run.report("register", ["-B"]).text);
    expect(basis.text).toContain("GBP10");
  });
});

/** An invented journal of 400 transactions of three postings each, every one with a uuid, dated newest first. */
function threes(): string {
  const entries: string[] = [];
  for (let index = 0; index < 400; index += 1) {
    const date = new Date(Date.UTC(2024, 0, 1) + (399 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    entries.push(
      [
        `${date} Example Payee ${String(index)}`,
        `    ; uuid: 00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        `    Expenses:Food  USD ${String(index + 1)}`,
        "    Expenses:Transport  USD 1",
        "    Assets:Bank:Checking",
      ].join("\n"),
    );
  }
  return `${entries.join("\n\n")}\n`;
}

describe("register pages that start at a checkpoint within a transaction", () => {
  let run: RunResult;
  beforeAll(async () => {
    run = await runOf(threes());
  });

  // Row 1,000 is the second posting of a transaction, so the page that starts there leaves out its date and payee and keeps its uuid.
  it.each([[[]], [["--sort", "date"]]] as const)(
    "join at the checkpoint into the whole register %j",
    (args) => {
      const whole = run.report("register", args);
      expect(whole.rows.length).toBe(1_200);
      for (const limit of [rowsBetweenCheckpoints, rowsBetweenCheckpoints - 1]) {
        const pages = joined(run, args, limit);
        expect(pages.rows).toStrictEqual(whole.rows);
        expect(pages.text).toBe(whole.text);
      }
      const atCheckpoint = run.report("register", args, {
        offset: rowsBetweenCheckpoints,
        limit: 2,
      });
      expect(atCheckpoint.rows).toStrictEqual(
        whole.rows.slice(rowsBetweenCheckpoints, rowsBetweenCheckpoints + 2),
      );
      expect(atCheckpoint.text.startsWith(" ")).toBe(true);
    },
  );

  // Each starts within a transaction, and walks from the checkpoint after the first thousand rows, not from the start.
  it.each([
    [[], 1_003],
    [[], 1_100],
    [["--sort", "date"], 1_001],
    [["--sort", "date"], 1_100],
  ] as const)(
    "start past the first checkpoint and give the whole register's rows and lines %j from %i",
    (args, offset) => {
      const whole = run.report("register", args);
      const lines = whole.text.split("\n");
      const page = run.report("register", args, { offset, limit: 3 });
      expect(page.rows).toStrictEqual(whole.rows.slice(offset, offset + 3));
      expect(page.text).toBe(`${lines.slice(offset, offset + 3).join("\n")}\n`);
      expect(page.text.startsWith(" ")).toBe(true);
    },
  );
});

/**
 * The swaps journal many times over, so a valued register by account shows more than two
 * thousand rows and its checkpoints after the first come after rows that show nothing: each
 * first swap is worth nothing on its day, yet adds to the running total once the price rises.
 */
function manySwaps(): string {
  const [prices, ...entries] = hidden.split("\n\n");
  return `${[prices, ...Array.from({ length: 600 }, () => entries.join("\n\n").trimEnd())].join("\n\n")}\n`;
}

describe("register pages past checkpoints that follow rows that show nothing", () => {
  it.each([[["--depth", "1", "-V", "--now", "2024-06-01"]], [["--depth", "1"]]] as const)(
    "carry the running total of every row before them %j",
    async (args) => {
      const run = await runOf(manySwaps());
      const whole = run.report("register", args);
      expect(whole.rows.length).toBeGreaterThan(2 * rowsBetweenCheckpoints);
      for (const offset of [rowsBetweenCheckpoints + 1, 2 * rowsBetweenCheckpoints + 7]) {
        const page = run.report("register", args, { offset, limit: 5 });
        expect(page.rowCount).toBe(whole.rows.length);
        expect(page.rows).toStrictEqual(whole.rows.slice(offset, offset + 5));
      }
    },
  );
});

/** An invented journal whose months first appear out of order: March, then January, then February. */
const monthsOutOfOrder = `2024-03-05 Example Grocer
    Expenses:Food  USD 3
    Assets:Bank:Checking

2024-01-05 Example Cafe
    Expenses:Food  USD 2
    Assets:Bank:Checking

2024-03-20 Example Grocer
    Expenses:Food  USD 5
    Assets:Bank:Checking

2024-02-05 Example Rail
    Expenses:Transport  USD 4
    Assets:Bank:Checking
`;

describe("register pages by interval in a journal out of date order", () => {
  it.each([[["--monthly"]], [["--quarterly"]], [["--monthly", "--sort", "-amount"]]] as const)(
    "give the intervals in date order, whole and joined %j",
    async (args) => {
      const run = await runOf(monthsOutOfOrder);
      const whole = run.report("register", args);
      const begins = whole.rows.map((row) => String(row["begin"]));
      expect(begins).toStrictEqual(begins.toSorted());
      expect(new Set(begins).size).toBe(args[0] === "--quarterly" ? 1 : 3);
      for (const limit of [1, 2]) {
        const pages = joined(run, args, limit);
        expect(pages.rows).toStrictEqual(whole.rows);
        expect(pages.text).toBe(whole.text);
      }
    },
  );
});

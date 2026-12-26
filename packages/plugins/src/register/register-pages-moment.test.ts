import { createHost, parse } from "@ledgerlib/core";
import type { ReportOutput, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { registerPlugin } from "./register.js";
import { registerIndexKey, registerPagesKey } from "./register-pages.js";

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

const decimalsMax = 6;

/**
 * An invented journal of holdings bought over a year, with prices that rise every month and go on
 * rising after the last purchase, so a report valued at a moment would differ from one moment to
 * the next.
 */
function journal(): string {
  const entries: string[] = [];
  for (let month = 1; month <= 12; month += 1) {
    const date = `2024-${String(month).padStart(2, "0")}-10`;
    entries.push(
      `P ${date} ACME USD ${String(10 + month)}`,
      `P ${date} EUR USD 1.${String(month).padStart(2, "0")}`,
      [
        `${date} Example Broker`,
        "    Assets:Brokerage  2 ACME @ USD 10",
        "    Assets:Bank:Checking",
      ].join("\n"),
    );
  }
  entries.push("P 2025-03-01 ACME USD 40", "P 2025-03-01 EUR USD 1.50");
  return `${entries.join("\n\n")}\n`;
}

const runOf = (): Promise<RunResult> =>
  createHost({ plugins, decimalsMax }).run(journalSetOf(parse(journal())));

/** Every page of `limit` rows, joined in order. */
function joined(run: RunResult, args: readonly string[], limit: number): ReportOutput {
  const rows: ReportOutput["rows"][number][] = [];
  let text = "";
  for (let offset = 0; ; offset += limit) {
    const page = run.report("register", args, { offset, limit });
    rows.push(...page.rows);
    text += page.text;
    if (page.rows.length < limit) {
      return { rows, text };
    }
  }
}

/** Whether the run keeps an index for these words; asking counts as a use, as a page's would. */
function keeps(run: RunResult, args: readonly string[]): boolean {
  let built = false;
  run.use(registerPagesKey).indexFor(registerIndexKey(args, decimalsMax), () => {
    built = true;
    return { source: { positions: 0, rowsAt: () => [] }, rowCount: 0, checkpoints: [] };
  });
  return !built;
}

const valuations: readonly (readonly string[])[] = [
  ["-V"],
  ["-X", "EUR"],
  ["-V", "--monthly"],
  ["-X", "EUR", "--quarterly"],
];
const moments = ["2024-06-01", "2025-06-01 10:00:01"] as const;
const at = (valuation: readonly string[], now: string): readonly string[] => [
  ...valuation,
  "--now",
  now,
];

describe("a valued register's pages and the moment they are valued at", () => {
  // The register leaves the moment out of its index's name (registerIndexKey) because of this: were it to value at the moment, this fails.
  it.each(valuations)(
    "joined in order at either of two moments, are the whole register at the other %j",
    async (...valuation) => {
      const [first, second] = moments;
      const wholeAtFirst = (await runOf()).report("register", at(valuation, first));
      const wholeAtSecond = (await runOf()).report("register", at(valuation, second));
      expect(wholeAtFirst.rows.length).toBeGreaterThan(2);
      for (const limit of [1, 5]) {
        const pagesAtFirst = joined(await runOf(), at(valuation, first), limit);
        const pagesAtSecond = joined(await runOf(), at(valuation, second), limit);
        expect(pagesAtFirst.text).toBe(wholeAtSecond.text);
        expect(pagesAtFirst.rows).toStrictEqual(wholeAtSecond.rows);
        expect(pagesAtSecond.text).toBe(wholeAtFirst.text);
        expect(pagesAtSecond.rows).toStrictEqual(wholeAtFirst.rows);
      }
    },
  );

  it("read one index whatever moment each page names, and another for any other word", async () => {
    const run = await runOf();
    run.report("register", at(["-V"], "2024-06-01"), { offset: 0, limit: 5 });
    expect(keeps(run, at(["-V"], "2025-06-01 10:00:01"))).toBe(true);
    expect(keeps(run, ["-V"])).toBe(true);
    expect(keeps(run, at(["-X", "EUR"], "2024-06-01"))).toBe(false);
  });
});

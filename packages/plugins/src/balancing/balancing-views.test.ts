import type { Amount, ParseResult, PostingView, RunResult } from "@ledgerlib/core";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { balancedAmountsKey, balancingPlugin, filledAmountsKey } from "./balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { largeNumbers } from "../../test-support/balancing-cases.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(
  join(import.meta.dirname, "../../test-support/saved"),
  "balancing-views",
);

/*
 * The balancing plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference: every diagnostic,
 * every filled amount and the amounts and weights of every posting, asked by view.
 */

const host = createHost({ plugins: [commoditiesPlugin, balancingPlugin] });

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly postings: readonly (readonly [string, unknown])[];
};

const plain = (amounts: readonly Amount[] | undefined): unknown =>
  amounts?.map(({ quantity, scale, commodity }) => [String(quantity), scale, commodity]);

function postingViews(result: RunResult): PostingView[] {
  return result.use(journalTablesKey).transactions.flatMap((transaction) => transaction.postings);
}

async function outcomeOf(parsed: ParseResult): Promise<Outcome> {
  const result = await host.run(journalSetOf(parsed));
  const balanced = result.use(balancedAmountsKey);
  const postings: (readonly [string, unknown])[] = [];
  for (const view of postingViews(result)) {
    postings.push([
      `view ${String(view.start)}`,
      {
        amounts: plain(balanced.amountsOf(view)),
        weights: plain(balanced.weightsOf(view)),
        filled: plain(result.annotation(view, filledAmountsKey)),
      },
    ]);
  }
  return { diagnostics: result.diagnostics, postings };
}

async function expectSaved(source: string): Promise<void> {
  saved.expect(await outcomeOf(parse(source)));
}

describe("balancing over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s", async (path) => {
    await expectSaved(readFixture(path));
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it.each(largeNumbers)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it("answers through useIn for another journal of the set", async () => {
    // Both journals put an elided posting at the same offsets, so an answer looked up by
    // offset in the wrong journal would show.
    const main = parse(
      "2024-01-15 Example\n    Expenses:Food    10.00 USD\n    Assets:Bank:Checking\n",
    );
    const other = parse(
      "2024-01-15 Example\n    Expenses:Food    25.00 EUR\n    Assets:Bank:Checking\n",
    );
    const set = journalSetOf(
      new Map([
        ["main", main],
        ["other", other],
      ]),
    );
    const result = await host.run(set);
    const answers: unknown[] = [];
    for (const name of ["main", "other"] as const) {
      const balanced = result.useIn(name, balancedAmountsKey);
      const views = result
        .useIn(name, journalTablesKey)
        .transactions.flatMap((transaction) => transaction.postings);
      expect(views).toHaveLength(2);
      for (const view of views) {
        answers.push([
          name,
          view.start,
          plain(balanced.amountsOf(view)),
          plain(balanced.weightsOf(view)),
        ]);
      }
    }
    const otherViews = result
      .useIn("other", journalTablesKey)
      .transactions.flatMap((transaction) => transaction.postings);
    expect(plain(result.useIn("other", balancedAmountsKey).amountsOf(otherViews[1]!))).toEqual([
      ["-2500", 2, "EUR"],
    ]);
    saved.expect({ diagnostics: result.diagnostics, answers });
  });

  it("reaches every rule and the exact redo in its cases", async () => {
    const codes = new Set<string>();
    for (const [, source] of largeNumbers) {
      const result = await host.run(journalSetOf(parse(source)));
      for (const diagnostic of result.diagnostics) {
        codes.add(diagnostic.code);
      }
    }
    expect([...codes].toSorted()).toEqual(["balancing/unbalanced", "balancing/unfillable"]);
  });
});

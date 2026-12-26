import { createHost, parse } from "@ledgerlib/core";
import type { JournalTables, RunResult } from "@ledgerlib/core";
import { accountsPlugin } from "../src/accounts/accounts.js";
import { balancingPlugin } from "../src/balancing/balancing.js";
import { commoditiesPlugin } from "../src/commodities/commodities.js";
import { lotsKey, lotsPlugin } from "../src/lots/lots.js";
import type { Disposal, Lot } from "../src/lots/lots.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";

const host = createHost({
  plugins: [accountsPlugin, commoditiesPlugin, balancingPlugin, lotsPlugin],
});

export type LotsRun = {
  readonly tables: JournalTables;
  readonly result: RunResult;
  readonly openLots: readonly Lot[];
  readonly disposals: readonly Disposal[];
  readonly rules: readonly string[];
};

/** Parses `source` and runs the lots plugin over it. */
export async function runLots(source: string): Promise<LotsRun> {
  const parsed = parse(source);
  const { tables } = parsed;
  const result = await host.run(journalSetOf(parsed));
  const lots = result.use(lotsKey);
  return {
    tables,
    result,
    openLots: lots.openLots(),
    disposals: lots.disposals(),
    rules: result.diagnostics.map((diagnostic) => diagnostic.code),
  };
}

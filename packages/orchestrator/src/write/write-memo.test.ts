import { readIncludeLines, type IncludeLine } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "../config/builtin-plugins.js";
import { createConfiguredHost } from "../configured-host.js";
import { createIncludeLinesMemo } from "../include/include-lines-memo.js";
import { includeLimitsOf } from "../include/include-rules.js";
import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import { createOneAtATime } from "../one-at-a-time.js";
import { readJournals } from "../read-journals.js";
import { createRunResultCache } from "../run-result-cache.js";
import { createWriteMethods } from "./write-methods.js";

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";
const grocer =
  "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n";

const journals = [{ name: "household", address: "household.journal" }] as const;

function householdStore(): JournalStore {
  return createMemoryStore({
    "household.journal": `${opening}\ninclude parts/2024.journal\n`,
    "parts/2024.journal": grocer,
  });
}

/** The texts a read through the memo scans for include lines once an append to `store` has landed. */
async function scannedAfterAppend(store: JournalStore): Promise<readonly string[]> {
  const scanned: string[] = [];
  const memo = createIncludeLinesMemo((text): readonly IncludeLine[] => {
    scanned.push(text);
    return readIncludeLines(text);
  });
  const writes = createWriteMethods({
    store,
    hosted: createConfiguredHost(builtinConfig),
    run: {
      cache: createRunResultCache(),
      configSource: builtinConfig.source,
      oneAtATime: createOneAtATime(),
      decimalMark: ".",
    },
    newUuid: () => "00000000-0000-4000-8000-000000000001",
    limits: includeLimitsOf(undefined),
    includeLines: memo,
    writes: createOneAtATime(),
  });
  const written = await writes.appendTransaction({
    journals,
    transaction: {
      date: "2024-03-01",
      payee: "Example Cafe",
      postings: [
        { account: "Expenses:Food", amount: { quantity: "15.00", commodity: "SGD" } },
        { account: "Assets:Bank:Checking" },
      ],
    },
  });
  expect(written.written?.changed).toBe(true);
  scanned.length = 0;
  const run = memo.forRun();
  const read = await readJournals({
    store,
    inputs: journals,
    missingFocus: "refuse",
    limits: includeLimitsOf(undefined),
    includeLines: run,
  });
  run.finish();
  expect(read.ok).toBe(true);
  return scanned;
}

describe("a write and the include lines memo", () => {
  it("keeps the written part's include lines at its new version, so the next read scans no text", async () => {
    expect(await scannedAfterAppend(householdStore())).toEqual([]);
  });

  it("keeps them at the version a read gives, when the store's write answers another", async () => {
    const inner = householdStore();
    // A store whose write answers a tag of its own, while every read answers the text's version.
    const tagging: JournalStore = {
      ...inner,
      write: async (write) => {
        const { version } = await inner.write(write);
        return { version: `w-${version}` };
      },
    };
    expect(await scannedAfterAppend(tagging)).toEqual([]);
  });
});

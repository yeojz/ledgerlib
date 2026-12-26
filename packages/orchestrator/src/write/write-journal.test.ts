import { describe, expect, it } from "vitest";
import { builtinConfig } from "../config/builtin-plugins.js";
import { createConfiguredHost } from "../configured-host.js";
import { readIncludeLines } from "@ledgerlib/core";
import { createIncludeLinesMemo } from "../include/include-lines-memo.js";
import { includeLimitsOf } from "../include/include-rules.js";
import { createMemoryStore } from "@ledgerlib/store";
import { createOneAtATime } from "../one-at-a-time.js";
import { succeeded } from "../outcome.js";
import { createRunResultCache } from "../run-result-cache.js";
import type { WritePlan } from "./plans.js";
import { writeJournal } from "./write-journal.js";

// A plan whose text is not its part's text with the one edit it states must never reach the store.
describe("writeJournal", () => {
  it("checks a plan's edit before writing, and writes nothing when the text strays outside it", async () => {
    const text = "account Assets:Bank:Checking\n";
    const store = createMemoryStore({ "main.journal": text });
    const straying: WritePlan = () =>
      succeeded({
        kind: "change",
        reading: 0,
        text: "account Expenses:Food\n",
        edit: { start: text.length, end: text.length, inserted: "account Expenses:Food\n" },
        output: "account Expenses:Food",
        landing: { kind: "declaration", keyword: "account", name: "Expenses:Food" },
      });
    await expect(
      writeJournal({
        context: {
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
          includeLines: createIncludeLinesMemo(readIncludeLines),
          writes: createOneAtATime(),
        },
        write: {
          method: "declareAccount",
          journals: [{ name: "main", address: "main.journal" }],
          expectedVersion: undefined,
          part: undefined,
          fields: succeeded(undefined),
          requiredPlugins: [],
          plan: straying,
        },
      }),
    ).rejects.toThrow("A write's new text is not its part's text with the one edit it planned");
    expect((await store.read("main.journal")).text).toBe(text);
  });
});

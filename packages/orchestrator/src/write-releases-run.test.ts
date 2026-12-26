import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { defineService, definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";

// A full collection on demand, so the test sees whether anything still holds a run. The flag is
// set in this file's own worker, as vitest runs each test file in a process of its own, and only
// makes the gc function available; collection is otherwise unchanged.
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

const address = "main.journal";
const journal = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "account Income:Salary",
  "",
  "commodity USD",
  "",
  "2024-01-02 Example Employer",
  "    ; UUID: 11111111-1111-4111-8111-111111111111",
  "    Assets:Bank:Checking  1,000.00 USD",
  "    Income:Salary",
  "",
].join("\n");

type Marker = { readonly run: number };
const markerKey = defineService<Marker>("run-marker");

/**
 * A plugin that gives each run a marker held only by that run's services, and records, while
 * each later run is annotated, whether every earlier run's marker could still be reached.
 */
function createRunWatcher(): {
  readonly plugin: ReturnType<typeof definePlugin>;
  readonly earlierRunsAlive: number[][];
  readonly isAlive: (run: number) => boolean;
} {
  const markers: WeakRef<Marker>[] = [];
  const earlierRunsAlive: number[][] = [];
  const plugin = definePlugin({
    name: "run-watcher",
    annotate({ provide }) {
      if (markers.length > 0) {
        collect();
        earlierRunsAlive.push(
          markers.flatMap((marker, run) => (marker.deref() === undefined ? [] : [run])),
        );
      }
      const marker = { run: markers.length };
      markers.push(new WeakRef(marker));
      provide(markerKey, marker);
    },
  });
  return {
    plugin,
    earlierRunsAlive,
    isAlive: (run) => {
      collect();
      return markers[run]?.deref() !== undefined;
    },
  };
}

const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("a write's runs", () => {
  it("lets the cached run go before it runs the journals with the change", async () => {
    const watcher = createRunWatcher();
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ [address]: journal }),
      config: {
        source: { kind: "built-in" },
        config: { plugins: [...builtinConfig.config.plugins, watcher.plugin] },
      },
      now: () => new Date(2025, 0, 2),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const journals = [{ name: "main", address }] as const;
    expect((await orchestrator.validate({ journals })).ok).toBe(true);
    // A new WeakRef keeps its target until the task that made it ends, and the memory store answers
    // in microtasks, so each task boundary below lets a marker go once nothing else holds its run.
    await nextTask();
    // The cache holds the validate's run, so its marker is reachable: the check below can fail.
    expect(watcher.isAlive(0)).toBe(true);
    await nextTask();
    const response = await orchestrator.appendTransaction({
      journals,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25.00", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.ok).toBe(true);
    // The validate's run is the cached one the write plans on; the second run is the check of the change.
    expect(watcher.earlierRunsAlive).toEqual([[]]);
  });
});

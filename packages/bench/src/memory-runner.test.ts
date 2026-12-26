import { expect, it } from "vitest";
import { parseChildOutput, renderMemoryTable } from "./memory.js";

const childOutput = {
  stage: "rows",
  mode: "retained",
  durationMs: 12,
  memory: { heapUsed: 100, rss: 200, external: 30, arrayBuffers: 10, maxRSSBytes: 300 },
  metadata: {
    inputBytes: 400,
    transactions: 4,
    rows: 8,
    outputCharacters: null,
    outputBytes: null,
  },
  roots: { mainText: true, parsedJournal: true, runResult: true, rows: true },
  profilePath: null,
  snapshotPath: null,
  profileMetadata: null,
  topAllocationStacks: null,
};

it("worker output rejects a nonzero child exit", () => {
  expect(() => parseChildOutput("", 1, "failed", "node child")).toThrow(
    "Memory child exited with status 1",
  );
});

it("worker output rejects malformed result shapes", () => {
  expect(() => parseChildOutput(JSON.stringify({ stage: "rows" }), 0, "")).toThrow(
    "invalid result shape",
  );
});

it("worker output rejects stderr even after a successful child exit", () => {
  expect(() => parseChildOutput(JSON.stringify(childOutput), 0, "unexpected log")).toThrow(
    "wrote to stderr",
  );
});

it("readable table identifies the measurement mode and memory units", () => {
  const table = renderMemoryTable([
    {
      workload: "simple",
      transactions: 4,
      stage: "rows",
      mode: "retained",
      medianDurationMs: 12,
      medianMemory: childOutput.memory,
    },
  ]);
  expect(table).toContain("mode");
  expect(table).toContain("heap checkpoint MiB");
  expect(table).toContain("process max RSS MiB");
  expect(table).toContain("retained");
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JournalStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "./file-store.js";

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const grocer = (date: string): string =>
  `${date} Example Grocer\n    Expenses:Food  10.00 USD\n    Assets:Bank:Checking\n`;

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ledgerlib-include-lines-"));
  mkdirSync(join(root, "parts"));
  writeFileSync(join(root, "main.journal"), `${opening}\ninclude parts/a.journal\n`);
  writeFileSync(join(root, "parts", "a.journal"), grocer("2024-02-01"));
  writeFileSync(join(root, "parts", "b.journal"), grocer("2025-02-01"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the orchestrator's include lines over the file store", () => {
  it("keeps one entry for a journal named by two spellings, under the address the file store gives it", async () => {
    const files = createFileStore(root, [".journal"]);
    // Breaks the store contract on purpose, so only the kept entry can explain which lines are followed.
    const pinned: JournalStore = {
      ...files,
      read: async (address) => ({ ...(await files.read(address)), version: "pinned" }),
    };
    const orchestrator = createOrchestrator({
      store: pinned,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const dates = async (address: string): Promise<readonly string[]> =>
      ((await orchestrator.register({ journals: [{ name: "main", address }] })).rows ?? []).flatMap(
        (row) =>
          row.kind === "posting" && row.account === "Expenses:Food" ? [String(row.date)] : [],
      );
    expect(await dates("main.journal")).toEqual(["2024-02-01"]);
    writeFileSync(join(root, "main.journal"), `${opening}\ninclude parts/b.journal\n`);
    expect(await dates("./main.journal")).toEqual(["2024-02-01"]);
  });
});

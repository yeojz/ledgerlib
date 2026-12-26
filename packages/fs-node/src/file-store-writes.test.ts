import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { versionOfText } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator, type TransactionFields } from "@ledgerlib/orchestrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "./file-store.js";
import { requestIssuesOf } from "@ledgerlib/orchestrator/internal";

/*
 * Writes sent together through the orchestrator over the file store, as the MCP server serves calls. The
 * store takes one write to a journal at a time, so whatever the timing, a write that expected the
 * version another write moved is refused, and one that named no version lands after it.
 */

const journal = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "",
  "commodity USD",
  "",
].join("\n");

function spending(payee: string): TransactionFields {
  return {
    date: "2024-01-04",
    payee,
    postings: [
      { account: "Expenses:Food", amount: { quantity: "10", commodity: "USD" } },
      { account: "Assets:Bank:Checking" },
    ],
  };
}

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-writes-"));
  writeFileSync(join(folder, "main.journal"), journal);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function orchestratorOver() {
  let next = 0;
  return createOrchestrator({
    store: createFileStore(folder, [".journal"]),
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid: () => {
      next += 1;
      return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    },
  });
}

const journals = [{ name: "main", address: "main.journal" }] as const;

function textOf(address: string): string {
  return readFileSync(join(folder, address), "utf8");
}

describe("writes sent together through the orchestrator over the file store", () => {
  it("refuses the second of two writes that expected the same version, and loses neither", async () => {
    const orchestrator = orchestratorOver();
    const expectedVersion = versionOfText(journal);
    const answers = await Promise.all(
      ["Example Cafe", "Example Bakery"].map((payee) =>
        orchestrator.appendTransaction({ journals, expectedVersion, transaction: spending(payee) }),
      ),
    );
    expect(answers.map(({ ok }) => ok).toSorted()).toEqual([false, true]);
    const refused = answers.find(({ ok }) => !ok);
    expect(requestIssuesOf(refused?.diagnostics ?? []).map(({ code }) => code)).toEqual([
      "journal/moved",
    ]);
    const landed = answers.find(({ ok }) => ok);
    const text = readFileSync(join(folder, "main.journal"), "utf8");
    expect(landed?.written?.version).toBe(versionOfText(text));
  });

  it("lands both of two writes that named no version, one after the other", async () => {
    const orchestrator = orchestratorOver();
    const answers = await Promise.all(
      ["Example Cafe", "Example Bakery"].map((payee) =>
        orchestrator.appendTransaction({ journals, transaction: spending(payee) }),
      ),
    );
    expect(answers.map(({ ok }) => ok)).toEqual([true, true]);
    const text = readFileSync(join(folder, "main.journal"), "utf8");
    expect(text).toContain("Example Cafe");
    expect(text).toContain("Example Bakery");
  });
});

describe("writes sent together to a journal with parts over the file store", () => {
  const top = `${journal}\ninclude parts/*.journal\n`;
  const household = [{ name: "household", address: "household.journal" }] as const;
  const parts = ["parts/2024.journal", "parts/2025.journal"];

  beforeEach(() => {
    mkdirSync(join(folder, "parts"));
    writeFileSync(join(folder, "household.journal"), top);
    for (const part of parts) {
      writeFileSync(join(folder, part), "");
    }
  });

  it.each([
    { through: "one orchestrator", orchestrators: () => [orchestratorOver()] },
    {
      through: "two orchestrators, as two processes",
      orchestrators: () => [orchestratorOver(), orchestratorOver()],
    },
  ])(
    "lands appends to two parts of one journal, sent through $through",
    async ({ orchestrators }) => {
      const sent = orchestrators();
      const answers = await Promise.all(
        parts.map((part, index) =>
          (sent[index % sent.length] ?? orchestratorOver()).appendTransaction({
            journals: household,
            part,
            transaction: spending(`Example ${index}`),
          }),
        ),
      );
      expect(answers.map(({ ok, written }) => ({ ok, address: written?.address }))).toEqual(
        parts.map((address) => ({ ok: true, address })),
      );
      expect(textOf("parts/2024.journal")).toContain("Example 0");
      expect(textOf("parts/2025.journal")).toContain("Example 1");
      expect(textOf("household.journal")).toBe(top);
    },
  );

  it("lands two appends to one part from two orchestrators that named no version, one after the other", async () => {
    const answers = await Promise.all(
      ["Example Cafe", "Example Bakery"].map((payee) =>
        orchestratorOver().appendTransaction({
          journals: household,
          part: "parts/2024.journal",
          transaction: spending(payee),
        }),
      ),
    );
    expect(answers.map(({ ok }) => ok)).toEqual([true, true]);
    const text = textOf("parts/2024.journal");
    expect(text).toContain("Example Cafe");
    expect(text).toContain("Example Bakery");
  });

  it("refuses the second of two appends to one part from two orchestrators that expected the same version", async () => {
    const expectedVersion = versionOfText("");
    const answers = await Promise.all(
      ["Example Cafe", "Example Bakery"].map((payee) =>
        orchestratorOver().appendTransaction({
          journals: household,
          part: "parts/2024.journal",
          expectedVersion,
          transaction: spending(payee),
        }),
      ),
    );
    expect(answers.map(({ ok }) => ok).toSorted()).toEqual([false, true]);
    expect(requestIssuesOf(answers.find(({ ok }) => !ok)?.diagnostics ?? [])).toMatchObject([
      { code: "journal/moved", subject: "parts/2024.journal" },
    ]);
  });

  it("lands one uuid sent to two parts through one orchestrator once", async () => {
    const orchestrator = orchestratorOver();
    const uuid = "00000000-0000-4000-8000-000000000099";
    const answers = await Promise.all(
      parts.map((part) =>
        orchestrator.appendTransaction({
          journals: household,
          part,
          uuid,
          transaction: spending("Example"),
        }),
      ),
    );
    expect(answers.map(({ written }) => written)).toMatchObject([
      { address: "parts/2024.journal", changed: true },
      { address: "parts/2024.journal", changed: false },
    ]);
    expect(textOf("parts/2025.journal")).toBe("");
  });

  it("creates a part a wildcard would read, and refuses one in a folder that does not exist", async () => {
    const orchestrator = orchestratorOver();
    const created = await orchestrator.appendTransaction({
      journals: household,
      part: "parts/2026.journal",
      transaction: spending("Example"),
    });
    expect(created.written).toMatchObject({ address: "parts/2026.journal", changed: true });
    expect(textOf("parts/2026.journal")).toContain("Example");
    const refused = await orchestrator.appendTransaction({
      journals: household,
      part: "other/2026.journal",
      transaction: spending("Example"),
    });
    expect(requestIssuesOf(refused.diagnostics).map(({ code }) => code)).toEqual([
      "request/not-a-part",
    ]);
  });
});

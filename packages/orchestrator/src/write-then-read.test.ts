import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import type { Orchestrator, JournalInput, TransactionFields } from "./types.js";

// Once a write lands, its check run is the run of the journals as written, so the next read of
// them finds it in the run result cache; a key that cannot be given the written version
// stays a miss.

const uuid = "00000000-0000-4000-8000-000000000001";

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

function grocer(date: string): string {
  return `${date} Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n`;
}

const lunch: TransactionFields = {
  date: "2024-03-01",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "15.00", commodity: "SGD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const household: readonly [JournalInput] = [{ name: "household", address: "household.journal" }];

/** The address a store that also reads `./` before an address gives, its canonical spelling. */
function canonical(address: string): string {
  return address.startsWith("./") ? address.slice(2) : address;
}

/** An orchestrator over `store` whose config counts the runs it makes: one annotate per run of a set of one journal. */
function countingOrchestrator(store: JournalStore): {
  readonly orchestrator: Orchestrator;
  readonly runs: () => number;
} {
  let runs = 0;
  const counter = definePlugin({
    name: "run-counter",
    annotate() {
      runs += 1;
    },
  });
  const orchestrator = createOrchestrator({
    store,
    config: {
      source: { kind: "built-in" },
      config: { plugins: [...builtinConfig.config.plugins, counter] },
    },
    now: () => new Date(2025, 0, 2),
    newUuid: () => uuid,
  });
  return { orchestrator, runs: () => runs };
}

/** What an orchestrator that never saw the write answers for the journals now in `store`. */
async function freshBalance(store: JournalStore) {
  return countingOrchestrator(store).orchestrator.balance({ journals: household });
}

describe("the first read after a write", () => {
  it("is answered from the write's run after an append, as a fresh orchestrator answers it", async () => {
    const store = createMemoryStore({ "household.journal": `${opening}\n${grocer("2024-02-01")}` });
    const { orchestrator, runs } = countingOrchestrator(store);
    expect((await orchestrator.validate({ journals: household })).ok).toBe(true);
    const written = await orchestrator.appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(written.written?.changed).toBe(true);
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    expect(runs()).toBe(afterWrite);
    expect(balance).toEqual(await freshBalance(store));
    expect(balance.output).toContain("Expenses:Food");
  });

  it("is answered from the write's run after a declaration in a part, as a fresh orchestrator answers it", async () => {
    const store = createMemoryStore({
      "household.journal": `include accounts.journal\n\n${opening}`,
      "accounts.journal": "account Assets:Bank:Checking\naccount Equity:Opening\n",
    });
    const { orchestrator, runs } = countingOrchestrator(store);
    const written = await orchestrator.declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(written.written).toMatchObject({ address: "accounts.journal", changed: true });
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    expect(runs()).toBe(afterWrite);
    expect(balance).toEqual(await freshBalance(store));
  });

  it("is answered from the write's run when the request names the journal by another spelling", async () => {
    const inner = createMemoryStore({ "household.journal": `${opening}\n${grocer("2024-02-01")}` });
    // The store reads `./household.journal` as `household.journal`, its canonical address.
    const store: JournalStore = {
      ...inner,
      read: (address) => inner.read(canonical(address)),
      write: (write) => inner.write({ ...write, address: canonical(write.address) }),
    };
    const spelled: readonly [JournalInput] = [
      { name: "household", address: "./household.journal" },
    ];
    const { orchestrator, runs } = countingOrchestrator(store);
    const written = await orchestrator.appendTransaction({ journals: spelled, transaction: lunch });
    expect(written.written?.changed).toBe(true);
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: spelled });
    expect(runs()).toBe(afterWrite);
    expect(balance).toEqual(
      await countingOrchestrator(store).orchestrator.balance({ journals: spelled }),
    );
  });

  it("is answered from the write's run under the version a read gives, when the write answers another", async () => {
    const inner = createMemoryStore({ "household.journal": `${opening}\n${grocer("2024-02-01")}` });
    // A store whose write answers a tag of its own, while every read answers the text's version.
    const tagging: JournalStore = {
      ...inner,
      write: async (write) => {
        const { version } = await inner.write(write);
        return { version: `w-${version}` };
      },
    };
    const { orchestrator, runs } = countingOrchestrator(tagging);
    const written = await orchestrator.appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(written.written?.changed).toBe(true);
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    expect(runs()).toBe(afterWrite);
    expect(balance).toEqual(await freshBalance(tagging));
  });

  it("runs again when the store saves other text than the write sent, and answers what the store holds", async () => {
    const inner = createMemoryStore({ "household.journal": `${opening}\n${grocer("2024-02-01")}` });
    // A store that normalises what it is given, and answers with the version of what it saved.
    const normalising: JournalStore = {
      ...inner,
      write: (write) =>
        inner.write({ ...write, text: write.text.replace("15.00 SGD", "20.00 SGD") }),
    };
    const { orchestrator, runs } = countingOrchestrator(normalising);
    const written = await orchestrator.appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(written.written?.changed).toBe(true);
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    expect(runs()).toBe(afterWrite + 1);
    expect(balance).toEqual(await freshBalance(normalising));
    expect(balance.output).toContain("30.00 SGD");
  });

  it("runs again after a write that creates a part, and answers as a fresh orchestrator does", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/*.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const { orchestrator, runs } = countingOrchestrator(store);
    const written = await orchestrator.appendTransaction({
      journals: household,
      part: "parts/2025.journal",
      transaction: lunch,
    });
    expect(written.written).toMatchObject({ address: "parts/2025.journal", changed: true });
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    // The write read the new part as assumed present, which a read of the store does not.
    expect(runs()).toBe(afterWrite + 1);
    expect(balance).toEqual(await freshBalance(store));
    expect(balance.output).toContain("25.00 SGD");
  });

  it("runs again after a write that moves an include line, and answers as a fresh orchestrator does", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/2024.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const { orchestrator, runs } = countingOrchestrator(store);
    const written = await orchestrator.declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(written.written).toMatchObject({ address: "household.journal", changed: true });
    expect((await store.read("household.journal")).text).toMatch(
      /^account Expenses:Food\n[\s\S]*\ninclude parts\/2024\.journal\n$/,
    );
    const afterWrite = runs();
    const balance = await orchestrator.balance({ journals: household });
    // The declaration above it moved the include line, whose offset the run's key holds.
    expect(runs()).toBe(afterWrite + 1);
    expect(balance).toEqual(await freshBalance(store));
  });
});

import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore, versionOfText, type JournalStore } from "@ledgerlib/store";
import type { Orchestrator, Response, JournalInput, TransactionFields } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

/*
 * Two writes to one journal, interleaved on purpose. One orchestrator takes one whole write at a time, so
 * the other writer is a second orchestrator over the same journals, as another process would be: its write
 * can land between the first write's read and its own write. The store below makes that happen
 * every time, with no timer: the first write it is asked for waits until another whole write has
 * been answered.
 */

const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];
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

function newUuids(): () => string {
  let next = 1;
  return () => {
    const uuid = `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    next += 1;
    return uuid;
  };
}

/** A memory store whose first write waits for `between` to finish before it reaches the store. */
function interleavingStore(between: () => Promise<unknown>): {
  readonly store: JournalStore;
  /** The same journals with no waiting, for the other writer. */
  readonly plain: JournalStore;
  readonly textAt: () => Promise<string>;
} {
  const held = createMemoryStore({ [address]: journal });
  let interleaved = false;
  const store: JournalStore = {
    read: held.read,
    list: held.list,
    resolveInclude: held.resolveInclude,
    async write(write) {
      if (!interleaved) {
        interleaved = true;
        await between();
      }
      return held.write(write);
    },
  };
  return { store, plain: held, textAt: async () => (await held.read(address)).text };
}

function orchestratorOver(store: JournalStore): Orchestrator {
  return createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid: newUuids(),
  });
}

describe("two appends to one journal, the second landing inside the first", () => {
  it("lands both: the first reads the journal again and writes once more, keeping the second", async () => {
    const held: { other?: Orchestrator; second?: Response } = {};
    const { store, plain, textAt } = interleavingStore(async () => {
      if (held.other === undefined) {
        throw new Error("The other orchestrator is built before any write reaches the store");
      }
      held.second = await held.other.appendTransaction({
        journals: focus,
        transaction: spending("Example Bakery"),
      });
    });
    const orchestrator = orchestratorOver(store);
    held.other = orchestratorOver(plain);

    const first = await orchestrator.appendTransaction({
      journals: focus,
      transaction: spending("Example Cafe"),
    });

    const text = await textAt();
    expect(held.second?.ok).toBe(true);
    expect(first.ok).toBe(true);
    expect(requestIssuesOf(first.diagnostics)).toEqual([]);
    expect(text.indexOf("Example Bakery")).toBeGreaterThan(0);
    expect(text.indexOf("Example Cafe")).toBeGreaterThan(text.indexOf("Example Bakery"));
    expect(first.written).toEqual({ address, version: versionOfText(text), changed: true });
    // The answer lists the journal as the retry read it: with the second append already in it.
    expect(first.journals).toEqual([
      { name: "main", address, version: held.second?.written?.version },
    ]);
  });

  it("answers the first journal/moved, writing it nowhere, when it named the version it read", async () => {
    const held: { other?: Orchestrator; second?: Response } = {};
    const { store, plain, textAt } = interleavingStore(async () => {
      if (held.other === undefined) {
        throw new Error("The other orchestrator is built before any write reaches the store");
      }
      held.second = await held.other.appendTransaction({
        journals: focus,
        transaction: spending("Example Bakery"),
      });
    });
    const orchestrator = orchestratorOver(store);
    held.other = orchestratorOver(plain);

    const first = await orchestrator.appendTransaction({
      journals: focus,
      expectedVersion: versionOfText(journal),
      transaction: spending("Example Cafe"),
    });

    expect(held.second?.ok).toBe(true);
    expect(first.ok).toBe(false);
    expect(requestIssuesOf(first.diagnostics).map(({ code }) => code)).toEqual(["journal/moved"]);
    expect(first.journals).toEqual([
      { name: "main", address, version: held.second?.written?.version },
    ]);
    const text = await textAt();
    expect(text).toContain("Example Bakery");
    expect(text).not.toContain("Example Cafe");
  });
});

describe("two appends to one journal through one orchestrator", () => {
  it("takes them one whole write at a time, so the second reads what the first wrote", async () => {
    const plain = createMemoryStore({ [address]: journal });
    const versions: (string | null)[] = [];
    const store: JournalStore = {
      ...plain,
      write(write) {
        versions.push(write.expectedVersion);
        return plain.write(write);
      },
    };
    const orchestrator = orchestratorOver(store);
    const [first, second] = await Promise.all([
      orchestrator.appendTransaction({ journals: focus, transaction: spending("Example Cafe") }),
      orchestrator.appendTransaction({ journals: focus, transaction: spending("Example Bakery") }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    // Neither write was planned again: the second expected the version the first wrote.
    expect(versions).toEqual([versionOfText(journal), first.written?.version]);
    const { text } = await plain.read(address);
    expect(text.indexOf("Example Bakery")).toBeGreaterThan(text.indexOf("Example Cafe"));
  });
});

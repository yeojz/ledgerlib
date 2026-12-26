import { describe, expect, it } from "vitest";
import { isJournalStoreError, movedVersionMessage } from "./journal-store-error.js";
import { createMemoryStore, createMemoryStoreVersionedBy } from "./memory-store.js";
import { runStoreContract } from "./contract.js";
import { versionOfText } from "./version-of-text.js";

describe("createMemoryStore", () => {
  it("reads a journal's text with a version that changes when the text does", async () => {
    const first = await createMemoryStore({ "a.journal": "one\n" }).read("a.journal");
    const same = await createMemoryStore({ "a.journal": "one\n" }).read("a.journal");
    const changed = await createMemoryStore({ "a.journal": "two\n" }).read("a.journal");
    expect(first.text).toBe("one\n");
    expect(same.version).toBe(first.version);
    expect(changed.version).not.toBe(first.version);
  });

  it("rejects an address it does not hold", async () => {
    await expect(createMemoryStore({}).read("missing.journal")).rejects.toThrow(Error);
  });

  it("does not answer for names every object has", async () => {
    await expect(createMemoryStore({}).read("toString")).rejects.toThrow(Error);
  });

  it("lists its addresses in code-point order", async () => {
    const store = createMemoryStore({ "b.journal": "", "2026/a.journal": "", "B.journal": "" });
    await expect(store.list()).resolves.toEqual(["2026/a.journal", "B.journal", "b.journal"]);
  });

  it("refuses text holding a lone surrogate, as a store writing UTF-8 must", async () => {
    const store = createMemoryStore({ "a.journal": "one\n" });
    const { version } = await store.read("a.journal");
    const refused = store.write({
      address: "a.journal",
      text: ";\ud800\n",
      expectedVersion: version,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
    });
    await expect(refused).rejects.toThrow(
      "The text for a.journal holds a character that is not valid text, such as half of a surrogate pair, so it cannot be saved as UTF-8. Nothing was written.",
    );
    expect((await store.read("a.journal")).text).toBe("one\n");
  });

  it("lists nothing when it holds nothing", async () => {
    await expect(createMemoryStore({}).list()).resolves.toEqual([]);
  });

  it("rejects a missing address with a store error of code journal/missing", async () => {
    const refused = await createMemoryStore({})
      .read("missing.journal")
      .catch((error: unknown) => error);
    expect(isJournalStoreError(refused)).toBe(true);
    expect(refused).toMatchObject({ code: "journal/missing" });
  });

  it("gives a version of 32 hex characters, never the text itself", async () => {
    const text = "2024-01-02 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank\n";
    const { version } = await createMemoryStore({ "a.journal": text }).read("a.journal");
    expect(version).toMatch(/^[0-9a-f]{32}$/);
    expect(version).toBe(versionOfText(text));
  });

  describe("write", () => {
    it("creates a journal when none is expected, and later reads and lists see it", async () => {
      const store = createMemoryStore({});
      const written = await store.write({
        address: "new.journal",
        text: "one\n",
        expectedVersion: null,
      });
      expect(written.version).toBe(versionOfText("one\n"));
      await expect(store.read("new.journal")).resolves.toEqual({
        address: "new.journal",
        text: "one\n",
        version: written.version,
      });
      await expect(store.list()).resolves.toEqual(["new.journal"]);
    });

    it("refuses to create a journal that already exists", async () => {
      const store = createMemoryStore({ "a.journal": "one\n" });
      const refused = store.write({ address: "a.journal", text: "two\n", expectedVersion: null });
      await expect(refused).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/moved",
      });
      await expect(refused).rejects.toThrow(
        movedVersionMessage({ address: "a.journal", cause: "created" }),
      );
      await expect(store.read("a.journal")).resolves.toMatchObject({ text: "one\n" });
    });

    it("replaces a journal at the version that was read", async () => {
      const store = createMemoryStore({ "a.journal": "one\n" });
      const read = await store.read("a.journal");
      const written = await store.write({
        address: "a.journal",
        text: "two\n",
        expectedVersion: read.version,
      });
      expect(written.version).toBe(versionOfText("two\n"));
      await expect(store.read("a.journal")).resolves.toMatchObject({ text: "two\n" });
    });

    it("refuses a write at a version the journal has moved past", async () => {
      const store = createMemoryStore({ "a.journal": "two\n" });
      const refused = store.write({
        address: "a.journal",
        text: "three\n",
        expectedVersion: "one\n",
      });
      await expect(refused).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/moved",
      });
      await expect(refused).rejects.toThrow(
        movedVersionMessage({ address: "a.journal", cause: "changed" }),
      );
    });

    it("refuses a write at a version when the journal is missing", async () => {
      const refused = createMemoryStore({}).write({
        address: "a.journal",
        text: "x\n",
        expectedVersion: "one\n",
      });
      await expect(refused).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/moved",
      });
    });

    it("keeps its own copy of the journals it was given", async () => {
      const journals: Record<string, string> = { "a.journal": "one\n" };
      const store = createMemoryStore(journals);
      await store.write({
        address: "a.journal",
        text: "two\n",
        expectedVersion: versionOfText("one\n"),
      });
      expect(journals["a.journal"]).toBe("one\n");
    });
  });
});

describe("the memory store keeps the store contract", () => {
  it("passes every case of the shared contract", async () => {
    expect(
      await runStoreContract({ createStore: (journals) => createMemoryStore(journals) }),
    ).toEqual([]);
  });

  it("reads a prefix such as kv: as part of the first name", async () => {
    const store = createMemoryStore({ "kv:books/main": "", "kv:books/2024": "" });
    expect(await store.resolveInclude({ from: "kv:books/main", path: "2024" })).toEqual({
      kind: "parts",
      addresses: ["kv:books/2024"],
    });
  });

  it("refuses a path above the top of its addresses", async () => {
    const store = createMemoryStore({ main: "", "../outside": "" });
    expect(await store.resolveInclude({ from: "main", path: "../outside" })).toMatchObject({
      kind: "refused",
      reason: "not-allowed",
    });
  });

  it("gives a plain path naming the part holding it, for the orchestrator to find the cycle", async () => {
    const store = createMemoryStore({ "books/main.journal": "" });
    expect(
      await store.resolveInclude({ from: "books/main.journal", path: "main.journal" }),
    ).toEqual({
      kind: "parts",
      addresses: ["books/main.journal"],
    });
  });

  it("answers read with the address it holds the journal at", async () => {
    expect(await createMemoryStore({ "kv:household": "" }).read("kv:household")).toMatchObject({
      address: "kv:household",
    });
  });
});

function countingVersions(): { versionOf: (text: string) => string; versioned: string[] } {
  const versioned: string[] = [];
  return {
    versioned,
    versionOf: (text) => {
      versioned.push(text);
      return versionOfText(text);
    },
  };
}

describe("the memory store versions each text once", () => {
  it("gives a repeated read the version its first read computed", async () => {
    const { versionOf, versioned } = countingVersions();
    const store = createMemoryStoreVersionedBy({ journals: { "a.journal": "one\n" }, versionOf });
    const first = await store.read("a.journal");
    const again = await store.read("a.journal");
    expect(again.version).toBe(first.version);
    expect(versioned).toEqual(["one\n"]);
  });

  it("versions nothing until a journal is read or written", async () => {
    const { versionOf, versioned } = countingVersions();
    const store = createMemoryStoreVersionedBy({
      journals: { "a.journal": "one\n", "b.journal": "two\n" },
      versionOf,
    });
    await store.list();
    expect(versioned).toEqual([]);
  });

  it("versions a written text when it is written, and reads it back without versioning it again", async () => {
    const { versionOf, versioned } = countingVersions();
    const store = createMemoryStoreVersionedBy({ journals: { "a.journal": "one\n" }, versionOf });
    const { version } = await store.read("a.journal");
    const written = await store.write({
      address: "a.journal",
      text: "two\n",
      expectedVersion: version,
    });
    const read = await store.read("a.journal");
    expect(read).toEqual({ address: "a.journal", text: "two\n", version: written.version });
    expect(versioned).toEqual(["one\n", "two\n"]);
  });

  it("still refuses a write at the version a journal held before its last write", async () => {
    const store = createMemoryStore({ "a.journal": "one\n" });
    const { version: before } = await store.read("a.journal");
    await store.write({ address: "a.journal", text: "two\n", expectedVersion: before });
    await expect(
      store.write({ address: "a.journal", text: "three\n", expectedVersion: before }),
    ).rejects.toMatchObject({ code: "journal/moved" });
    expect((await store.read("a.journal")).text).toBe("two\n");
  });
});

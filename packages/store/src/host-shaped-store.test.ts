import { describe, expect, it } from "vitest";
import { memoryHost, storeOverHost, type StoreHost } from "../test-support/host-shaped-store.js";
import { runStoreContract } from "./contract.js";
import { isJournalStoreError, JournalStoreError } from "./journal-store-error.js";
import { versionOfText } from "./version-of-text.js";

const entry = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";

/** A host that records every argument it is given and every answer it gives. */
function recorded(host: StoreHost): { host: StoreHost; calls: string[] } {
  const calls: string[] = [];
  const wrap =
    (name: keyof StoreHost) =>
    (argument: string): string => {
      const answer = host[name](argument);
      calls.push(`${name} ${typeof argument} ${typeof answer}`);
      return answer;
    };
  return {
    host: {
      read: wrap("read"),
      list: wrap("list"),
      resolveInclude: wrap("resolveInclude"),
      write: wrap("write"),
    },
    calls,
  };
}

describe("a store a host gives through JSON text", () => {
  it("passes every case of the shared contract", async () => {
    expect(
      await runStoreContract({ createStore: (journals) => storeOverHost(memoryHost(journals)) }),
    ).toEqual([]);
  });

  it("hands the host text and takes text back on every call", async () => {
    const { host, calls } = recorded(memoryHost({ "books/main.journal": entry }));
    const store = storeOverHost(host);
    const { version } = await store.read("books/main.journal");
    await store.list();
    await store.resolveInclude({ from: "books/main.journal", path: "*.journal" });
    await store.write({
      address: "books/main.journal",
      text: `${entry}\n`,
      expectedVersion: version,
    });
    expect(calls).toEqual([
      "read string string",
      "list string string",
      "resolveInclude string string",
      "write string string",
    ]);
  });

  it("gives the version every store ledgerlib provides gives", async () => {
    const store = storeOverHost(memoryHost({ "books/main.journal": entry }));
    await expect(store.read("books/main.journal")).resolves.toEqual({
      address: "books/main.journal",
      text: entry,
      version: versionOfText(entry),
    });
  });

  it("rejects a host's refusal as a store refusal read by its shape, not an instance of the class", async () => {
    const store = storeOverHost(memoryHost({}));
    const rejection: unknown = await store.read("books/missing.journal").catch((error) => error);
    expect(isJournalStoreError(rejection)).toBe(true);
    expect(rejection).not.toBeInstanceOf(JournalStoreError);
    expect(rejection).toMatchObject({
      code: "journal/missing",
      message: "No journal at books/missing.journal.",
    });
  });

  it("rejects without a reason when the host throws or answers something that is not JSON", async () => {
    const broken: StoreHost = {
      ...memoryHost({}),
      read: () => {
        throw new Error("the host stopped");
      },
      list: () => "not json",
    };
    const store = storeOverHost(broken);
    const unread: unknown = await store.read("books/main.journal").catch((error) => error);
    const unlisted: unknown = await store.list().catch((error) => error);
    expect([isJournalStoreError(unread), isJournalStoreError(unlisted)]).toEqual([false, false]);
  });

  it("refuses text that is not valid UTF-8 before the host sees it, as a host outside JavaScript cannot decode it", async () => {
    const { host, calls } = recorded(memoryHost({}));
    const store = storeOverHost(host);
    await expect(
      store.write({ address: "books/main.journal", text: "\ud800", expectedVersion: null }),
    ).rejects.toMatchObject({ name: "JournalStoreError", code: "journal/unwritable" });
    expect(calls).toEqual([]);
  });

  it("refuses text that is not valid UTF-8 as journal/unwritable, and writes nothing", async () => {
    const store = storeOverHost(memoryHost({}));
    await expect(
      store.write({ address: "books/main.journal", text: "\ud800", expectedVersion: null }),
    ).rejects.toMatchObject({ code: "journal/unwritable" });
    await expect(store.list()).resolves.toEqual([]);
  });
});

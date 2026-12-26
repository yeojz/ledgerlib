import { describe, expect, it } from "vitest";
import {
  JournalStoreError,
  type IncludeRequest,
  type IncludeResolution,
  type JournalSource,
  type StoredJournal,
} from "@ledgerlib/store";
import { readingOnce } from "./read-once.js";

type CountedSource = {
  readonly source: JournalSource;
  readonly reads: () => readonly string[];
  readonly includes: () => readonly IncludeRequest[];
  readonly lists: () => number;
};

/** A source whose text at each address changes on every read, so a second read would show. */
function countedSource(): CountedSource {
  const reads: string[] = [];
  const includes: IncludeRequest[] = [];
  let lists = 0;
  return {
    source: {
      list: () => {
        lists += 1;
        return Promise.resolve([`listed-${lists}.journal`]);
      },
      read: (address) => {
        reads.push(address);
        if (address === "missing.journal") {
          return Promise.reject(new JournalStoreError("journal/missing", "No such journal."));
        }
        const text = `; read ${reads.length}\n`;
        return Promise.resolve<StoredJournal>({ address, text, version: `v${reads.length}` });
      },
      resolveInclude: (include) => {
        includes.push(include);
        return Promise.resolve<IncludeResolution>({
          kind: "parts",
          addresses: [`${include.path}-${includes.length}`],
        });
      },
    },
    reads: () => reads,
    includes: () => includes,
    lists: () => lists,
  };
}

describe("a store read once for a command", () => {
  it("reads each address once, and answers every later read with what that read gave", async () => {
    const counted = countedSource();
    const store = readingOnce(counted.source);
    const first = await store.read("a.journal");
    const again = await store.read("a.journal");
    const other = await store.read("b.journal");
    expect(again).toBe(first);
    expect(first).toEqual({ address: "a.journal", text: "; read 1\n", version: "v1" });
    expect(other.version).toBe("v2");
    expect(counted.reads()).toEqual(["a.journal", "b.journal"]);
  });

  it("refuses a later read of an address as the first read was refused", async () => {
    const counted = countedSource();
    const store = readingOnce(counted.source);
    await expect(store.read("missing.journal")).rejects.toThrow("No such journal.");
    await expect(store.read("missing.journal")).rejects.toThrow("No such journal.");
    expect(counted.reads()).toEqual(["missing.journal"]);
  });

  it("resolves each include line once, told apart by where it is, its path and the address it assumes", async () => {
    const counted = countedSource();
    const store = readingOnce(counted.source);
    const line = { from: "a.journal", path: "parts/*.journal" };
    const first = await store.resolveInclude(line);
    expect(await store.resolveInclude({ ...line })).toBe(first);
    await store.resolveInclude({ from: "b.journal", path: line.path });
    await store.resolveInclude({ from: line.from, path: "other.journal" });
    await store.resolveInclude({ ...line, assumePresent: "parts/new.journal" });
    expect(counted.includes()).toHaveLength(4);
  });

  it("lists the source each time, since a command that lists reads nothing it pages", async () => {
    const counted = countedSource();
    const store = readingOnce(counted.source);
    expect(await store.list()).toEqual(["listed-1.journal"]);
    expect(await store.list()).toEqual(["listed-2.journal"]);
    expect(counted.lists()).toBe(2);
  });
});

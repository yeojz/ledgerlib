import { describe, expect, it } from "vitest";
import { isJournalStoreError, JournalStoreError } from "./journal-store-error.js";
import { createMemoryStore } from "./memory-store.js";
import {
  runStoreContract,
  type StoreContractFailure,
  type StoreContractLayout,
} from "./contract.js";
import type { JournalSource, JournalStore } from "./types.js";
import { versionOfText } from "./version-of-text.js";

/**
 * A memory store whose version is a tag it gives on each write, as a remote store may, so writing the same text
 * twice gives two versions; a journal no write has touched has a tag of its own.
 */
function withFreshTags(journals: StoreContractLayout): JournalStore {
  const inner = createMemoryStore(journals);
  const tags = new Map<string, string>();
  let writes = 0;
  const tagOf = (address: string) => tags.get(address) ?? `untouched:${address}`;
  return {
    ...inner,
    read: async (address) => ({ ...(await inner.read(address)), version: tagOf(address) }),
    write: async ({ address, text, expectedVersion }) => {
      const held = await inner.read(address).catch(() => undefined);
      const atExpected =
        expectedVersion === null
          ? held === undefined
          : held !== undefined && tagOf(address) === expectedVersion;
      if (!atExpected) {
        throw new JournalStoreError(
          "journal/moved",
          `${address} is not at ${String(expectedVersion)}.`,
        );
      }
      await inner.write({ address, text, expectedVersion: held?.version ?? null });
      writes += 1;
      const tag = `write:${writes}`;
      tags.set(address, tag);
      return { version: tag };
    },
  };
}

/** Rethrows a store's refusal with a blank message, and any other rejection as it came. */
function silenced(error: unknown): never {
  throw isJournalStoreError(error) ? new JournalStoreError(error.code, " ") : error;
}

function failedCases(failures: readonly StoreContractFailure[]): readonly string[] {
  return failures.map((failure) => failure.case);
}

/** A memory store that answers `versionOf(text)` as each journal's version, checking a write against it. */
function withVersions({
  journals,
  versionOf,
}: {
  journals: StoreContractLayout;
  versionOf: (text: string) => string;
}): JournalStore {
  const inner = createMemoryStore(journals);
  return {
    ...inner,
    read: async (address) => {
      const read = await inner.read(address);
      return { ...read, version: versionOf(read.text) };
    },
    write: async ({ address, text, expectedVersion }) => {
      const held = await inner.read(address).catch(() => undefined);
      const matches = held !== undefined && expectedVersion === versionOf(held.text);
      await inner.write({
        address,
        text,
        expectedVersion: matches ? held.version : expectedVersion,
      });
      return { version: versionOf(text) };
    },
  };
}

// The runner itself: a store that breaks the contract is answered with the cases it fails.
describe("runStoreContract", () => {
  it("answers no failure for a store that keeps the contract", async () => {
    expect(
      await runStoreContract({ createStore: (journals) => createMemoryStore(journals) }),
    ).toEqual([]);
  });

  it("fails a store whose read answers another address than resolveInclude gave", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          read: async (address) => ({ ...(await inner.read(address)), address: `./${address}` }),
        };
      },
    });
    expect(failures.some(({ message }) => message.includes("read answered it as"))).toBe(true);
  });

  it("fails a store that resolves an include line to no part rather than refusing it", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          resolveInclude: async (include) => {
            const resolution = await inner.resolveInclude(include);
            return resolution.kind === "refused" && resolution.reason === "missing"
              ? { kind: "parts", addresses: [] }
              : resolution;
          },
        };
      },
    });
    expect(
      failures.some(({ message }) =>
        message.includes("a resolution names at least one part, or refuses the line"),
      ),
    ).toBe(true);
  });

  it("fails a store whose read refuses an address resolveInclude gave", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          read: (address) =>
            address.startsWith("parts/")
              ? Promise.reject(
                  new JournalStoreError("journal/missing", `No journal at ${address}.`),
                )
              : inner.read(address),
        };
      },
    });
    expect(failures.some(({ message }) => message.includes("read refused it"))).toBe(true);
  });

  it("fails a store whose read of an address where nothing is rejects without a code", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          read: (address) =>
            address in journals
              ? inner.read(address)
              : Promise.reject(new Error(`Nothing at ${address}.`)),
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "read refuses an address where nothing is as journal/missing",
    );
  });

  it("fails a store whose version changes on every read", async () => {
    let reads = 0;
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          read: async (address) => {
            reads += 1;
            return { ...(await inner.read(address)), version: String(reads) };
          },
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "read answers one version for a journal nothing has written",
    );
  });

  it("fails a store whose list is not in sorted order", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return { ...inner, list: async () => (await inner.list()).toReversed() };
      },
    });
    expect(failedCases(failures)).toContain(
      "list answers addresses in sorted order, each one that read reads",
    );
  });

  it("fails a store whose list names an address read refuses", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalSource => {
        const inner = createMemoryStore(journals);
        return { ...inner, list: async () => [...(await inner.list()), "~listed-only.journal"] };
      },
    });
    expect(failedCases(failures)).toContain(
      "list answers addresses in sorted order, each one that read reads",
    );
  });

  it("fails a store whose write answers a version read does not give", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: async (write) => ({ version: `${(await inner.write(write)).version}!` }),
        };
      },
    });
    expect(failedCases(failures)).toEqual(
      expect.arrayContaining([
        "write creates a journal where nothing is, at the version read then answers",
        "write at the version read replaces the text and answers the version read then answers",
      ]),
    );
  });

  it("fails a store whose write lands whatever the expected version", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: async ({ address, text }) => {
            let held: string | null = null;
            try {
              held = (await inner.read(address)).version;
            } catch {
              held = null;
            }
            return inner.write({ address, text, expectedVersion: held });
          },
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "write at a version that has moved is refused as journal/moved and changes nothing",
    );
  });

  it("fails a store whose write refuses a moved version without a code", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: (write) =>
            inner.write(write).catch(() => {
              throw new Error("The journal changed.");
            }),
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "write at a version that has moved is refused as journal/moved and changes nothing",
    );
  });

  it("fails a store whose version misses a change to the text", async () => {
    const failures = await runStoreContract({
      createStore: (journals) =>
        withVersions({ journals, versionOf: (text) => versionOfText(text.trimEnd()) }),
    });
    expect(failedCases(failures)).toEqual([
      "the version changes whenever a write changes the text",
    ]);
  });

  it("fails a store whose create replaces a journal already there", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: async (write) => {
            const held = await inner.read(write.address).catch(() => undefined);
            return inner.write({ ...write, expectedVersion: held?.version ?? null });
          },
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "write creating a journal where one is already there is refused as journal/moved and changes nothing",
    );
  });

  it("fails a store whose write at a version creates a journal where nothing is", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: async (write) => {
            const held = await inner.read(write.address).catch(() => undefined);
            return inner.write(held === undefined ? { ...write, expectedVersion: null } : write);
          },
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "write at a version where nothing is is refused as journal/moved and creates nothing",
    );
  });

  it("fails a store that refuses a write at a version where nothing is as journal/missing", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          write: async (write) => {
            const held = await inner.read(write.address).catch(() => undefined);
            if (held === undefined && write.expectedVersion !== null) {
              throw new JournalStoreError("journal/missing", `No journal at ${write.address}.`);
            }
            return inner.write(write);
          },
        };
      },
    });
    expect(failedCases(failures)).toContain(
      "write at a version where nothing is is refused as journal/moved and creates nothing",
    );
  });

  it("fails a store whose refusals carry an empty message", async () => {
    const failures = await runStoreContract({
      createStore: (journals): JournalStore => {
        const inner = createMemoryStore(journals);
        return {
          ...inner,
          read: (address) => inner.read(address).catch(silenced),
          write: (write) => inner.write(write).catch(silenced),
        };
      },
    });
    expect(failedCases(failures)).toEqual(
      expect.arrayContaining([
        "read refuses an address where nothing is as journal/missing",
        "write at a version that has moved is refused as journal/moved and changes nothing",
      ]),
    );
  });

  it("answers no failure for a store that gives a fresh tag on every write, identical text included", async () => {
    const failures = await runStoreContract({ createStore: (journals) => withFreshTags(journals) });
    expect(failures).toEqual([]);
  });
});

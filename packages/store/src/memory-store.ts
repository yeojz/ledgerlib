import {
  checkWellFormedText,
  JournalStoreError,
  movedVersionMessage,
} from "./journal-store-error.js";
import {
  includeTargetOf,
  isAssumableName,
  matchIncludeNames,
  type IncludeEntry,
} from "./include-names.js";
import type { IncludeRequest, IncludeResolution, JournalStore } from "./types.js";
import { versionOfText } from "./version-of-text.js";

/** A journal the memory store holds, with its version once something has asked for it. */
type Held = { readonly text: string; version: string | undefined };

/** The entries directly in `folder`, read from the addresses held as names joined by `/`, or undefined when no address is inside it. */
function entriesIn({
  held,
  folder,
}: {
  held: ReadonlyMap<string, Held>;
  folder: readonly string[];
}): readonly IncludeEntry[] | undefined {
  const entries: IncludeEntry[] = [];
  let found = folder.length === 0;
  for (const address of held.keys()) {
    const names = address.split("/");
    if (names.length <= folder.length || folder.some((name, index) => names[index] !== name)) {
      continue;
    }
    found = true;
    entries.push({
      name: names[folder.length] ?? "",
      kind: names.length === folder.length + 1 ? "file" : "folder",
    });
  }
  return found ? entries : undefined;
}

/**
 * The memory store's addresses are names joined by `/`: `.` and `..` fold lexically and a path above the top is refused.
 * A prefix such as `kv:` means nothing beyond being part of the first name.
 */
function resolveIn({
  held,
  include,
}: {
  held: ReadonlyMap<string, Held>;
  include: IncludeRequest;
}): IncludeResolution {
  const { from, path } = include;
  const target = includeTargetOf({ from, path });
  if (target.kind === "refused") {
    return target;
  }
  if (target.folder[0] === "..") {
    return {
      kind: "refused",
      reason: "not-allowed",
      message: `include ${path} leads above the top of this store's addresses.`,
    };
  }
  const entries = entriesIn({ held, folder: target.folder });
  if (entries === undefined) {
    return {
      kind: "refused",
      reason: "missing",
      message: `include ${path} names a folder that holds nothing.`,
    };
  }
  const assumed = assumedIn({ held, include, folder: target.folder, entries });
  const match = matchIncludeNames({
    target,
    entries: assumed === undefined ? entries : [...entries, { name: assumed, kind: "file" }],
  });
  if (match.kind === "refused") {
    return match;
  }
  const addresses = match.names
    .map((name) => [...target.folder, name].join("/"))
    .filter((address) => !target.isPattern || address !== from);
  if (addresses.length === 0) {
    return {
      kind: "refused",
      reason: "missing",
      message: `include ${path} matches no part but the one holding it.`,
    };
  }
  const assumedAddress = assumed === undefined ? undefined : [...target.folder, assumed].join("/");
  return assumedAddress !== undefined && addresses.includes(assumedAddress)
    ? { kind: "parts", addresses, assumed: assumedAddress }
    : { kind: "parts", addresses };
}

/** An address's names with `.` and `..` folded, or undefined for one above the top. */
function foldedNames(address: string): readonly string[] | undefined {
  const names: string[] = [];
  for (const name of address.split("/")) {
    if (name === "" || name === ".") {
      continue;
    }
    if (name === "..") {
      if (names.length === 0) {
        return undefined;
      }
      names.pop();
    } else {
      names.push(name);
    }
  }
  return names;
}

/** The name of the address the request assumes present, when it lies in `folder` and nothing of that name is there. */
function assumedIn({
  held,
  include,
  folder,
  entries,
}: {
  held: ReadonlyMap<string, Held>;
  include: IncludeRequest;
  folder: readonly string[];
  entries: readonly IncludeEntry[];
}): string | undefined {
  if (include.assumePresent === undefined) {
    return undefined;
  }
  const names = foldedNames(include.assumePresent);
  const name = names?.at(-1);
  if (
    names === undefined ||
    name === undefined ||
    names.length !== folder.length + 1 ||
    folder.some((each, index) => names[index] !== each) ||
    !isAssumableName(name) ||
    held.has(names.join("/")) ||
    entries.some((entry) => entry.name === name)
  ) {
    return undefined;
  }
  return name;
}

export function createMemoryStore(journals: Readonly<Record<string, string>>): JournalStore {
  return createMemoryStoreVersionedBy({ journals, versionOf: versionOfText });
}

function versionOfHeld({
  journal,
  versionOf,
}: {
  journal: Held;
  versionOf: (text: string) => string;
}): string {
  journal.version ??= versionOf(journal.text);
  return journal.version;
}

/** The memory store, versioning each text the first time it is read or compared, and a written text as it is written, so a repeated read never hashes again. */
export function createMemoryStoreVersionedBy({
  journals,
  versionOf,
}: {
  journals: Readonly<Record<string, string>>;
  versionOf: (text: string) => string;
}): JournalStore {
  const held = new Map<string, Held>(
    Object.entries(journals).map(([address, text]) => [address, { text, version: undefined }]),
  );
  return {
    read(address) {
      const journal = held.get(address);
      if (journal === undefined) {
        return Promise.reject(
          new JournalStoreError("journal/missing", `No journal at ${address}.`),
        );
      }
      return Promise.resolve({
        address,
        text: journal.text,
        version: versionOfHeld({ journal, versionOf }),
      });
    },
    write({ address, text, expectedVersion }) {
      try {
        checkWellFormedText({ address, text });
      } catch (error) {
        return Promise.reject(error);
      }
      // Compare and replace in one synchronous step, so nothing can write in between.
      const current = held.get(address);
      if (expectedVersion === null && current !== undefined) {
        return Promise.reject(
          new JournalStoreError(
            "journal/moved",
            movedVersionMessage({ address, cause: "created" }),
          ),
        );
      }
      if (
        expectedVersion !== null &&
        (current === undefined ||
          versionOfHeld({ journal: current, versionOf }) !== expectedVersion)
      ) {
        return Promise.reject(
          new JournalStoreError(
            "journal/moved",
            movedVersionMessage({ address, cause: "changed" }),
          ),
        );
      }
      const version = versionOf(text);
      held.set(address, { text, version });
      return Promise.resolve({ version });
    },
    list: () => Promise.resolve([...held.keys()].toSorted()),
    resolveInclude: (include) => Promise.resolve(resolveIn({ held, include })),
  };
}

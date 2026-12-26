// A journal store in the shape a host outside JavaScript gives one, such as a Rust or WebAssembly
// program that runs the orchestrator: four synchronous functions, each taking one JSON text and
// answering one, sharing no object, class or promise with the caller. `storeOverHost` is the
// JavaScript side that makes a `JournalStore` of them. `memoryHost` keeps journals in memory and
// answers in plain data rather than errors, as such a host would; for brevity it borrows the
// store's include grammar and versionOfText, so it proves the JSON boundary and the JavaScript
// side, not an include grammar written on the host's side.
import { checkWellFormedText } from "../src/journal-store-error.js";
import { includeTargetOf, isAssumableName, matchIncludeNames } from "../src/include-names.js";
import type { IncludeRequest, IncludeResolution, JournalStore } from "../src/types.js";
import { versionOfText } from "../src/version-of-text.js";

/**
 * What a host gives. Each function takes its argument as JSON (`null` for `list`) and answers
 * `{"ok": value}`, or `{"refused": {"code", "message"}}` when it can say why it did nothing.
 */
export type StoreHost = {
  readonly read: (argument: string) => string;
  readonly list: (argument: string) => string;
  readonly resolveInclude: (argument: string) => string;
  readonly write: (argument: string) => string;
};

type HostAnswer =
  | { readonly ok: unknown }
  | { readonly refused: { readonly code: string; readonly message: string } };

/** A refusal as a store's rejection, recognised by its shape, as a JournalStoreError from another copy of the class would be. */
function rejectionOf({ code, message }: { code: string; message: string }): Error {
  return Object.assign(new Error(message), { name: "JournalStoreError", code });
}

/** Calls a host function, so a host that throws or answers something unreadable rejects without a reason, as any failed call does. */
function call<T>(host: (argument: string) => string, argument: unknown): Promise<T> {
  let answer: HostAnswer;
  try {
    answer = JSON.parse(host(JSON.stringify(argument ?? null))) as HostAnswer;
  } catch (error) {
    return Promise.reject(error);
  }
  return "refused" in answer
    ? Promise.reject(rejectionOf(answer.refused))
    : Promise.resolve(answer.ok as T);
}

/**
 * The journal store a host gives, every call crossing as JSON text. A write's text is checked
 * first, so a host never receives half of a surrogate pair, which a host's own JSON reader, such as
 * Rust's, refuses to decode.
 */
export function storeOverHost(host: StoreHost): JournalStore {
  return {
    read: (address) => call(host.read, address),
    list: () => call(host.list, null),
    resolveInclude: (include) => call(host.resolveInclude, include),
    write: (write) => {
      try {
        checkWellFormedText(write);
      } catch (error) {
        return Promise.reject(error);
      }
      return call(host.write, write);
    },
  };
}

const ok = (value: unknown): string => JSON.stringify({ ok: value });
const refused = (code: string, message: string): string =>
  JSON.stringify({ refused: { code, message } });

/** The entries directly in a folder of addresses written as names joined by `/`, or undefined when nothing is in it. */
function entriesIn(
  held: ReadonlyMap<string, string>,
  folder: readonly string[],
): { name: string; kind: "file" | "folder" }[] | undefined {
  const entries: { name: string; kind: "file" | "folder" }[] = [];
  let found = folder.length === 0;
  for (const address of held.keys()) {
    const names = address.split("/");
    if (names.length > folder.length && folder.every((name, index) => names[index] === name)) {
      found = true;
      entries.push({
        name: names[folder.length] ?? "",
        kind: names.length === folder.length + 1 ? "file" : "folder",
      });
    }
  }
  return found ? entries : undefined;
}

/** The name `include.assumePresent` gives in `folder`, when it is one name below it, may be assumed and nothing is there. */
function assumedName(
  held: ReadonlyMap<string, string>,
  include: IncludeRequest,
  folder: readonly string[],
): string | undefined {
  if (include.assumePresent === undefined) {
    return undefined;
  }
  const names: string[] = [];
  for (const name of include.assumePresent.split("/")) {
    if (name === "..") {
      if (names.pop() === undefined) {
        return undefined;
      }
    } else if (name !== "" && name !== ".") {
      names.push(name);
    }
  }
  const name = names.at(-1);
  const inFolder =
    names.length === folder.length + 1 && folder.every((each, index) => names[index] === each);
  return name !== undefined && inFolder && isAssumableName(name) && !held.has(names.join("/"))
    ? name
    : undefined;
}

function resolveIn(held: ReadonlyMap<string, string>, include: IncludeRequest): IncludeResolution {
  const target = includeTargetOf({ from: include.from, path: include.path });
  if (target.kind === "refused") {
    return target;
  }
  const { path } = include;
  if (target.folder[0] === "..") {
    return {
      kind: "refused",
      reason: "not-allowed",
      message: `include ${path} leads above the top of this store's addresses.`,
    };
  }
  const entries = entriesIn(held, target.folder);
  if (entries === undefined) {
    return {
      kind: "refused",
      reason: "missing",
      message: `include ${path} names a folder that holds nothing.`,
    };
  }
  const assumed = assumedName(held, include, target.folder);
  if (assumed !== undefined && !entries.some((entry) => entry.name === assumed)) {
    entries.push({ name: assumed, kind: "file" });
  }
  const match = matchIncludeNames({ target, entries });
  if (match.kind === "refused") {
    return match;
  }
  const addresses = match.names
    .map((name) => [...target.folder, name].join("/"))
    .filter((address) => !target.isPattern || address !== include.from);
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

/** A host holding journals in memory by address, answering every call as JSON text. */
export function memoryHost(journals: Readonly<Record<string, string>>): StoreHost {
  const held = new Map(Object.entries(journals));
  return {
    read: (argument) => {
      const address = JSON.parse(argument) as string;
      const text = held.get(address);
      return text === undefined
        ? refused("journal/missing", `No journal at ${address}.`)
        : ok({ address, text, version: versionOfText(text) });
    },
    list: () => ok([...held.keys()].toSorted()),
    resolveInclude: (argument) => ok(resolveIn(held, JSON.parse(argument) as IncludeRequest)),
    write: (argument) => {
      const { address, text, expectedVersion } = JSON.parse(argument) as {
        address: string;
        text: string;
        expectedVersion: string | null;
      };
      if (!text.isWellFormed()) {
        return refused(
          "journal/unwritable",
          `The text for ${address} holds a character that is not valid text, such as half of a surrogate pair, so it cannot be saved as UTF-8. Nothing was written.`,
        );
      }
      const current = held.get(address);
      const version = current === undefined ? null : versionOfText(current);
      if (version !== expectedVersion) {
        return refused(
          "journal/moved",
          `${address} ${expectedVersion === null ? "was created" : "changed"} while this write was being made. Send the write again; it reads the journal afresh.`,
        );
      }
      held.set(address, text);
      return ok({ version: versionOfText(text) });
    },
  };
}

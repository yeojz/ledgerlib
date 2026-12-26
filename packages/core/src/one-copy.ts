// The copies of the core loaded in one realm. The host finds services and columns by
// the identity of their keys and tells tables and views apart with `instanceof`, so what one copy
// makes means nothing to another. Each copy lists itself, with its version, on the global as it
// loads, and brands what it makes with a symbol of its own: its tables and views through their
// prototypes, and each key and plugin it defines. No copy refuses to load; where one copy is handed
// what another made, it throws, naming both versions, and a host made while more than one copy is
// listed warns on every run. A realm with a global of its own, such as a worker thread or a vm
// context, lists its own copies.

declare const LEDGERLIB_BUILD_VERSION: string | undefined;

/** One loaded copy of the core: the version it was built as, and the brand of what it makes. */
export type CopyRecord = { readonly version: string; readonly brand: symbol };

/** The code of the error a copy throws when it is handed what another copy made. */
export const secondCopyCode = "core/second-copy";

/** The code of the warning a run gives while more than one copy is loaded. */
export const copiesLoadedCode = "core/copies-loaded";

const key = Symbol.for("ledgerlib.core");
const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";
const versionPattern = /^[\w.+-]{1,64}$/u;

/**
 * Adds `copy` to the list of copies on `scope`, making the list the first time, and gives the
 * list. A global that takes no new properties, or whose key holds something else, gets a list of
 * this copy alone, so no other copy is found there.
 */
export function registerCopy(scope: object, copy: CopyRecord): readonly CopyRecord[] {
  const held: unknown = Object.hasOwn(scope, key) ? Reflect.get(scope, key) : undefined;
  if (Array.isArray(held)) {
    held.push(copy);
    return held as readonly CopyRecord[];
  }
  const copies = [copy];
  return held === undefined && Reflect.defineProperty(scope, key, { value: copies })
    ? copies
    : [copy];
}

/** This copy of the core, built as the bundle's version, or "source" when run from its sources. */
export const thisCopy: CopyRecord = Object.freeze({
  version: typeof LEDGERLIB_BUILD_VERSION === "string" ? LEDGERLIB_BUILD_VERSION : "source",
  brand: Symbol("ledgerlib.core copy"),
});

/**
 * The version this copy of the core was built as, which a plugin package's range for
 * @ledgerlib/core is checked against, or "source" when it runs from its sources.
 */
export const coreVersion: string = thisCopy.version;

/** Every copy loaded in this realm, this one included, in the order they loaded. */
export const loadedCopies: readonly CopyRecord[] = registerCopy(globalThis, thisCopy);

/** Marks `value` as made by this copy, with a property no enumeration shows. */
export function brand<T extends object>(value: T): T {
  Object.defineProperty(value, thisCopy.brand, { value: true });
  return value;
}

/** A copy's version as a message may show it, or "an unknown version". */
function shownVersion(copy: CopyRecord): string {
  return typeof copy.version === "string" && versionPattern.test(copy.version)
    ? copy.version
    : "an unknown version";
}

function copiesError(message: string): Error {
  return Object.assign(new Error(message), { name: "CoreCopiesError", code: secondCopyCode });
}

/**
 * Throws if `value` was made by another of `copies` than `own`, naming both versions, as `what`
 * reaching this copy. Called where an identity test has already failed, so a value of this copy,
 * one no copy made and a plain value pass, and the caller's own message stays.
 */
export function refuseOtherCopy(
  value: unknown,
  what: string,
  copies: readonly CopyRecord[] = loadedCopies,
  own: CopyRecord = thisCopy,
): void {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) {
    return;
  }
  const maker = copies.find((copy) => copy !== own && copy.brand in value);
  if (maker === undefined) {
    return;
  }
  const mine = shownVersion(own);
  const theirs = shownVersion(maker);
  throw copiesError(
    mine === theirs
      ? `Two copies of @ledgerlib/core ${mine} are loaded, and ${what} made by one reached the other. ${advice}`
      : `Two copies of @ledgerlib/core are loaded, ${mine} and ${theirs}, and ${what} made by ${theirs} reached ${mine}. ${advice}`,
  );
}

/** "a", "a and b", "a, b and c". */
function inWords(words: readonly string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

/** The warning a run gives while `copies` holds more than one copy, or undefined while one. */
export function copiesLoadedMessage(
  copies: readonly CopyRecord[] = loadedCopies,
): string | undefined {
  if (copies.length < 2) {
    return undefined;
  }
  return `More than one copy of @ledgerlib/core is loaded: ${inWords(copies.map(shownVersion))}. A plugin, key, table or view made by one copy must not reach another: where it does, the run fails with ${secondCopyCode}. ${advice}`;
}

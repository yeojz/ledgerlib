import { isJournalStoreError, type JournalStoreErrorCode } from "./journal-store-error.js";
import type {
  IncludeRefusalReason,
  IncludeResolution,
  JournalSource,
  JournalStore,
} from "./types.js";

/**
 * The journals one case lays out, keyed by their place in the store's space as names joined by `/`, such as
 * `books/2024.journal`; a folder is any name that holds others. A store lays them out its own way.
 */
export type StoreContractLayout = Readonly<Record<string, string>>;

/** A case the contract checks, and why a store failed it. */
export type StoreContractFailure = {
  readonly case: string;
  readonly message: string;
};

export type StoreContractSubject = {
  /** Builds a store holding `journals`, whose space is the folder they are laid out in and everything below it. */
  readonly createStore: (journals: StoreContractLayout) => JournalSource | Promise<JournalSource>;
  /** The canonical address the store gives the journal at a place of the layout; the place itself unless a store says otherwise. */
  readonly addressOf?: (place: string) => string;
};

type Expected =
  | { readonly parts: readonly string[]; readonly assumed?: string }
  | { readonly refused: IncludeRefusalReason };

type IncludeCase = {
  readonly name: string;
  readonly journals: StoreContractLayout;
  readonly from: string;
  readonly path: string;
  /** A place of the layout, or one beside it, for `resolveInclude` to treat as present. */
  readonly assumePresent?: string;
  readonly expected: Expected;
};

const entry = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

function laidOut(...places: string[]): StoreContractLayout {
  return Object.fromEntries(places.map((place) => [place, entry]));
}

const secondEntry = entry.replace("100.00", "200.00");
const thirdEntry = entry.replace("100.00", "300.00");

/** Texts each written over the one before, each change the only one, so a version must notice it alone. */
const changedTexts: readonly { readonly change: string; readonly text: string }[] = [
  { change: "changes one digit", text: secondEntry },
  { change: "adds a line ending at the end", text: `${secondEntry}\n` },
  {
    change: "turns each line ending into a carriage return and line feed",
    text: `${secondEntry}\n`.replaceAll("\n", "\r\n"),
  },
  {
    change: "removes the last line ending",
    text: `${secondEntry}\n`.replaceAll("\n", "\r\n").slice(0, -2),
  },
  { change: "empties the journal", text: "" },
  { change: "writes the first text back", text: entry },
];

const yearFiles = laidOut("books/main.journal", "books/2024.journal", "books/2025.journal");

const includeCases: readonly IncludeCase[] = [
  {
    name: "a plain path beside the part holding the line",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2024.journal",
    expected: { parts: ["books/2024.journal"] },
  },
  {
    name: "a path into a folder below the part holding the line",
    journals: laidOut("main.journal", "parts/2024/01.journal"),
    from: "main.journal",
    path: "parts/2024/01.journal",
    expected: { parts: ["parts/2024/01.journal"] },
  },
  {
    name: "a path climbing with .. inside the space",
    journals: laidOut("books/2024/main.journal", "books/prices.journal"),
    from: "books/2024/main.journal",
    path: "../prices.journal",
    expected: { parts: ["books/prices.journal"] },
  },
  {
    name: "a path folding . , .. and repeated slashes",
    journals: laidOut("books/main.journal", "books/shared/prices.journal"),
    from: "books/main.journal",
    path: "./shared/../shared//prices.journal",
    expected: { parts: ["books/shared/prices.journal"] },
  },
  {
    name: "a name with spaces, quotes and a ; in it",
    journals: laidOut("main.journal", 'my "part" ; note.journal'),
    from: "main.journal",
    path: 'my "part" ; note.journal',
    expected: { parts: ['my "part" ; note.journal'] },
  },
  {
    name: "a wildcard's matches in byte order, capitals first and hidden names included",
    journals: laidOut(
      "main.journal",
      "parts/b.journal",
      "parts/Z.journal",
      "parts/.h.journal",
      "parts/_u.journal",
      "parts/a.journal",
      "parts/notes.txt",
    ),
    from: "main.journal",
    path: "parts/*.journal",
    expected: {
      parts: [
        "parts/.h.journal",
        "parts/Z.journal",
        "parts/_u.journal",
        "parts/a.journal",
        "parts/b.journal",
      ],
    },
  },
  {
    name: "a wildcard's matches in code point order beyond ASCII",
    journals: laidOut("main.journal", "p/𝔸.journal", "p/ﬀ.journal", "p/é.journal", "p/z.journal"),
    from: "main.journal",
    path: "p/*.journal",
    expected: { parts: ["p/z.journal", "p/é.journal", "p/ﬀ.journal", "p/𝔸.journal"] },
  },
  {
    name: "a wildcard skipping the part holding the line",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "a wildcard skipping the part holding the line spelled another way",
    journals: yearFiles,
    from: "books/main.journal",
    path: "../books/./*.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "a wildcard skipping a folder it matches",
    journals: laidOut("main.journal", "w/f.journal", "w/x.journal/inner.journal"),
    from: "main.journal",
    path: "w/*.journal",
    expected: { parts: ["w/f.journal"] },
  },
  {
    name: "sets, ranges and a negated set",
    journals: laidOut("main.journal", "p/a.journal", "p/b.journal", "p/c.journal"),
    from: "main.journal",
    path: "p/[^b].journal",
    expected: { parts: ["p/a.journal", "p/c.journal"] },
  },
  {
    name: "a ? matching one character",
    journals: laidOut("main.journal", "p/1.journal", "p/22.journal"),
    from: "main.journal",
    path: "p/?.journal",
    expected: { parts: ["p/1.journal"] },
  },
  {
    name: "a plain path naming nothing",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2023.journal",
    expected: { refused: "missing" },
  },
  {
    name: "a wildcard matching nothing",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.ledger",
    expected: { refused: "missing" },
  },
  {
    name: "a wildcard matching only the part holding the line",
    journals: laidOut("books/main.journal"),
    from: "books/main.journal",
    path: "*.journal",
    expected: { refused: "missing" },
  },
  {
    name: "a path into a folder that does not exist",
    journals: yearFiles,
    from: "books/main.journal",
    path: "missing/*.journal",
    expected: { refused: "missing" },
  },
  {
    name: "a plain path naming a folder",
    journals: laidOut("main.journal", "parts/a.journal"),
    from: "main.journal",
    path: "parts",
    expected: { refused: "folder" },
  },
  {
    name: "a path climbing above the space",
    journals: yearFiles,
    from: "books/main.journal",
    path: "../../outside.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a path climbing above the space into a folder that does not exist",
    journals: yearFiles,
    from: "books/main.journal",
    path: "../../nowhere/outside.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "an absolute path",
    journals: yearFiles,
    from: "books/main.journal",
    path: "/books/2024.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a path from a home folder",
    journals: yearFiles,
    from: "books/main.journal",
    path: "~/2024.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a backslash",
    journals: yearFiles,
    from: "books/main.journal",
    path: "books\\2024.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a backslash in a folder name",
    journals: laidOut("books/main.journal", "books/a\\b/2024.journal"),
    from: "books/main.journal",
    path: "a\\b/2024.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a wildcard in a folder name",
    journals: yearFiles,
    from: "books/main.journal",
    path: "../b*/2024.journal",
    expected: { refused: "not-allowed" },
  },
  ...[
    "2024+.journal",
    "(2024).journal",
    "^2024.journal",
    "[!2]024.journal",
    "[2024.journal",
    "[:digit:].journal",
    "[A-z]024.journal",
    "[0-a]024.journal",
    "[a-c-e]024.journal",
    "[[:digit:]]024.journal",
  ].map((path): IncludeCase => ({
    name: `a regular expression operator or a set ledger reads differently in ${path}`,
    journals: yearFiles,
    from: "books/main.journal",
    path,
    expected: { refused: "not-allowed" },
  })),
  {
    name: "a lone ], which ledger reads as itself",
    journals: laidOut("main.journal", "a].journal"),
    from: "main.journal",
    path: "a].journal",
    expected: { parts: ["a].journal"] },
  },
  {
    name: "a set of characters ledger also reads as themselves",
    journals: laidOut("main.journal", "p/+.journal", "p/$.journal", "p/a.journal"),
    from: "main.journal",
    path: "p/[+$].journal",
    expected: { parts: ["p/$.journal", "p/+.journal"] },
  },
  {
    name: "a wildcard matching a name with a control character",
    journals: laidOut("main.journal", "d/a\nb.journal", "d/c.journal"),
    from: "main.journal",
    path: "d/*.journal",
    expected: { refused: "not-allowed" },
  },
  {
    name: "an empty path",
    journals: yearFiles,
    from: "books/main.journal",
    path: "",
    expected: { refused: "not-allowed" },
  },
  {
    name: "a plain path ledger matches in another case",
    journals: laidOut("main.journal", "p/a.journal"),
    from: "main.journal",
    path: "p/A.journal",
    expected: { refused: "ambiguous" },
  },
  {
    name: "a wildcard ledger matches in another case",
    journals: laidOut("main.journal", "p/B.journal", "p/b.journal"),
    from: "main.journal",
    path: "p/b*.journal",
    expected: { refused: "ambiguous" },
  },
  {
    name: "a dot ledger reads as any character",
    journals: laidOut("main.journal", "p/up.journal", "p/upxjournal"),
    from: "main.journal",
    path: "p/up.journal",
    expected: { refused: "ambiguous" },
  },
  {
    name: "an address assumed present that already holds a journal changes nothing",
    journals: yearFiles,
    from: "books/main.journal",
    path: "20*.journal",
    assumePresent: "books/2024.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "a wildcard reads an address assumed present among its matches, in name order",
    journals: yearFiles,
    from: "books/main.journal",
    path: "20*.journal",
    assumePresent: "books/2024b.journal",
    expected: {
      parts: ["books/2024.journal", "books/2024b.journal", "books/2025.journal"],
      assumed: "books/2024b.journal",
    },
  },
  {
    name: "a plain path reads an address assumed present",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2026.journal",
    assumePresent: "books/2026.journal",
    expected: { parts: ["books/2026.journal"], assumed: "books/2026.journal" },
  },
  {
    name: "an address assumed present in another folder changes nothing",
    journals: yearFiles,
    from: "books/main.journal",
    path: "20*.journal",
    assumePresent: "other/2026.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "an address assumed present does not make its folder exist",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2026/*.journal",
    assumePresent: "books/2026/01.journal",
    expected: { refused: "missing" },
  },
  {
    name: "an address assumed present whose name holds a backslash, a\\b.journal, is not present",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    assumePresent: "books/a\\b.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "an address assumed present whose name holds a backslash, ..\\x.journal, is not present",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    assumePresent: "books/..\\x.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "an address assumed present whose name holds a backslash, C:\\x.journal, is not present",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    assumePresent: "books/C:\\x.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "an address assumed present whose name holds a control character is not present",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    assumePresent: "books/a\u0007b.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "an address assumed present in a second spelling with ./",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2026.journal",
    assumePresent: "./books/2026.journal",
    expected: { parts: ["books/2026.journal"], assumed: "books/2026.journal" },
  },
  {
    name: "an address assumed present in a second spelling with ..",
    journals: yearFiles,
    from: "books/main.journal",
    path: "2026.journal",
    assumePresent: "books/../books/2026.journal",
    expected: { parts: ["books/2026.journal"], assumed: "books/2026.journal" },
  },
  {
    name: "an address assumed present that is the part holding the line changes nothing",
    journals: yearFiles,
    from: "books/main.journal",
    path: "*.journal",
    assumePresent: "books/main.journal",
    expected: { parts: ["books/2024.journal", "books/2025.journal"] },
  },
  {
    name: "the guard against ledger's reading counts an address assumed present",
    journals: laidOut("main.journal", "p/b.journal"),
    from: "main.journal",
    path: "p/b*.journal",
    assumePresent: "p/B.journal",
    expected: { refused: "ambiguous" },
  },
];

function same(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((each, index) => each === right[index]);
}

function describeResolution(resolution: IncludeResolution): string {
  if (resolution.kind === "refused") {
    return `a refusal, ${resolution.reason}: ${resolution.message}`;
  }
  const assumed =
    resolution.assumed === undefined ? "" : `, assumed ${JSON.stringify(resolution.assumed)}`;
  return `the parts ${JSON.stringify(resolution.addresses)}${assumed}`;
}

async function failureOfInclude({
  subject,
  addressOf,
  check,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
  check: IncludeCase;
}): Promise<string | undefined> {
  const store = await subject.createStore(check.journals);
  let resolution: IncludeResolution;
  try {
    resolution = await store.resolveInclude({
      from: addressOf(check.from),
      path: check.path,
      ...(check.assumePresent === undefined
        ? {}
        : { assumePresent: addressOf(check.assumePresent) }),
    });
  } catch (error) {
    return `resolveInclude rejected: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (resolution.kind === "parts" && resolution.addresses.length === 0) {
    return "resolveInclude answered no part: a resolution names at least one part, or refuses the line";
  }
  const { expected } = check;
  if ("parts" in expected) {
    const addresses = expected.parts.map(addressOf);
    const assumed = expected.assumed === undefined ? undefined : addressOf(expected.assumed);
    if (
      resolution.kind !== "parts" ||
      !same(resolution.addresses, addresses) ||
      resolution.assumed !== assumed
    ) {
      const named = assumed === undefined ? "" : `, assumed ${JSON.stringify(assumed)}`;
      return `expected the parts ${JSON.stringify(addresses)}${named}, got ${describeResolution(resolution)}`;
    }
    return failureOfReadingBack({
      store,
      addresses: addresses.filter((address) => address !== assumed),
    });
  }
  if (resolution.kind !== "refused" || resolution.reason !== expected.refused) {
    return `expected a refusal, ${expected.refused}, got ${describeResolution(resolution)}`;
  }
  return resolution.message.trim() === "" ? "a refusal came with no message" : undefined;
}

/** Each part resolveInclude gives reads back at the same address, so the orchestrator can read what it resolved. */
async function failureOfReadingBack({
  store,
  addresses,
}: {
  store: JournalSource;
  addresses: readonly string[];
}): Promise<string | undefined> {
  for (const address of addresses) {
    try {
      const read = await store.read(address);
      if (read.address !== address) {
        return `resolveInclude gave ${JSON.stringify(address)}, and read answered it as ${JSON.stringify(read.address)}`;
      }
    } catch (error) {
      return `resolveInclude gave ${JSON.stringify(address)}, and read refused it: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return undefined;
}

/** `read` answers the canonical address resolveInclude gives the same journal. */
async function failureOfRead({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  const resolution = await store.resolveInclude({
    from: addressOf("books/main.journal"),
    path: "2024.journal",
  });
  const read = await store.read(addressOf("books/2024.journal"));
  if (resolution.kind !== "parts" || resolution.addresses[0] !== read.address) {
    return `read answered ${JSON.stringify(read.address)}, and resolveInclude gave ${describeResolution(resolution)}`;
  }
  return read.text === entry ? undefined : "read answered other text than the journal holds";
}

/** A store that writes accepts the address resolveInclude gave for an address assumed present, and reads it back there. */
async function failureOfCreatingAssumed({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const resolution = await store.resolveInclude({
    from: addressOf("books/main.journal"),
    path: "20*.journal",
    assumePresent: addressOf("books/2026.journal"),
  });
  if (resolution.kind !== "parts" || resolution.assumed === undefined) {
    return `expected the parts to name an assumed address, got ${describeResolution(resolution)}`;
  }
  const { assumed } = resolution;
  try {
    await store.write({ address: assumed, text: entry, expectedVersion: null });
  } catch (error) {
    return `resolveInclude gave ${JSON.stringify(assumed)}, and write refused to create it: ${error instanceof Error ? error.message : String(error)}`;
  }
  const read = await store.read(assumed);
  if (read.address !== assumed || read.text !== entry) {
    return `wrote ${JSON.stringify(assumed)}, and read answered ${JSON.stringify(read.address)}`;
  }
  const again = await store.resolveInclude({
    from: addressOf("books/main.journal"),
    path: "20*.journal",
    assumePresent: assumed,
  });
  return again.kind === "parts" && again.assumed === undefined && again.addresses.includes(assumed)
    ? undefined
    : `once written, ${JSON.stringify(assumed)} is still answered as assumed: ${describeResolution(again)}`;
}

function isWritable(store: JournalSource): store is JournalStore {
  return typeof (store as Partial<JournalStore>).write === "function";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why a rejection is not a store's refusal with `code` and a message, or undefined when it is one. */
function failureOfRefusal({
  error,
  code,
  call,
}: {
  error: unknown;
  code: JournalStoreErrorCode;
  call: string;
}): string | undefined {
  if (!isJournalStoreError(error)) {
    return `${call} rejected with no JournalStoreError, expected ${code}: ${messageOf(error)}`;
  }
  if (error.code !== code) {
    return `${call} was refused as ${error.code}, expected ${code}: ${error.message}`;
  }
  return error.message.trim() === "" ? `${call} was refused with no message` : undefined;
}

/** Why the journal at `address` is not `text` at `version`, or undefined when it is. */
async function failureOfHolding({
  store,
  address,
  text,
  version,
  after,
}: {
  store: JournalSource;
  address: string;
  text: string;
  version: string;
  after: string;
}): Promise<string | undefined> {
  const read = await store.read(address);
  if (read.text !== text) {
    return `after ${after}, read answered other text than the journal should hold`;
  }
  return read.version === version
    ? undefined
    : `after ${after}, read answered the version ${JSON.stringify(read.version)}, expected ${JSON.stringify(version)}`;
}

/** `read` refuses an address with nothing at it as `journal/missing`, so a write can tell a journal to create from one it cannot read. */
async function failureOfReadingNothing({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  try {
    const read = await store.read(addressOf("books/2023.journal"));
    return `read answered ${JSON.stringify(read.address)} where nothing is`;
  } catch (error) {
    return failureOfRefusal({ error, code: "journal/missing", call: "read" });
  }
}

/** Two reads of a journal nothing has written answer one version, which a write at the version read relies on. */
async function failureOfReadingTwice({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  const address = addressOf("books/main.journal");
  const first = await store.read(address);
  const second = await store.read(address);
  return first.version === second.version
    ? undefined
    : `read answered ${JSON.stringify(first.version)}, then ${JSON.stringify(second.version)}`;
}

/** `list` answers addresses in sorted order, each one `read` takes. */
async function failureOfListing({
  subject,
}: {
  subject: StoreContractSubject;
}): Promise<string | undefined> {
  // The layout's names are ASCII, so every sorted order a store may use agrees on them.
  const store = await subject.createStore(yearFiles);
  const listed = await store.list();
  const unsorted = listed.findIndex(
    (address, index) => index > 0 && (listed[index - 1] ?? "") > address,
  );
  if (unsorted !== -1) {
    return `list answered ${JSON.stringify(listed)}, which is not in sorted order at ${JSON.stringify(listed[unsorted])}`;
  }
  for (const address of listed) {
    try {
      await store.read(address);
    } catch (error) {
      return `list answered ${JSON.stringify(address)}, and read refused it: ${messageOf(error)}`;
    }
  }
  return undefined;
}

/** A create where nothing is lands, and `read` then answers the text at the version the write gave. */
async function failureOfCreating({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/2026.journal");
  const { version } = await store.write({ address, text: entry, expectedVersion: null });
  return failureOfHolding({ store, address, text: entry, version, after: "a create" });
}

/** A write at the version read replaces the text, and answers a new version that `read` then gives. */
async function failureOfReplacing({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/main.journal");
  const before = await store.read(address);
  const { version } = await store.write({
    address,
    text: secondEntry,
    expectedVersion: before.version,
  });
  if (version === before.version) {
    return `write changed the text and answered the version it was at, ${JSON.stringify(version)}`;
  }
  return failureOfHolding({ store, address, text: secondEntry, version, after: "a write" });
}

/** A write at a version the journal has moved on from is refused as `journal/moved` and leaves the journal as it was. */
async function failureOfWritingMoved({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/main.journal");
  const stale = (await store.read(address)).version;
  const { version } = await store.write({ address, text: secondEntry, expectedVersion: stale });
  let refusal: string | undefined;
  try {
    await store.write({ address, text: thirdEntry, expectedVersion: stale });
    refusal = "write landed at a version the journal had moved on from";
  } catch (error) {
    refusal = failureOfRefusal({ error, code: "journal/moved", call: "write" });
  }
  return (
    refusal ??
    failureOfHolding({ store, address, text: secondEntry, version, after: "a refused write" })
  );
}

/** A create where a journal is already there is refused as `journal/moved` and leaves that journal as it was. */
async function failureOfCreatingOver({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/main.journal");
  const { version } = await store.read(address);
  let refusal: string | undefined;
  try {
    await store.write({ address, text: secondEntry, expectedVersion: null });
    refusal = "write created a journal over one already there";
  } catch (error) {
    refusal = failureOfRefusal({ error, code: "journal/moved", call: "write" });
  }
  return (
    refusal ?? failureOfHolding({ store, address, text: entry, version, after: "a refused create" })
  );
}

/** A write at a version where nothing is is refused as `journal/moved` and leaves nothing there. */
async function failureOfWritingNothing({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/2026.journal");
  // A version the store gave, for another journal, so only the address being empty is wrong.
  const { version } = await store.read(addressOf("books/main.journal"));
  try {
    await store.write({ address, text: entry, expectedVersion: version });
    return "write at a version landed where nothing was";
  } catch (error) {
    const refusal = failureOfRefusal({ error, code: "journal/moved", call: "write" });
    if (refusal !== undefined) {
      return refusal;
    }
  }
  try {
    await store.read(address);
    return "after a refused write, read answered a journal where nothing was";
  } catch (error) {
    return failureOfRefusal({ error, code: "journal/missing", call: "read after a refused write" });
  }
}

/** Each write that changes the text answers a version other than the one before it, however small the change. */
async function failureOfVersionsFollowingText({
  subject,
  addressOf,
}: {
  subject: StoreContractSubject;
  addressOf: (place: string) => string;
}): Promise<string | undefined> {
  const store = await subject.createStore(yearFiles);
  if (!isWritable(store)) {
    return undefined;
  }
  const address = addressOf("books/main.journal");
  let { version } = await store.read(address);
  for (const next of changedTexts) {
    const written = await store.write({ address, text: next.text, expectedVersion: version });
    if (written.version === version) {
      return `a write that ${next.change} answered the version the text had before, ${JSON.stringify(version)}`;
    }
    version = written.version;
  }
  return undefined;
}

/**
 * Runs the contract every journal store keeps, through its `read`, `list` and `resolveInclude`, and through its `write`
 * when it has one: a write lands only at the version read and answers the version read then gives, a moved version is
 * refused as `journal/moved` with the journal left as it was, and the version follows the text. A create where a journal
 * is already there and a write at a version where nothing is are refused as `journal/moved` too, as `JournalStore`'s
 * `write` says; the `journal/missing` for the second is the orchestrator's answer from its own read, not the store's.
 * It answers the cases the store fails, none when it keeps the contract. It needs no test library, so a store a deployer
 * wrote runs it in its own tests. Behaviour only files have, such as links and hidden files on disk, is a file store's own
 * to test.
 */
export async function runStoreContract(
  subject: StoreContractSubject,
): Promise<readonly StoreContractFailure[]> {
  const addressOf = subject.addressOf ?? ((place: string) => place);
  const failures: StoreContractFailure[] = [];
  const record = async (name: string, run: () => Promise<string | undefined>) => {
    try {
      const message = await run();
      if (message !== undefined) {
        failures.push({ case: name, message });
      }
    } catch (error) {
      failures.push({
        case: name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
  await record("read answers the canonical address resolveInclude gives", () =>
    failureOfRead({ subject, addressOf }),
  );
  for (const check of includeCases) {
    await record(`resolveInclude: ${check.name}`, () =>
      failureOfInclude({ subject, addressOf, check }),
    );
  }
  await record("write creates the address resolveInclude gave for one assumed present", () =>
    failureOfCreatingAssumed({ subject, addressOf }),
  );
  await record("read refuses an address where nothing is as journal/missing", () =>
    failureOfReadingNothing({ subject, addressOf }),
  );
  await record("read answers one version for a journal nothing has written", () =>
    failureOfReadingTwice({ subject, addressOf }),
  );
  await record("list answers addresses in sorted order, each one that read reads", () =>
    failureOfListing({ subject }),
  );
  await record("write creates a journal where nothing is, at the version read then answers", () =>
    failureOfCreating({ subject, addressOf }),
  );
  await record(
    "write at the version read replaces the text and answers the version read then answers",
    () => failureOfReplacing({ subject, addressOf }),
  );
  await record(
    "write at a version that has moved is refused as journal/moved and changes nothing",
    () => failureOfWritingMoved({ subject, addressOf }),
  );
  await record(
    "write creating a journal where one is already there is refused as journal/moved and changes nothing",
    () => failureOfCreatingOver({ subject, addressOf }),
  );
  await record(
    "write at a version where nothing is is refused as journal/moved and creates nothing",
    () => failureOfWritingNothing({ subject, addressOf }),
  );
  await record("the version changes whenever a write changes the text", () =>
    failureOfVersionsFollowingText({ subject, addressOf }),
  );
  return failures;
}

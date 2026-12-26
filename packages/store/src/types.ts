/**
 * A journal's text as a store holds it. `version` is a short opaque token that changes whenever the text at that address does; it may repeat across addresses, so a run result cache key takes the address and the version together.
 * The stores ledgerlib provides give `versionOfText(text)`, 32 hex characters; a remote store may give its own tag.
 */
export type StoredJournal = {
  /** The journal's canonical address: the one spelling the store gives it, which `resolveInclude` gives too, so that two spellings of one journal compare equal. */
  readonly address: string;
  readonly text: string;
  readonly version: string;
};

/**
 * An include line to resolve. `from` is the address the part holding it was reached by: the address the request names
 * for the top part, or an address `resolveInclude` gave. `path` is the rest of the line with the spaces at its ends removed.
 */
export type IncludeRequest = {
  readonly from: string;
  readonly path: string;
  /**
   * An address, as `read` takes it, to treat as holding a journal with no text, so a write can ask whether an include line
   * would read a part it is about to create. It has no effect when something is already there, and adds no folder: an
   * address in a folder that does not exist is not present. The parts answered then name it under `assumed`.
   */
  readonly assumePresent?: string;
};

/**
 * Why a store refuses an include line, from a closed list: `missing` when nothing is at the path or nothing matches it,
 * `not-allowed` when the path is not one ledgerlib reads or leaves the store's space, `folder` when it names a folder,
 * `unreadable` when what it names is there but cannot be read, and `ambiguous` when ledger would read different parts.
 */
export type IncludeRefusalReason =
  | "missing"
  | "not-allowed"
  | "folder"
  | "unreadable"
  | "ambiguous";

/** A refused include line, with a message shown to the user as written. */
export type IncludeRefusal = {
  readonly kind: "refused";
  readonly reason: IncludeRefusalReason;
  readonly message: string;
};

/**
 * What an include line reads: the canonical addresses of its parts in reading order, at least one, the part holding the line skipped, or why the line is refused.
 * `assumed` is present only when the request's `assumePresent` is among `addresses`, and is its canonical address there.
 */
export type IncludeResolution =
  | {
      readonly kind: "parts";
      readonly addresses: readonly string[];
      readonly assumed?: string;
    }
  | IncludeRefusal;

/**
 * A write that replaces the text at `address` only while the journal is still at `expectedVersion`, so it never saves over a change made since it was read by a writer the store coordinates.
 * The file store coordinates every ledgerlib process through a lock file, and catches another program only at its last version check, so an edit that program saves in the moment before the write lands is lost.
 * `expectedVersion` is null to create a journal, refused when one is already there.
 */
export type JournalWrite = {
  readonly address: string;
  readonly text: string;
  readonly expectedVersion: string | null;
};

/**
 * Where journals live: a folder on disk, memory, or a remote store a deployer provides. The store alone gives an address its meaning; the orchestrator compares addresses and never reads one as a path.
 * `read` rejects with a `JournalStoreError` when it can say why: `journal/missing` when nothing is there, so a write can create it, `journal/address-refused`, `journal/unreadable` or `store/failed`. Its message is shown to the user as written; any other rejection is reported as `store/failed` in the orchestrator's own words.
 */
export type JournalSource = {
  readonly read: (address: string) => Promise<StoredJournal>;
  /**
   * The addresses of the journals the store holds, each as `read` takes it, in sorted order: names as the store lists them,
   * so a link and the file it leads to may both be listed, while `read` answers the canonical address. A
   * `JournalStoreError`'s message is shown to the user as written.
   */
  readonly list: () => Promise<readonly string[]>;
  /**
   * Resolves an include line against the part holding it, within the store's space: the canonical addresses of the parts
   * it reads, wildcard matches in byte order of their names and the part holding the line skipped, or a refusal of the
   * line. Rejects only when the store itself fails, with `store/failed`. `includeTargetOf` and `matchIncludeNames` give
   * the grammar and order every store ledgerlib provides follows.
   */
  readonly resolveInclude: (include: IncludeRequest) => Promise<IncludeResolution>;
};

/** A journal source that can also be written, which the write commands need. */
export type JournalStore = JournalSource & {
  /**
   * Resolves with the version of the text written. Rejects with a `JournalStoreError` when it wrote nothing and can say why: `journal/moved` when the journal is no longer at the expected version, or another of its codes, its message shown as written.
   * Any other rejection leaves the outcome unknown, so the orchestrator reads the journal again to find out whether the text landed.
   */
  readonly write: (write: JournalWrite) => Promise<{ readonly version: string }>;
};

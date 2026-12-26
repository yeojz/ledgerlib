/**
 * The codes a journal store gives a refusal, each the issue code the orchestrator answers with.
 * `journal/missing`: nothing is at the address. `journal/address-refused`: the address is the caller's mistake, such as one outside the store's space, with a control character, or naming nothing the store can hold.
 * `journal/unreadable`: a journal is there but the store cannot read it. `journal/moved`: the journal is no longer at the expected version.
 * `journal/unwritable`: the store will not write the journal as it is held, which a person fixes. `store/failed`: the store failed for a reason of its own.
 */
export const journalStoreErrorCodes = [
  "journal/missing",
  "journal/address-refused",
  "journal/unreadable",
  "journal/moved",
  "journal/unwritable",
  "store/failed",
] as const;

export type JournalStoreErrorCode = (typeof journalStoreErrorCodes)[number];

/**
 * Rejected by a journal store when it can say why, with a code and a message shown to the user as written, which says why
 * and is never empty.
 * A write that rejects with one wrote nothing. Recognise one with `isJournalStoreError`, never `instanceof`, because a store may bundle its own copy of this class.
 */
export class JournalStoreError extends Error {
  readonly code: JournalStoreErrorCode;

  constructor(code: JournalStoreErrorCode, message: string) {
    super(message);
    this.name = "JournalStoreError";
    this.code = code;
  }
}

/** Whether a rejection is a journal store's refusal, read from its shape so that a copy of the class from another bundle counts. */
export function isJournalStoreError(value: unknown): value is {
  readonly name: "JournalStoreError";
  readonly code: JournalStoreErrorCode;
  readonly message: string;
} {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { name, code, message } = value as Record<string, unknown>;
  return (
    name === "JournalStoreError" &&
    typeof message === "string" &&
    journalStoreErrorCodes.some((each) => each === code)
  );
}

/** Refuses text a UTF-8 store would change on writing, such as half of a surrogate pair, which encodes as U+FFFD, so what is saved is always what was checked. */
export function checkWellFormedText({ address, text }: { address: string; text: string }): void {
  if (!text.isWellFormed()) {
    throw new JournalStoreError(
      "journal/unwritable",
      `The text for ${address} holds a character that is not valid text, such as half of a surrogate pair, so it cannot be saved as UTF-8. Nothing was written.`,
    );
  }
}

/** The one wording of a moved version, which every store and the orchestrator use. */
export function movedVersionMessage({
  address,
  cause,
}: {
  address: string;
  cause: "created" | "changed";
}): string {
  const happened = cause === "created" ? "was created" : "changed";
  return `${address} ${happened} while this write was being made. Send the write again; it reads the journal afresh.`;
}

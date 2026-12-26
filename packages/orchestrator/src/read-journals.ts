import type { IncludeLinesRun } from "./include/include-lines-memo.js";
import type { IncludeLimits } from "./include/include-rules.js";
import { createReadMemo, readParts, type Expansion, type ReadMemo } from "./include/read-parts.js";
import { isJournalStoreError, type JournalSource } from "@ledgerlib/store";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { requestIssue, type RequestIssue } from "./issues.js";
import type { ResponseJournal, ResponsePart, JournalInput, JournalSetRequest } from "./types.js";

/**
 * What identifies a journal's text in the run result cache key.
 * `stored`: a stored journal's address with its version (a version may repeat across addresses).
 * `missing`: nothing at the address yet, read as empty text for a write to create.
 * `inline`: an inline journal's text itself.
 * `changed`: a stored journal with a change not yet written, so it never equals an inline journal that happens to hold the same text.
 */
export type JournalIdentity =
  | { readonly kind: "stored"; readonly address: string; readonly version: string }
  | { readonly kind: "missing"; readonly address: string }
  | { readonly kind: "inline"; readonly text: string }
  | { readonly kind: "changed"; readonly address: string; readonly text: string };

export type ReadJournal = {
  readonly name: string;
  /** Present only for a journal read from the store. */
  readonly address: string | undefined;
  readonly text: string;
  readonly identity: JournalIdentity;
  /** The version a write to `address` expects: the version read, or null when nothing was there. An inline journal is never written, so it carries null as well. */
  readonly expectedVersion: string | null;
  /** The journal with every part its include lines reach; `text` and `identity` are its top part's. */
  readonly expansion: Expansion;
  /** The canonical address the store's `read` answered for the top part, when it was read. */
  readonly canonical?: string;
};

/** The journals of a request in set order, so the first is the focus journal. */
export type ReadSet = readonly [ReadJournal, ...ReadJournal[]];

export type MissingFocus = "create" | "refuse";

/** The orchestrator's words for an address that cannot be read and has no better explanation. */
export function unreadableJournalMessage(address: string): string {
  return `Cannot read ${address}. Check that the journal store holds it and can read it, then try again.`;
}

/** A store's refusal as the issue the orchestrator answers with: its own code and words when it gave them, and otherwise a store failure in the orchestrator's words. */
export function readIssueOf({ error, address }: { error: unknown; address: string }): RequestIssue {
  if (isJournalStoreError(error)) {
    return requestIssue({ code: error.code, subject: address, message: error.message });
  }
  return requestIssue({
    code: "store/failed",
    subject: address,
    message: unreadableJournalMessage(address),
  });
}

/** A journal of one part, as an inline journal, a journal that does not exist yet, or a write's change is read. */
export function onePartOf({
  address,
  text,
  identity,
}: {
  address: string | undefined;
  text: string;
  identity: JournalIdentity;
}): Expansion {
  return {
    tree: { address, text },
    readings: [{ address, text, identity }],
    findings: [],
    outcomes: [],
  };
}

/** A journal read, or the issues that stopped its reading with the journal as far as it was read, when its top part was. */
type ReadOneAttempt =
  | { readonly ok: true; readonly value: ReadJournal }
  | {
      readonly ok: false;
      readonly failure: readonly RequestIssue[];
      readonly partial?: ReadJournal;
    };

/** A journal stopped while its parts were read, holding the readings made before the stop. */
function stoppedAt(
  journal: Omit<ReadJournal, "expansion">,
  readings: Expansion["readings"],
): ReadJournal {
  return {
    ...journal,
    expansion: {
      tree: { address: journal.address, text: journal.text },
      readings,
      findings: [],
      outcomes: [],
    },
  };
}

type ReadOne = {
  readonly store: JournalSource;
  readonly memo: ReadMemo;
  readonly limits: IncludeLimits;
  readonly includeLines: IncludeLinesRun;
  readonly input: JournalInput;
  readonly onMissing: MissingFocus;
};

async function readOne({
  store,
  memo,
  limits,
  includeLines,
  input,
  onMissing,
}: ReadOne): Promise<ReadOneAttempt> {
  if ("source" in input) {
    const identity: JournalIdentity = { kind: "inline", text: input.source };
    // An inline journal's include lines are findings, so it reads no part and the store is not asked.
    const expansion = await readParts({
      store,
      read: memo,
      limits,
      includeLines,
      top: { from: undefined, canonical: undefined, text: input.source, identity },
    });
    if (!expansion.ok) {
      return { ok: false, failure: expansion.failure };
    }
    return succeeded({
      name: input.name,
      address: undefined,
      text: input.source,
      identity,
      expectedVersion: null,
      expansion: expansion.value,
    });
  }
  const { address } = input;
  const read = await memo(address);
  if (!read.ok) {
    const { error } = read;
    if (onMissing === "create" && isJournalStoreError(error) && error.code === "journal/missing") {
      const identity: JournalIdentity = { kind: "missing", address };
      return succeeded({
        name: input.name,
        address,
        text: "",
        identity,
        expectedVersion: null,
        expansion: onePartOf({ address, text: "", identity }),
      });
    }
    return failed([readIssueOf({ error, address })]);
  }
  const { stored } = read;
  const identity: JournalIdentity = { kind: "stored", address, version: stored.version };
  const top = {
    name: input.name,
    address,
    text: stored.text,
    identity,
    expectedVersion: stored.version,
    canonical: stored.address,
  };
  const expansion = await readParts({
    store,
    read: memo,
    limits,
    includeLines,
    top: { from: address, canonical: stored.address, text: stored.text, identity },
  });
  if (!expansion.ok) {
    return { ok: false, failure: expansion.failure, partial: stoppedAt(top, expansion.readings) };
  }
  return succeeded({ ...top, expansion: expansion.value });
}

/** The journals read, or the issues that stopped the reading with the journals read before it. */
export type ReadAttempt =
  | { readonly ok: true; readonly value: ReadSet }
  | {
      readonly ok: false;
      readonly failure: readonly RequestIssue[];
      readonly read: readonly ReadJournal[];
    };

/**
 * Reads the journals in set order, each with every part its include lines reach, and stops at the first one that cannot be read.
 * With `missingFocus` "create", a focus journal with nothing at its address reads as empty, for a write to create; other journals must exist.
 * Every address is read once per memo, so the journals of one answer agree on a part's text; a write passes its own memo to read a part it names through it.
 */
export async function readJournals({
  store,
  inputs,
  missingFocus,
  limits,
  includeLines,
  memo = createReadMemo(store),
}: {
  store: JournalSource;
  inputs: JournalSetRequest["journals"];
  missingFocus: MissingFocus;
  limits: IncludeLimits;
  includeLines: IncludeLinesRun;
  memo?: ReadMemo;
}): Promise<ReadAttempt> {
  const read: ReadJournal[] = [];
  for (const [index, input] of inputs.entries()) {
    const attempt = await readOne({
      store,
      memo,
      limits,
      includeLines,
      input,
      onMissing: index === 0 ? missingFocus : "refuse",
    });
    if (!attempt.ok) {
      return {
        ok: false,
        failure: attempt.failure,
        read: attempt.partial === undefined ? read : [...read, attempt.partial],
      };
    }
    read.push(attempt.value);
  }
  const [focus, ...rest] = read;
  if (focus === undefined) {
    throw new Error("A request is checked to name at least one journal before it is read");
  }
  return { ok: true, value: [focus, ...rest] };
}

/** The request's journals for the response, in set order, each with the version read when it was read from the store. */
export function responseJournalsOf({
  inputs,
  read,
}: {
  inputs: readonly JournalInput[];
  read: readonly ReadJournal[];
}): readonly ResponseJournal[] {
  return inputs.map((input): ResponseJournal => {
    if ("source" in input) {
      return { name: input.name };
    }
    const found = read.find(({ name }) => name === input.name);
    if (found?.identity.kind !== "stored") {
      return { name: input.name, address: input.address };
    }
    const parts = partsOf(found);
    return {
      name: input.name,
      address: input.address,
      version: found.identity.version,
      ...(parts.length === 0 ? {} : { parts }),
    };
  });
}

/** The parts a journal read beside its top part, each once, in the order first read. */
function partsOf(journal: ReadJournal): readonly ResponsePart[] {
  const listed = new Map<string, ResponsePart>();
  for (const { identity } of journal.expansion.readings.slice(1)) {
    if (identity.kind === "stored" && !listed.has(identity.address)) {
      listed.set(identity.address, { address: identity.address, version: identity.version });
    }
  }
  return [...listed.values()];
}

/**
 * A journal read from the store, its parts read again through the same memo with `assumePresent` treated as present by
 * every include line, so a write can see where a part it creates would be read. Parts already read are not read again.
 */
export async function readAssuming({
  store,
  memo,
  limits,
  includeLines,
  journal,
  assumePresent,
}: {
  store: JournalSource;
  memo: ReadMemo;
  limits: IncludeLimits;
  includeLines: IncludeLinesRun;
  journal: ReadJournal;
  assumePresent: string;
}): Promise<Attempt<ReadJournal>> {
  if (journal.identity.kind !== "stored" || journal.address === undefined) {
    return succeeded(journal);
  }
  const expansion = await readParts({
    store,
    read: memo,
    limits,
    includeLines,
    top: {
      from: journal.address,
      canonical: journal.canonical,
      text: journal.text,
      identity: journal.identity,
    },
    assumePresent,
  });
  return expansion.ok ? succeeded({ ...journal, expansion: expansion.value }) : expansion;
}

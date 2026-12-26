import type { Part } from "@ledgerlib/core";
import {
  isJournalStoreError,
  type IncludeResolution,
  type JournalSource,
  type StoredJournal,
} from "@ledgerlib/store";
import type { IncludeLinesRun } from "./include-lines-memo.js";
import { failed, succeeded, type Attempt } from "../outcome.js";
import { requestIssue, type RequestIssue } from "../issues.js";
import type { JournalIdentity } from "../read-journals.js";
import {
  includeMessages,
  refusalCodeOf,
  type IncludeLimits,
  type IncludeRuleCode,
} from "./include-rules.js";

/** One reading of a part, in reading order, depth first as the core numbers `tables.readings`. */
export type ReadingRead = {
  /** The address the reading answers to: the request's spelling for the top part, the address `resolveInclude` gave for any other, undefined for an inline journal. */
  readonly address: string | undefined;
  readonly text: string;
  readonly identity: JournalIdentity;
};

/** An include decision at an include line, as an offset range of the text of the reading holding it. */
export type IncludeFinding = {
  readonly reading: number;
  readonly start: number;
  readonly end: number;
  readonly code: IncludeRuleCode;
  readonly message: string;
};

/**
 * A journal read with every part its include lines reach: the tree `parseParts` reads, each
 * reading's text and identity, the decisions made at include lines, and every resolution and
 * read outcome in the order met, which with the readings decides the tree, so equal outcomes and
 * identities give equal tables.
 */
export type Expansion = {
  readonly tree: Part;
  readonly readings: readonly ReadingRead[];
  readonly findings: readonly IncludeFinding[];
  readonly outcomes: readonly string[];
  /** Present when the journal was read with an address assumed present: each reading of it, with the reading of the part whose include line reads it. */
  readonly assumed?: AssumedReadings;
};

/** The readings of an address read as present before it exists, and the address the store answered for it. */
export type AssumedReadings = {
  /** Undefined when no include line reads it. */
  readonly address: string | undefined;
  readonly readings: readonly { readonly reading: number; readonly holder: number }[];
};

/** How a read through a request's memo ended: the stored journal, or what the store rejected with. */
export type MemoRead =
  | { readonly ok: true; readonly stored: StoredJournal }
  | { readonly ok: false; readonly error: unknown };

/**
 * Reads each address once per request, so the journals of one answer agree on a part's text and
 * version; a read is also recorded under the canonical address the store answers. A journal read
 * first by its canonical address and later named by another spelling is read again, since the
 * memo cannot know the spellings are one journal until the store answers, so the two reads may
 * differ if the store changes in between.
 */
export type ReadMemo = (address: string) => Promise<MemoRead>;

export function createReadMemo(store: JournalSource): ReadMemo {
  const reads = new Map<string, Promise<MemoRead>>();
  return (address) => {
    const known = reads.get(address);
    if (known !== undefined) {
      return known;
    }
    const reading = store.read(address).then(
      (stored): MemoRead => {
        if (!reads.has(stored.address)) {
          reads.set(stored.address, Promise.resolve({ ok: true, stored }));
        }
        return { ok: true, stored };
      },
      (error: unknown): MemoRead => ({ ok: false, error }),
    );
    reads.set(address, reading);
    return reading;
  };
}

/** A journal read with its parts, or the issues that stopped the reading with the readings made before it. */
export type PartsAttempt =
  | { readonly ok: true; readonly value: Expansion }
  | {
      readonly ok: false;
      readonly failure: readonly RequestIssue[];
      readonly readings: readonly ReadingRead[];
    };

/** The top part as the request named it. `from` is absent for an inline journal, whose include lines cannot be resolved. */
export type TopPart = {
  readonly from: string | undefined;
  /** The canonical address `read` answered for the top part, kept beside `from` for the cycle check. */
  readonly canonical: string | undefined;
  readonly text: string;
  readonly identity: JournalIdentity;
};

type Walk = {
  readonly store: JournalSource;
  /** An address for `resolveInclude` to treat as present, read as a part with no text where a line reads it. */
  readonly assumePresent: string | undefined;
  readonly assumed: { reading: number; holder: number; address: string }[];
  readonly read: ReadMemo;
  readonly limits: IncludeLimits;
  readonly includeLines: IncludeLinesRun;
  readonly readings: ReadingRead[];
  readonly findings: IncludeFinding[];
  readonly outcomes: string[];
  /** Canonical addresses read into this journal, to find a repeat. */
  readonly seen: Set<string>;
  partReads: number;
  /** Set once the limit of part reads is passed: no include line after it is followed. */
  stopped: boolean;
};

type Node = {
  readonly address: string | undefined;
  /** The address the store answered for the part, which for the top part may differ from the spelling that reached it. */
  readonly canonical: string | undefined;
  readonly text: string;
  readonly reading: number;
  readonly depth: number;
  /** The addresses of this part and the parts holding it, both spellings of the top part included. */
  readonly ancestors: ReadonlySet<string>;
  /** Inside a reading already reported as repeated, where nothing more is reported as repeated. */
  readonly inRepeat: boolean;
};

/** A store's rejection of a part's read that is a mistake at the include line, and the rule it is reported under. */
const readRefusalCodes: Readonly<Record<string, IncludeRuleCode>> = {
  "journal/missing": "include/missing",
  "journal/unreadable": "include/unreadable",
  "journal/address-refused": "include/not-allowed",
};

function storeFailure(subject: string, error: unknown): RequestIssue {
  return requestIssue({
    code: "store/failed",
    subject,
    message: isJournalStoreError(error)
      ? error.message
      : `Cannot resolve an include line of ${subject}. Check that the journal store can be read, then try again.`,
  });
}

/** A part's read that failed for the store's own reason: the store's words when it gave them, and otherwise the orchestrator's, naming the part and the part that includes it. */
function readFailure({
  part,
  holder,
  error,
}: {
  part: string;
  holder: string;
  error: unknown;
}): RequestIssue {
  return requestIssue({
    code: "store/failed",
    subject: part,
    message: isJournalStoreError(error)
      ? error.message
      : `Cannot read ${part}, which ${holder} includes. Check that the journal store can read it, then try again.`,
  });
}

function unknownReason({
  holder,
  path,
  reason,
}: {
  holder: string;
  path: string;
  reason: unknown;
}): RequestIssue {
  return requestIssue({
    code: "store/failed",
    subject: holder,
    message: `The journal store refused include ${path} for a reason ledgerlib does not know, ${JSON.stringify(reason)}. Check the journal store, then try again.`,
  });
}

function outcomeOf(resolution: IncludeResolution): string {
  return resolution.kind === "parts"
    ? `parts ${JSON.stringify(resolution.addresses)}`
    : `refused ${resolution.reason} ${JSON.stringify(resolution.message)}`;
}

/** Follows each include line of `node` in text order, reading its parts depth first; the tree's `includes` for it. */
async function follow(walk: Walk, node: Node): Promise<Attempt<ReadonlyMap<number, Part[]>>> {
  const includes = new Map<number, Part[]>();
  const identity = walk.readings[node.reading]?.identity;
  if (identity === undefined) {
    throw new Error("A part is followed only after its reading is recorded");
  }
  for (const line of walk.includeLines.linesOf({
    text: node.text,
    identity,
    canonical: node.canonical,
  })) {
    // A line in a comment block is text, and a refused shape is the core's to report.
    if (line.inCommentBlock || line.code !== undefined || walk.stopped) {
      continue;
    }
    const at = (code: IncludeRuleCode, message: string): void => {
      walk.findings.push({
        reading: node.reading,
        start: line.span.start,
        end: line.span.end,
        code,
        message,
      });
    };
    if (node.address === undefined) {
      at("include/not-allowed", includeMessages.inline);
      continue;
    }
    if (node.depth >= walk.limits.depth) {
      at("include/limit", includeMessages.depth(walk.limits.depth));
      continue;
    }
    let resolution: IncludeResolution;
    try {
      resolution = await walk.store.resolveInclude(
        walk.assumePresent === undefined
          ? { from: node.address, path: line.path }
          : { from: node.address, path: line.path, assumePresent: walk.assumePresent },
      );
    } catch (error) {
      return failed([storeFailure(node.address, error)]);
    }
    walk.outcomes.push(`${node.reading} ${line.span.start} ${outcomeOf(resolution)}`);
    if (resolution.kind === "refused") {
      // A reason outside the closed list is the store's mistake, not the journal's.
      if (!Object.hasOwn(refusalCodeOf, resolution.reason)) {
        return failed([
          unknownReason({ holder: node.address, path: line.path, reason: resolution.reason }),
        ]);
      }
      at(refusalCodeOf[resolution.reason], resolution.message);
      continue;
    }
    if (resolution.addresses.length === 0) {
      at("include/missing", includeMessages.noPart(line.path));
      continue;
    }
    const parts: Part[] = [];
    for (const address of resolution.addresses) {
      if (node.ancestors.has(address)) {
        at("include/cycle", includeMessages.cycle(address));
        continue;
      }
      if (walk.partReads >= walk.limits.partReads) {
        at("include/limit", includeMessages.partReads(walk.limits.partReads));
        walk.stopped = true;
        break;
      }
      walk.partReads += 1;
      if (resolution.assumed === address) {
        // Nothing is there yet, so the part is read as empty and nothing is asked of the store.
        walk.outcomes.push(`assumed ${address}`);
        const reading = walk.readings.length;
        walk.readings.push({ address, text: "", identity: { kind: "missing", address } });
        walk.assumed.push({ reading, holder: node.reading, address });
        parts.push({ address, text: "" });
        continue;
      }
      const read = await walk.read(address);
      if (!read.ok) {
        const code = isJournalStoreError(read.error)
          ? readRefusalCodes[read.error.code]
          : undefined;
        if (code === undefined || !isJournalStoreError(read.error)) {
          return failed([readFailure({ part: address, holder: node.address, error: read.error })]);
        }
        walk.outcomes.push(
          `read ${address} ${read.error.code} ${JSON.stringify(read.error.message)}`,
        );
        at(code, read.error.message);
        continue;
      }
      const { stored } = read;
      walk.outcomes.push(`read ${address} ${stored.address}`);
      // The store's canonical address for what it read must be the one it resolved, or the part changed between the two calls.
      if (stored.address !== address) {
        at("include/unreadable", includeMessages.changedWhileRead(address));
        continue;
      }
      const repeated = walk.seen.has(address);
      if (repeated && !node.inRepeat) {
        at("include/repeated", includeMessages.repeated(address));
      }
      walk.seen.add(address);
      const reading = walk.readings.length;
      walk.readings.push({
        address,
        text: stored.text,
        identity: { kind: "stored", address, version: stored.version },
      });
      const child: Node = {
        address,
        canonical: address,
        text: stored.text,
        reading,
        depth: node.depth + 1,
        ancestors: new Set([...node.ancestors, address]),
        inRepeat: node.inRepeat || repeated,
      };
      const below = await follow(walk, child);
      if (!below.ok) {
        return below;
      }
      parts.push(partOf(child, below.value));
    }
    if (parts.length > 0) {
      includes.set(line.span.start, parts);
    }
  }
  return succeeded(includes);
}

function partOf(node: Pick<Node, "address" | "text">, includes: ReadonlyMap<number, Part[]>): Part {
  return includes.size === 0
    ? { address: node.address, text: node.text }
    : { address: node.address, text: node.text, includes };
}

/**
 * Reads a journal's top part and every part its include lines reach, sequentially and depth first
 * in reading order, through the store's `resolveInclude` and the request's read memo. It does no
 * path arithmetic: `from` is the address a part was reached by. A refused line, a cycle, a part
 * that cannot be read and a passed limit are findings at the include line, and the walk goes on;
 * a store that fails stops it with `store/failed`.
 */
export async function readParts({
  store,
  read,
  limits,
  includeLines,
  top,
  assumePresent,
}: {
  store: JournalSource;
  read: ReadMemo;
  limits: IncludeLimits;
  includeLines: IncludeLinesRun;
  top: TopPart;
  /** An address for every `resolveInclude` call to treat as present, so a write can see where a part it creates would be read. */
  assumePresent?: string;
}): Promise<PartsAttempt> {
  const ancestors = new Set([top.from, top.canonical].filter((address) => address !== undefined));
  const walk: Walk = {
    store,
    assumePresent,
    assumed: [],
    read,
    limits,
    includeLines,
    readings: [{ address: top.from, text: top.text, identity: top.identity }],
    findings: [],
    outcomes: [],
    seen: new Set(ancestors),
    partReads: 0,
    stopped: false,
  };
  const root: Node = {
    address: top.from,
    canonical: top.canonical,
    text: top.text,
    reading: 0,
    depth: 0,
    ancestors,
    inRepeat: false,
  };
  const includes = await follow(walk, root);
  if (!includes.ok) {
    return { ok: false, failure: includes.failure, readings: walk.readings };
  }
  const assumed = assumedOf(walk);
  if (!assumed.ok) {
    return { ok: false, failure: assumed.failure, readings: walk.readings };
  }
  return {
    ok: true,
    value: {
      tree: partOf(root, includes.value),
      readings: walk.readings,
      findings: walk.findings,
      outcomes: walk.outcomes,
      ...assumed.value,
    },
  };
}

/** The readings of the address assumed present, or the store's mistake of answering it under two addresses. */
function assumedOf(walk: Walk): Attempt<{ readonly assumed?: AssumedReadings }> {
  if (walk.assumePresent === undefined) {
    return succeeded({});
  }
  const [first] = walk.assumed;
  const other = walk.assumed.find(({ address }) => address !== first?.address);
  if (other !== undefined) {
    return failed([
      requestIssue({
        code: "store/failed",
        subject: walk.assumePresent,
        message: `The journal store answered ${walk.assumePresent} as both ${first?.address ?? ""} and ${other.address}, so ledgerlib cannot tell where a new part would be read. Check the journal store, then try again.`,
      }),
    ]);
  }
  return succeeded({
    assumed: {
      address: first?.address,
      readings: walk.assumed.map(({ reading, holder }) => ({ reading, holder })),
    },
  });
}

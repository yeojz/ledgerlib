import type { DecimalMark } from "@ledgerlib/core";
import type { SpanIssue, JournalTables, RunResult } from "@ledgerlib/core";
import type { JournalIdentity } from "./read-journals.js";

/** The config, plugin set and ledgerlib version never vary within one orchestrator, so the journals and the default decimal mark a request may set identify a run. */
export type RunKey = {
  /** The decimal mark the journals that declare none were read with, so a run under another default is another key. */
  readonly decimalMark: DecimalMark;
  /** What gave the decimal mark, so a flag's run, which warns differently, is another key than the config's. */
  readonly decimalMarkFrom?: "config" | "flag";
  readonly journals: readonly {
    readonly name: string;
    readonly identity: JournalIdentity;
    /** Every reading of a part in reading order, the top part's first. */
    readonly readings: readonly JournalIdentity[];
    /** Every include line's resolution and every part read's outcome, in the order met, so a line refused differently, or a new file a wildcard matches, is another key. */
    readonly outcomes: readonly string[];
  }[];
};

export type ParsedJournal = {
  readonly name: string;
  /** Present only for a journal read from the store. */
  readonly address: string | undefined;
  readonly text: string;
  readonly tables: JournalTables;
  readonly parseDiagnostics: readonly SpanIssue[];
};

export type CachedRun = {
  /** In set order, so the first is the focus journal. */
  readonly parsed: readonly [ParsedJournal, ...ParsedJournal[]];
  readonly result: RunResult;
};

/** Holds the most recent successful run, so an unchanged journal set answers another question without parsing again. */
export type RunResultCache = {
  readonly find: (key: RunKey) => CachedRun | undefined;
  readonly replace: (key: RunKey, run: CachedRun) => void;
  readonly clear: () => void;
};

function sameIdentity(a: JournalIdentity, b: JournalIdentity): boolean {
  switch (a.kind) {
    case "inline":
      return b.kind === "inline" && a.text === b.text;
    case "stored":
      return b.kind === "stored" && a.address === b.address && a.version === b.version;
    case "missing":
      return b.kind === "missing" && a.address === b.address;
    case "changed":
      return b.kind === "changed" && a.address === b.address && a.text === b.text;
  }
}

function sameList<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean {
  return (
    a.length === b.length &&
    a.every((left, index) => {
      const right = b[index];
      return right !== undefined && same(left, right);
    })
  );
}

function sameKey(a: RunKey, b: RunKey): boolean {
  if (
    a.decimalMark !== b.decimalMark ||
    a.decimalMarkFrom !== b.decimalMarkFrom ||
    a.journals.length !== b.journals.length
  ) {
    return false;
  }
  for (const [position, left] of a.journals.entries()) {
    const right = b.journals[position];
    if (
      right === undefined ||
      left.name !== right.name ||
      !sameIdentity(left.identity, right.identity) ||
      !sameList(left.readings, right.readings, sameIdentity) ||
      !sameList(left.outcomes, right.outcomes, (x, y) => x === y)
    ) {
      return false;
    }
  }
  return true;
}

export function createRunResultCache(): RunResultCache {
  let entry: { readonly key: RunKey; readonly run: CachedRun } | undefined;
  return {
    find: (key) => (entry !== undefined && sameKey(entry.key, key) ? entry.run : undefined),
    replace(key, run) {
      entry = { key, run };
    },
    clear() {
      entry = undefined;
    },
  };
}

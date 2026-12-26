import type { IncludeLine } from "@ledgerlib/core";
import type { JournalIdentity } from "../read-journals.js";

type Found = { readonly version: string; readonly lines: readonly IncludeLine[] };

/** One request's use of the memo: the include lines of each part it reads, and `finish` once it has read them all. */
export type IncludeLinesRun = {
  readonly linesOf: (part: {
    readonly text: string;
    readonly identity: JournalIdentity;
    /** The address the store answered for the part, which keys a stored part whatever spelling reached it. */
    readonly canonical: string | undefined;
  }) => readonly IncludeLine[];
  /** Keeps the parts this run read, and only those, for the next run. */
  readonly finish: () => void;
};

export type IncludeLinesMemo = { readonly forRun: () => IncludeLinesRun };

/**
 * Keeps the include lines of the parts the last run read, each with the version it was read at,
 * so a repeated read of an unchanged journal does not scan its text again. A store's version
 * changes whenever the text at its address does, so the lines found at an address and version
 * hold for any text read there at that version. A part that is not stored has no version, and
 * its lines are found every time.
 */
export function createIncludeLinesMemo(
  find: (text: string) => readonly IncludeLine[],
): IncludeLinesMemo {
  let kept = new Map<string, Found>();
  return {
    forRun: () => {
      const seen = new Map<string, Found>();
      return {
        linesOf: ({ text, identity, canonical }) => {
          if (identity.kind !== "stored") {
            return find(text);
          }
          const address = canonical ?? identity.address;
          const known = seen.get(address) ?? kept.get(address);
          if (known !== undefined && known.version === identity.version) {
            seen.set(address, known);
            return known.lines;
          }
          const lines = find(text);
          seen.set(address, { version: identity.version, lines });
          return lines;
        },
        finish: () => {
          kept = seen;
        },
      };
    },
  };
}

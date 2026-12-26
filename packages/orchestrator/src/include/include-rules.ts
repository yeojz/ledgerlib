import type { HostRules } from "@ledgerlib/core";
import type { IncludeRefusalReason } from "@ledgerlib/store";

/** The owner of the orchestrator's include rules, a name no plugin may take. */
export const includeOwner = "include";

/**
 * The orchestrator's decisions about include lines, declared to the host beside the config so a config
 * and a journal's frontmatter can set them like any rule. "off" and "warning" change only what is
 * reported: a refused include line still reads nothing, and a limit still holds.
 */
export const includeRules = {
  [includeOwner]: {
    missing: {
      description:
        "An include line names a part that is not there, or a wildcard that matches nothing.",
      severity: "error",
    },
    "not-allowed": {
      description:
        "An include line ledgerlib does not follow: a path that leaves the store's space, names a folder, or sits in a journal given as text.",
      severity: "error",
      floor: "error",
    },
    unreadable: {
      description:
        "An include line names a part that cannot be read, or that changed while it was read.",
      severity: "error",
    },
    ambiguous: {
      description: "An include line ledger would read as other parts than ledgerlib does.",
      severity: "error",
      floor: "error",
    },
    cycle: {
      description:
        "An include line reads a part that is already being read, so the include lines loop.",
      severity: "error",
    },
    limit: {
      description: "An include line would pass the limit of parts read or of include lines nested.",
      severity: "error",
      floor: "error",
    },
    repeated: {
      description:
        "An include line reads a part this journal already read, so its entries count twice.",
      severity: "warning",
    },
    frontmatter: {
      description: "A part other than the top part holds ledgerlib lines, which are ignored.",
      severity: "warning",
    },
  },
} as const satisfies HostRules;

export type IncludeRuleCode = `${typeof includeOwner}/${keyof (typeof includeRules)["include"]}`;

/** The rule a store's refusal is reported under; a folder is not a part ledgerlib reads. */
export const refusalCodeOf: Readonly<Record<IncludeRefusalReason, IncludeRuleCode>> = {
  missing: "include/missing",
  "not-allowed": "include/not-allowed",
  folder: "include/not-allowed",
  unreadable: "include/unreadable",
  ambiguous: "include/ambiguous",
};

/** How long a journal's include lines may run: parts read, every repeat counted, and include lines nested. */
export type IncludeLimits = {
  readonly partReads: number;
  readonly depth: number;
};

export const defaultIncludeLimits: IncludeLimits = Object.freeze({ partReads: 1000, depth: 32 });

/** The limits a host gives `createOrchestrator`, each optional; one left out or undefined is the default. */
export type IncludeLimitsGiven = { readonly [Limit in keyof IncludeLimits]?: number | undefined };

/**
 * The limits in force: each given one over its default. A limit is code a host writes, so one that
 * is not a whole number of zero or more throws rather than silently disabling the limit.
 */
export function includeLimitsOf(given: IncludeLimitsGiven = {}): IncludeLimits {
  // A host calling from plain JavaScript can pass anything; null would otherwise fail as a property read.
  if (given === null || typeof given !== "object") {
    throw new TypeError(
      `includeLimits must be an object of whole numbers of zero or more, not ${String(given)}`,
    );
  }
  const limitOf = (name: keyof IncludeLimits): number => {
    const value = given[name];
    if (value === undefined) {
      return defaultIncludeLimits[name];
    }
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(
        `includeLimits.${name} must be a whole number of zero or more, not ${String(value)}`,
      );
    }
    return value;
  };
  return { partReads: limitOf("partReads"), depth: limitOf("depth") };
}

/** A whole number with a comma between each group of three digits, as the docs write 1,000. */
function grouped(count: number): string {
  return String(count).replaceAll(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

export const includeMessages = {
  inline:
    "This journal was given as text and has no address, so its include lines cannot be resolved. Read the journal by its address instead.",
  cycle: (address: string): string =>
    `This include line reads ${address}, which is already being read: it leads back to this part. Remove one include line of the loop.`,
  partReads: (limit: number): string =>
    `This include line would take this journal past ${grouped(limit)} part reads, counting each part read again, so it reads only the parts within that limit and no include line after it is followed. Split the journal or include fewer parts.`,
  depth: (limit: number): string =>
    `This include line would nest include lines more than ${grouped(limit)} deep. Include the parts from a part nearer the top.`,
  repeated: (address: string): string =>
    `This include line reads ${address} again, so its entries are counted again, as ledger counts them.`,
  frontmatter: (top: string): string =>
    `This part's ledgerlib lines are ignored; only ${top}'s count. Move them there, or put settings that several journals share in the config file.`,
  noPart: (path: string): string => `The journal store resolved include ${path} to no part.`,
  changedWhileRead: (address: string): string =>
    `${address} changed while it was being read, so this include line read nothing. Run the command again.`,
};

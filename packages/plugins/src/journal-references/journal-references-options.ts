import { defineOptions, defineService } from "@ledgerlib/core";
import type { OptionsDefinition, ServiceKey } from "@ledgerlib/core";

export type JournalReferencesOptions = {
  /** The journals of the run whose unpaired journal postings are not reported. */
  readonly allowUnpaired: readonly string[];
};

export const journalReferencesOptionsKey: ServiceKey<JournalReferencesOptions> = defineService(
  "journal-references-options",
);

export const journalReferencesOptionRules = {
  "invalid-option": {
    description: "A journal-references option has the wrong kind of value.",
    severity: "error",
  },
  "unknown-allowed-journal": {
    description: "A journal named under `allow-unpaired` is not in the journal set.",
    severity: "error",
  },
} as const;

type Diagnose = (rule: keyof typeof journalReferencesOptionRules, message: string) => void;

// Options may nest to any depth, so a list or object is named by its kind rather than serialised.
function describeEntry(entry: unknown): string {
  if (Array.isArray(entry)) {
    return "a list";
  }
  if (typeof entry === "object" && entry !== null) {
    return "an object";
  }
  return JSON.stringify(entry);
}

function journalNamesOf(listed: unknown, diagnose: Diagnose): readonly string[] {
  if (!Array.isArray(listed)) {
    diagnose(
      "invalid-option",
      'The journal-references option "allow-unpaired" must be a list of journal names. Write it as "allow-unpaired": ["household"].',
    );
    return [];
  }
  const names: string[] = [];
  for (const entry of listed as readonly unknown[]) {
    if (typeof entry === "string") {
      names.push(entry);
    } else {
      diagnose(
        "invalid-option",
        `The journal-references option "allow-unpaired" lists ${describeEntry(entry)}, which is not a journal name. Write each journal name in quotes, or remove the entry.`,
      );
    }
  }
  return names;
}

/**
 * The option `allow-unpaired`, a list of journal names of the run, turns off
 * `unpaired-journal-posting` for those journals. A journal may not loosen its own rules,
 * so only the config sets it, and the host refuses a journal's line.
 */
export const journalReferencesOptions: OptionsDefinition = defineOptions(
  journalReferencesOptionsKey,
  ["allow-unpaired"],
  (options, context) => {
    const diagnose: Diagnose = (rule, message) => context.diagnose(rule, message);
    const allowUnpaired: string[] = [];
    // A name is judged once, so a repeated name not in the run is reported once.
    const seen = new Set<string>();
    for (const name of journalNamesOf(options["allow-unpaired"] ?? [], diagnose)) {
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      if (!context.journalNames.has(name)) {
        diagnose(
          "unknown-allowed-journal",
          `The journal-references option "allow-unpaired" names the journal "${name}", which is not in this run. Check the name, or load the journal with --journal.`,
        );
      } else {
        allowUnpaired.push(name);
      }
    }
    return { allowUnpaired };
  },
  { configOnly: true },
);

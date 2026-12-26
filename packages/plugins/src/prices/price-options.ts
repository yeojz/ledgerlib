import { defineService, defineOptions } from "@ledgerlib/core";
import type { OptionsDefinition, ServiceKey } from "@ledgerlib/core";

export type PriceOptions = { readonly from: readonly string[] };

export const priceOptionsKey: ServiceKey<PriceOptions> = defineService("price-options");

export const priceOptionRules = {
  "invalid-option": {
    description: "A prices option has the wrong kind of value.",
    severity: "error",
  },
  "unknown-price-journal": {
    description: "A journal named under `from` is not in the journal set.",
    severity: "error",
  },
  "repeated-price-journal": {
    description: "A journal is named more than once under `from`.",
    severity: "error",
  },
  "price-journal-is-self": {
    description: "A journal names itself under `from`.",
    severity: "error",
  },
} as const;

type Diagnose = (rule: keyof typeof priceOptionRules, message: string) => void;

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
      'The prices option "from" must be a list of journal names. Write it as "from": ["market"].',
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
        `The prices option "from" lists ${describeEntry(entry)}, which is not a journal name. Write each journal name in quotes, or remove the entry.`,
      );
    }
  }
  return names;
}

export const priceOptions: OptionsDefinition = defineOptions(
  priceOptionsKey,
  ["from"],
  (options, context) => {
    const diagnose: Diagnose = (rule, message) => context.diagnose(rule, message);
    const from: string[] = [];
    for (const name of journalNamesOf(options.from ?? [], diagnose)) {
      if (name === context.journalName) {
        diagnose(
          "price-journal-is-self",
          `The prices option "from" names this journal, "${name}". A journal already reads its own prices, so remove it from "from".`,
        );
      } else if (!context.journalNames.has(name)) {
        diagnose(
          "unknown-price-journal",
          `The prices option "from" names the journal "${name}", which is not in this run. Add it with --journal, or remove it from "from".`,
        );
      } else if (from.includes(name)) {
        diagnose(
          "repeated-price-journal",
          `The prices option "from" names the journal "${name}" more than once. Remove the repeats.`,
        );
      } else {
        from.push(name);
      }
    }
    return { from };
  },
  // Every journal of a run would read the same run-wide `from`, so the price journal would name itself.
  { journalOnly: true },
);

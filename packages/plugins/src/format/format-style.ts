import { defineService, defineOptions } from "@ledgerlib/core";
import type { OptionsDefinition, ServiceKey } from "@ledgerlib/core";

/** How a journal asks to be laid out, from its `indent` and `amount-column` options. `amountColumn` is the column a posting amount ends at, the line's first column being 1; without it an amount follows its account after two spaces. */
export type FormatStyle = {
  readonly indent: number;
  readonly amountColumn?: number;
};

export const formatStyleKey: ServiceKey<FormatStyle> = defineService("format-style");

/** The style of a journal that lists `format` with no options, and the layout the write tools use without the format plugin. */
export const defaultFormatStyle: FormatStyle = { indent: 4 };

export const formatRules = {
  "invalid-option": {
    description: "A format option has the wrong kind of value.",
    severity: "error",
  },
} as const;

const defaultIndent = defaultFormatStyle.indent;
const widestIndent = 8;
const furthestColumn = 200;

type Diagnose = (rule: keyof typeof formatRules, message: string) => void;

// Options may nest to any depth, so a list or object is named by its kind rather than serialised.
function describeValue(value: unknown): string {
  if (Array.isArray(value)) {
    return "a list";
  }
  if (typeof value === "object" && value !== null) {
    return "an object";
  }
  return JSON.stringify(value);
}

function isWholeNumberWithin(value: unknown, highest: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= highest;
}

function readIndent(value: unknown, diagnose: Diagnose): number {
  if (value === undefined || isWholeNumberWithin(value, widestIndent)) {
    return value ?? defaultIndent;
  }
  diagnose(
    "invalid-option",
    `The format option "indent" is ${describeValue(value)}, which is not a whole number of spaces from 1 to ${widestIndent}. Write it as #ledgerlib option format indent ${defaultIndent}.`,
  );
  return defaultIndent;
}

function readAmountColumn(value: unknown, diagnose: Diagnose): number | undefined {
  if (value === undefined || isWholeNumberWithin(value, furthestColumn)) {
    return value;
  }
  diagnose(
    "invalid-option",
    `The format option "amount-column" is ${describeValue(value)}, which is not a column from 1 to ${furthestColumn}. Write it as #ledgerlib option format amount-column 48, or remove the line to put two spaces before each amount.`,
  );
  return undefined;
}

/** The one validator of a formatter style, used by the options hook in a run and by `readFormatStyle` outside one. */
export const formatOptions: OptionsDefinition = defineOptions(
  formatStyleKey,
  ["indent", "amount-column"],
  (options, context): FormatStyle => {
    const diagnose: Diagnose = (rule, message) => context.diagnose(rule, message);
    const indent = readIndent(options.indent, diagnose);
    const amountColumn = readAmountColumn(options["amount-column"], diagnose);
    return amountColumn === undefined ? { indent } : { indent, amountColumn };
  },
  // A style describes one journal, so a run-wide style would lay out journals that ask for different ones alike.
  { journalOnly: true },
);

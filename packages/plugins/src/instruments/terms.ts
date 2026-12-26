import { parseAmount, parseCalendarDate } from "@ledgerlib/core";
import type { CalendarDate, DecimalMark, DirectiveView, Metadata, Span } from "@ledgerlib/core";
import { unitPriceOf } from "../posting-weight/posting-weight.js";
import type { UnitPrice } from "../posting-weight/posting-weight.js";
import { compareDates } from "../calendar-date/compare-dates.js";
import { formatDate } from "../calendar-date/format-date.js";
import { rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";
import type {
  Compounding,
  DayCount,
  InstrumentKind,
  InstrumentTerms,
  Payout,
  RateStep,
} from "./instrument-terms.js";

export type TermsRule = "unknown-kind" | "invalid-terms";

export type TermsLineIssue = {
  readonly rule: TermsRule;
  readonly message: string;
  readonly span: Span;
};

export type TermsReading = {
  readonly terms: InstrumentTerms | undefined;
  readonly issues: readonly TermsLineIssue[];
};

type TermTag = "instrument" | "maturity" | "rate" | "day-count" | "compounding" | "payout" | "face";

type Tags = ReadonlyMap<string, readonly Metadata[]>;

type ReadContext = {
  readonly account: string;
  readonly declarationSpan: Span;
  /** The decimal mark of the journal the declaration is in. */
  readonly decimalMark: DecimalMark;
  readonly tags: Tags;
  readonly issues: TermsLineIssue[];
};

const termTags: readonly TermTag[] = [
  "instrument",
  "maturity",
  "rate",
  "day-count",
  "compounding",
  "payout",
  "face",
];
const instrumentKinds: readonly InstrumentKind[] = ["deposit", "bill", "bond"];
const dayCounts: readonly DayCount[] = ["act/365", "act/360", "30/360"];
const compoundings: readonly Compounding[] = [
  "simple",
  "annual",
  "semiannual",
  "quarterly",
  "monthly",
];
const payouts: readonly Payout[] = ["maturity", "annual", "semiannual", "quarterly", "monthly"];
/** A percentage as a journal writes it: digits, then its decimal mark and decimals if any. */
const percentagePatterns: Readonly<Record<DecimalMark, RegExp>> = {
  ".": /^(\d+)(?:\.(\d+))?%$/,
  ",": /^(\d+)(?:,(\d+))?%$/,
};

/** The examples a message gives, written in the journal's marks so they read in the journal. */
type Examples = { readonly rate: string; readonly datedRate: string; readonly face: string };

const examples: Readonly<Record<DecimalMark, Examples>> = {
  ".": { rate: "3.50%", datedRate: "2027-01-01 2.75%", face: "SGD 1,000.00" },
  ",": { rate: "3,50%", datedRate: "2027-01-01 2,75%", face: "SGD 1.000,00" },
};
const percentScale = 2;

function isTermTag(key: string): key is TermTag {
  return termTags.some((tag) => tag === key);
}

function tagsOf(declaration: DirectiveView): Tags {
  const tags = new Map<string, Metadata[]>();
  for (const comment of declaration.comments) {
    const metadata = comment.metadata;
    if (metadata === undefined || !isTermTag(metadata.key)) {
      continue;
    }
    const written = tags.get(metadata.key);
    if (written === undefined) {
      tags.set(metadata.key, [metadata]);
    } else {
      written.push(metadata);
    }
  }
  return tags;
}

function oneOf(choices: readonly string[]): string {
  return `${choices.slice(0, -1).join(", ")} or ${choices.at(-1) ?? ""}`;
}

function issueMessage(account: string, finding: string, fix: string): string {
  return `The account "${account}" ${finding}. ${fix}; until then the account is not read as an instrument.`;
}

function report(context: ReadContext, span: Span, finding: string, fix: string): void {
  context.issues.push({
    rule: "invalid-terms",
    message: issueMessage(context.account, finding, fix),
    span,
  });
}

function writtenOf(context: ReadContext, tag: TermTag): readonly Metadata[] {
  return context.tags.get(tag) ?? [];
}

// A tag that must be written exactly once; a missing one is reported on the declaration, a repeat on the repeat.
function requiredTag(context: ReadContext, tag: TermTag, example: string): Metadata | undefined {
  const [first, second] = writtenOf(context, tag);
  if (first === undefined) {
    report(
      context,
      context.declarationSpan,
      `has an instrument tag but no ${tag} tag`,
      `Add ${tag}: ${example}`,
    );
    return undefined;
  }
  if (second !== undefined) {
    report(
      context,
      second.span,
      `tags ${tag} more than once`,
      `Write ${tag} once, as ${tag}: ${example}`,
    );
    return undefined;
  }
  return first;
}

function readChoice<Choice extends string>(
  context: ReadContext,
  tag: TermTag,
  choices: readonly Choice[],
): Choice | undefined {
  const written = requiredTag(context, tag, `followed by one of ${oneOf(choices)}`);
  if (written === undefined) {
    return undefined;
  }
  const choice = choices.find((candidate) => candidate === written.value);
  if (choice === undefined) {
    report(
      context,
      written.span,
      `tags ${tag} "${written.value}", which is not one of ${oneOf(choices)}`,
      `Write ${tag}: followed by one of ${oneOf(choices)}`,
    );
  }
  return choice;
}

function readMaturity(context: ReadContext): CalendarDate | undefined {
  const written = requiredTag(context, "maturity", "YYYY-MM-DD");
  if (written === undefined) {
    return undefined;
  }
  const date = parseCalendarDate(written.value);
  if (date === undefined) {
    report(
      context,
      written.span,
      `tags maturity "${written.value}", which is not a date`,
      "Write maturity: YYYY-MM-DD",
    );
  }
  return date;
}

function rateOfPercentage(text: string, decimalMark: DecimalMark): Rational | undefined {
  const match = percentagePatterns[decimalMark].exec(text);
  if (match === null) {
    return undefined;
  }
  const fraction = match[2] ?? "";
  return rationalOfAmount({
    quantity: BigInt((match[1] ?? "") + fraction),
    scale: fraction.length + percentScale,
    commodity: "",
  });
}

type WrittenRate = { readonly written: Metadata; readonly step: RateStep };

function readRateTag(context: ReadContext, written: Metadata): WrittenRate | undefined {
  const words = written.value.split(/\s+/);
  const percentage = words.at(-1) ?? "";
  const dateText = words.length === 2 ? words[0] : undefined;
  const rate = rateOfPercentage(percentage, context.decimalMark);
  const from = dateText === undefined ? undefined : parseCalendarDate(dateText);
  if (rate === undefined || words.length > 2 || (dateText !== undefined && from === undefined)) {
    report(
      context,
      written.span,
      `tags rate "${written.value}", which is not a rate`,
      `Write rate: ${examples[context.decimalMark].rate}, or rate: ${examples[context.decimalMark].datedRate} for a rate in force from a date`,
    );
    return undefined;
  }
  return { written, step: { from, rate } };
}

function checkRateSteps(
  context: ReadContext,
  rates: readonly WrittenRate[],
  maturity: CalendarDate | undefined,
): void {
  const [first] = rates;
  if (first === undefined) {
    return;
  }
  const dated = first.step.from !== undefined;
  if (!dated && rates.length > 1) {
    report(
      context,
      rates[1]?.written.span ?? first.written.span,
      "tags rate more than once without dates",
      `Write one rate: ${examples[context.decimalMark].rate}, or give every rate a date, as rate: ${examples[context.decimalMark].datedRate}`,
    );
    return;
  }
  let previous: CalendarDate | undefined;
  for (const { written, step } of rates) {
    if (step.from === undefined) {
      if (dated) {
        report(
          context,
          written.span,
          "mixes a rate without a date with dated rates",
          `Give every rate a date, as rate: ${examples[context.decimalMark].datedRate}`,
        );
      }
      continue;
    }
    if (previous !== undefined && compareDates(step.from, previous) <= 0) {
      report(
        context,
        written.span,
        `tags the rate from ${formatDate(step.from)} out of order`,
        "Write the dated rates in ascending date order, one date once",
      );
    }
    if (maturity !== undefined && compareDates(step.from, maturity) >= 0) {
      report(
        context,
        written.span,
        `tags a rate from ${formatDate(step.from)}, which is not before maturity`,
        "Write each rate's date before the maturity date",
      );
    }
    previous = step.from;
  }
}

function readRates(
  context: ReadContext,
  maturity: CalendarDate | undefined,
): readonly RateStep[] | undefined {
  const tagged = writtenOf(context, "rate");
  if (tagged.length === 0) {
    report(
      context,
      context.declarationSpan,
      "has an instrument tag but no rate tag",
      `Add rate: ${examples[context.decimalMark].rate}, or rate: ${examples[context.decimalMark].datedRate} for a rate in force from a date`,
    );
    return undefined;
  }
  const rates = tagged.map((written) => readRateTag(context, written));
  const readable = rates.filter((rate): rate is WrittenRate => rate !== undefined);
  const before = context.issues.length;
  checkRateSteps(context, readable, maturity);
  if (readable.length !== rates.length || context.issues.length !== before) {
    return undefined;
  }
  return readable.map(({ step }) => step);
}

function readFace(context: ReadContext): UnitPrice | undefined {
  const written = requiredTag(context, "face", examples[context.decimalMark].face);
  if (written === undefined) {
    return undefined;
  }
  const amount = parseAmount(written.value, context.decimalMark);
  if (amount === undefined || amount.commodity === "" || amount.quantity <= 0n) {
    report(
      context,
      written.span,
      `tags face "${written.value}", which is not a positive amount with a commodity`,
      `Write face: ${examples[context.decimalMark].face}, the amount one unit repays`,
    );
    return undefined;
  }
  return unitPriceOf(amount);
}

function rejectTags(context: ReadContext, tags: readonly TermTag[], kind: InstrumentKind): void {
  for (const tag of tags) {
    for (const written of writtenOf(context, tag)) {
      report(
        context,
        written.span,
        `is a ${kind} and does not take a ${tag} tag`,
        `Remove the ${tag} tag`,
      );
    }
  }
}

type InterestKind = "deposit" | "bond";

function readInterestTerms(
  context: ReadContext,
  kind: InterestKind,
  maturity: CalendarDate | undefined,
  dayCount: DayCount | undefined,
): InstrumentTerms | undefined {
  rejectTags(context, ["face"], kind);
  const rates = readRates(context, maturity);
  const compounding = readChoice(context, "compounding", compoundings);
  const payout = readChoice(context, "payout", payouts);
  if (compounding !== undefined && payout !== undefined) {
    const payoutTag = writtenOf(context, "payout")[0];
    if (compounding !== "simple" && payout !== "maturity" && payoutTag !== undefined) {
      report(
        context,
        payoutTag.span,
        `tags compounding ${compounding} and payout ${payout}, but interest paid out cannot also compound`,
        "Write compounding: simple, or payout: maturity",
      );
      return undefined;
    }
  }
  if (
    maturity === undefined ||
    dayCount === undefined ||
    rates === undefined ||
    compounding === undefined ||
    payout === undefined
  ) {
    return undefined;
  }
  return { kind, maturity, dayCount, compounding, payout, rates };
}

function readDiscountTerms(
  context: ReadContext,
  maturity: CalendarDate | undefined,
  dayCount: DayCount | undefined,
): InstrumentTerms | undefined {
  rejectTags(context, ["rate", "compounding", "payout"], "bill");
  const face = readFace(context);
  if (maturity === undefined || dayCount === undefined || face === undefined) {
    return undefined;
  }
  return { kind: "bill", maturity, dayCount, face };
}

function readKind(context: ReadContext, kindTag: Metadata): InstrumentKind | undefined {
  const kind = instrumentKinds.find((candidate) => candidate === kindTag.value);
  if (kind === undefined) {
    context.issues.push({
      rule: "unknown-kind",
      message: issueMessage(
        context.account,
        `tags instrument "${kindTag.value}", which is not a kind of instrument`,
        `Write instrument: followed by one of ${oneOf(instrumentKinds)}`,
      ),
      span: kindTag.span,
    });
  }
  return kind;
}

function readTerms(context: ReadContext, kind: InstrumentKind): InstrumentTerms | undefined {
  const maturity = readMaturity(context);
  const dayCount = readChoice(context, "day-count", dayCounts);
  if (kind === "bill") {
    return readDiscountTerms(context, maturity, dayCount);
  }
  return readInterestTerms(context, kind, maturity, dayCount);
}

/** The terms an account declaration's tags give it, or undefined when it has no `instrument` tag. */
export function readInstrumentTerms(
  account: string,
  declaration: DirectiveView,
): TermsReading | undefined {
  const tags = tagsOf(declaration);
  const [kindTag, repeatedKindTag] = tags.get("instrument") ?? [];
  if (kindTag === undefined) {
    return undefined;
  }
  const context: ReadContext = {
    account,
    declarationSpan: { start: declaration.start, end: declaration.end },
    decimalMark: declaration.tables.numberFormat.decimalMark,
    tags,
    issues: [],
  };
  if (repeatedKindTag !== undefined) {
    report(
      context,
      repeatedKindTag.span,
      "tags instrument more than once",
      "Write instrument once, as instrument: deposit, bill or bond",
    );
    return { terms: undefined, issues: context.issues };
  }
  const kind = readKind(context, kindTag);
  const terms = kind === undefined ? undefined : readTerms(context, kind);
  return { terms: context.issues.length === 0 ? terms : undefined, issues: context.issues };
}

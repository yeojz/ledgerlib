import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@ledgerlib/core";
import type { SpanIssue, JournalSet } from "@ledgerlib/core";
import { journalSetOf } from "../../core/test-support/journal-set.js";

const coreAcceptedDirectory = join(import.meta.dirname, "../../core/fixtures/accepted");
const fixturesDirectory = join(import.meta.dirname, "fixtures");
const priceFixturesDirectory = join(fixturesDirectory, "prices");
const lotFixturesDirectory = join(fixturesDirectory, "lots");

/** The name the price journal of a fixture takes in the journal set; the journal's frontmatter names it. */
const priceJournalName = "market";
const focusJournalName = "main";

/** A date after every price and posting of the fixtures that do not choose their own. */
const laterThanEveryFixture = "2025-01-01";

/**
 * Ledger's --now takes a date and no time of day, so each date is midnight
 * and prices written with a time on that date are not yet known.
 */
export type ValuedFixture = {
  readonly name: string;
  readonly journalPath: string;
  /** The price journal ledger reads with --price-db; ours reads it from the set. */
  readonly priceJournalPath: string | undefined;
  readonly nows: readonly string[];
  /** Whether the valued register is compared too; the fixtures without a price have nothing to show. */
  readonly comparesRegister: boolean;
};

type PriceFixtureSettings = {
  readonly nows: readonly string[];
  readonly comparesRegister: boolean;
};

const settingsByFixtureName: Readonly<Record<string, PriceFixtureSettings>> = {
  "31-price-directives.journal": {
    nows: ["2024-01-16", "2024-01-22", laterThanEveryFixture],
    comparesRegister: true,
  },
  "32-price-directives-crlf.journal": {
    nows: ["2024-01-16", "2024-01-22", laterThanEveryFixture],
    comparesRegister: true,
  },
  "holdings.journal": { nows: ["2024-01-04", "2024-01-22", "2024-02-02"], comparesRegister: true },
  "price-chain.journal": {
    nows: ["2024-01-04", "2024-01-18", "2024-02-02"],
    comparesRegister: true,
  },
  "exact-fractions.journal": { nows: ["2024-01-10", "2024-01-18"], comparesRegister: true },
  "exact-fractions-parent.journal": { nows: ["2024-01-18"], comparesRegister: false },
  "zero-price.journal": { nows: ["2024-01-18", "2024-01-25"], comparesRegister: true },
  "price-only-commodity.journal": { nows: ["2024-01-18"], comparesRegister: true },
  "primary-commodities.journal": {
    nows: ["2024-02-01", "2024-04-01"],
    comparesRegister: true,
  },
  "rounds-to-zero.journal": { nows: ["2024-02-01"], comparesRegister: true },
  "bare-amounts.journal": { nows: ["2024-02-01"], comparesRegister: true },
  "same-moment-prices.journal": { nows: ["2024-02-01"], comparesRegister: true },
  "parent-rounds-apart.journal": { nows: ["2024-02-01"], comparesRegister: true },
  "costs-only.journal": {
    nows: ["2024-01-12", "2024-01-25", "2024-02-05", laterThanEveryFixture],
    comparesRegister: true,
  },
  "cost-then-price-same-day.journal": {
    nows: ["2024-01-14", "2024-01-16", laterThanEveryFixture],
    comparesRegister: true,
  },
  "price-then-cost-same-day.journal": {
    nows: ["2024-01-14", "2024-01-16", laterThanEveryFixture],
    comparesRegister: true,
  },
  "fixated-lot-price-and-cost.journal": {
    nows: ["2024-03-01", laterThanEveryFixture],
    comparesRegister: true,
  },
  "fixated-lot-price-and-cost-plain.journal": {
    nows: ["2024-03-01", laterThanEveryFixture],
    comparesRegister: true,
  },
  "fixated-currency-leg.journal": {
    nows: ["2024-03-01", laterThanEveryFixture],
    comparesRegister: true,
  },
  "fixated-lot-price-stays.journal": {
    nows: ["2024-03-01", laterThanEveryFixture],
    comparesRegister: true,
  },
  "cost-commodity-is-primary.journal": {
    nows: ["2024-01-11", "2024-01-21", laterThanEveryFixture],
    comparesRegister: true,
  },
};

const noPriceSettings: PriceFixtureSettings = {
  nows: [laterThanEveryFixture],
  comparesRegister: false,
};

const priceJournalSettings: PriceFixtureSettings = {
  nows: ["2024-01-18", "2024-02-01"],
  comparesRegister: true,
};

export function journalFileNames(directory: string): readonly string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".journal"))
    .toSorted();
}

function fixturesOf(directory: string): readonly ValuedFixture[] {
  return journalFileNames(directory).map((name) => ({
    name,
    journalPath: join(directory, name),
    priceJournalPath: undefined,
    ...(settingsByFixtureName[name] ?? noPriceSettings),
  }));
}

/** Every fixture that is compared byte for byte, valued: the core's accepted fixtures, ours, and the price fixtures. */
export const valuedFixtures: readonly ValuedFixture[] = [
  ...fixturesOf(coreAcceptedDirectory),
  ...fixturesOf(fixturesDirectory),
  ...fixturesOf(priceFixturesDirectory),
  ...fixturesOf(lotFixturesDirectory),
  ...["price-journal", "price-journal-ties"].map((name) => ({
    name,
    journalPath: join(priceFixturesDirectory, name, "personal.journal"),
    priceJournalPath: join(priceFixturesDirectory, name, "market.journal"),
    ...priceJournalSettings,
  })),
];

/** Whether a fixture of the prices directory names its own dates instead of taking the default. */
export function hasOwnSettings(fixtureName: string): boolean {
  return Object.hasOwn(settingsByFixtureName, fixtureName);
}

export const priceFixtureFileNames: readonly string[] = journalFileNames(priceFixturesDirectory);

export type LoadedSet = {
  readonly set: JournalSet;
  /** What the parser reported for every journal of the set. */
  readonly parseDiagnostics: readonly SpanIssue[];
};

export function loadValuedSet(fixture: ValuedFixture): LoadedSet {
  const sources: [string, string][] = [[focusJournalName, fixture.journalPath]];
  if (fixture.priceJournalPath !== undefined) {
    sources.push([priceJournalName, fixture.priceJournalPath]);
  }
  const parsed = sources.map(([name, path]) => ({
    name,
    ...parse(readFileSync(path, "utf8")),
  }));
  return {
    set: journalSetOf(new Map(parsed.map((each) => [each.name, each])), focusJournalName),
    parseDiagnostics: parsed.flatMap(({ diagnostics }) => diagnostics),
  };
}

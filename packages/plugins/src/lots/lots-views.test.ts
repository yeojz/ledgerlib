import fc from "fast-check";
import type { Amount, CalendarDate, ParseResult, PostingView, RunResult } from "@ledgerlib/core";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import type { Rational } from "../rational/rational.js";
import { lotsKey, lotsPlugin } from "./lots.js";
import type { Disposal, Lots } from "./lots.js";
import { lotsCases } from "../../test-support/lots-cases.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "lots-views");

/*
 * The lots plugin over views and columns gives the outputs saved on main while it was compared
 * with its frozen tree-based reference: every diagnostic, every
 * disposals annotation, asked by view, and every open lot, disposal and acquisition of the
 * plugin service. A posting a lot or disposal holds is saved by its offsets and account.
 */

const parameters = propertyParameters(process.env);

const base = [accountsPlugin, commoditiesPlugin, balancingPlugin];
const host = createHost({ plugins: [...base, lotsPlugin] });

type Held = { readonly start: number; readonly end: number; readonly account: string };

type LotLike = {
  readonly account: string;
  readonly commodity: string;
  readonly quantity: Amount;
  readonly price:
    | { readonly commodity: string; readonly perUnit: Rational; readonly fixated: boolean }
    | undefined;
  readonly basis: { readonly commodity: string; readonly perUnit: Rational } | undefined;
  readonly date: CalendarDate;
  readonly note: string | undefined;
  readonly acquiredBy: Held;
};

type ExactLike = { readonly commodity: string; readonly quantity: Rational } | undefined;

type DisposalLike = {
  readonly posting: Held;
  readonly date: CalendarDate;
  readonly lot: LotLike;
  readonly quantity: Amount;
  readonly proceeds: ExactLike;
  readonly basis: ExactLike;
  readonly gain: ExactLike;
};

type LotsLike = {
  readonly openLots: () => readonly LotLike[];
  readonly disposals: () => readonly DisposalLike[];
  readonly acquisitions: () => readonly LotLike[];
};

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly openLots: unknown;
  readonly disposals: unknown;
  readonly acquisitions: unknown;
  readonly annotations: readonly (readonly [string, unknown])[];
};

const plainAmount = ({ quantity, scale, commodity }: Amount): unknown => [
  String(quantity),
  scale,
  commodity,
];

const plainRational = ({ numerator, denominator }: Rational): string =>
  `${String(numerator)}/${String(denominator)}`;

const plainExact = (value: ExactLike): unknown =>
  value === undefined ? undefined : [value.commodity, plainRational(value.quantity)];

const plainHeld = ({ start, end, account }: Held): unknown => [start, end, account];

function plainLot(lot: LotLike): unknown {
  return {
    account: lot.account,
    commodity: lot.commodity,
    quantity: plainAmount(lot.quantity),
    price:
      lot.price === undefined
        ? undefined
        : [lot.price.commodity, plainRational(lot.price.perUnit), lot.price.fixated],
    basis:
      lot.basis === undefined ? undefined : [lot.basis.commodity, plainRational(lot.basis.perUnit)],
    date: lot.date,
    note: lot.note,
    acquiredBy: plainHeld(lot.acquiredBy),
  };
}

function plainDisposal(disposal: DisposalLike): unknown {
  return {
    posting: plainHeld(disposal.posting),
    date: disposal.date,
    lot: plainLot(disposal.lot),
    quantity: plainAmount(disposal.quantity),
    proceeds: plainExact(disposal.proceeds),
    basis: plainExact(disposal.basis),
    gain: plainExact(disposal.gain),
  };
}

const plainDisposals = (disposals: readonly DisposalLike[] | undefined): unknown =>
  disposals?.map(plainDisposal);

// A posting's disposals from the plugin service, by its row; undefined when it closed none, as the
// lots/disposals column gave before it was removed, so the saved outputs read the same.
function disposalsAt(lots: Lots, view: PostingView): readonly Disposal[] | undefined {
  const closed = lots.disposals().filter((disposal) => disposal.posting.row === view.row);
  return closed.length === 0 ? undefined : closed;
}

function serviceOutcome(lots: LotsLike): Pick<Outcome, "openLots" | "disposals" | "acquisitions"> {
  return {
    openLots: lots.openLots().map(plainLot),
    disposals: lots.disposals().map(plainDisposal),
    acquisitions: lots.acquisitions().map(plainLot),
  };
}

async function outcomeOf(parsed: ParseResult): Promise<Outcome> {
  const result = await host.run(journalSetOf(parsed));
  const annotations: (readonly [string, unknown])[] = [];
  const views = result.use(journalTablesKey).transactions.flatMap((entry) => entry.postings);
  const lots = result.use(lotsKey);
  for (const view of views) {
    annotations.push([`view ${String(view.start)}`, plainDisposals(disposalsAt(lots, view))]);
  }
  return {
    diagnostics: result.diagnostics,
    ...serviceOutcome(result.use(lotsKey)),
    annotations,
  };
}

async function expectSaved(source: string): Promise<Outcome> {
  const actual = await outcomeOf(parse(source));
  saved.expect(actual);
  return actual;
}
const accounts = ["Assets:Broker", "Assets:Broker:Margin", "Assets:Deposits"] as const;
const methods = ["fifo", "lifo", "strict", "unknown"] as const;

// Mostly small, so sales meet the lots before them; sometimes past 2^53.
const quantities = fc.oneof(
  { arbitrary: fc.bigInt({ min: -9n, max: 12n }), weight: 6 },
  { arbitrary: fc.bigInt({ min: 2n ** 53n, max: 2n ** 60n }), weight: 1 },
  { arbitrary: fc.bigInt({ min: -(2n ** 60n), max: -(2n ** 53n) }), weight: 1 },
);

const priceText = fc.oneof(
  {
    arbitrary: fc.integer({ min: 0, max: 30 }).map((whole) => `${String(whole)}.00 USD`),
    weight: 5,
  },
  {
    arbitrary: fc.bigInt({ min: 2n ** 53n, max: 2n ** 56n }).map((big) => `${String(big)} USD`),
    weight: 1,
  },
);

const days = fc
  .integer({ min: 1, max: 28 })
  .map((day) => `2024-01-${String(day).padStart(2, "0")}`);

// Rare, so most sales are left to the booking method and some name a lot.
function rarely<Value>(arbitrary: fc.Arbitrary<Value>): fc.Arbitrary<Value | undefined> {
  return fc.oneof({ arbitrary: fc.constant(undefined), weight: 4 }, { arbitrary, weight: 1 });
}

const lotPostings = fc
  .record({
    account: fc.constantFrom(...accounts),
    quantity: quantities,
    commodity: fc.constantFrom("ACME", "BETA"),
    lotPrice: rarely(fc.tuple(priceText, fc.boolean())),
    lotDate: rarely(days),
    lotNote: rarely(fc.constantFrom("first", "second")),
    cost: fc.option(fc.tuple(priceText, fc.boolean()), { nil: undefined }),
  })
  .map(({ account, quantity, commodity, lotPrice, lotDate, lotNote, cost }) => {
    const lot = [
      lotPrice === undefined ? "" : ` {${lotPrice[1] ? "=" : ""}${lotPrice[0]}}`,
      lotDate === undefined ? "" : ` [${lotDate}]`,
      lotNote === undefined ? "" : ` (${lotNote})`,
    ].join("");
    const costText = cost === undefined ? "" : ` ${cost[1] ? "@@" : "@"} ${cost[0]}`;
    return `    ${account}    ${String(quantity)} ${commodity}${lot}${costText}`;
  });

const lotTransactions = fc
  .record({
    day: days,
    postings: fc.array(lotPostings, { minLength: 1, maxLength: 3 }),
    // An elided posting to a lots account fills every commodity the others leave over.
    elided: fc.option(fc.constantFrom("Assets:Bank:Checking", ...accounts), { nil: undefined }),
  })
  .map(({ day, postings, elided }) =>
    [
      `${day} Example`,
      ...postings,
      elided === undefined ? "    Equity:Opening    0 USD" : `    ${elided}`,
    ].join("\n"),
  );

/** Booking tags, costs, lot prices, dates and notes, quantities past 2^53, several lots closed per posting. */
const lotsJournals = fc
  .record({
    tags: fc.array(fc.option(fc.constantFrom(...methods), { nil: undefined }), {
      minLength: accounts.length,
      maxLength: accounts.length,
    }),
    instrument: fc.boolean(),
    transactions: fc.array(lotTransactions, { minLength: 1, maxLength: 10 }),
  })
  .map(({ tags, instrument, transactions }) => {
    const declarations = accounts.map((account, index) => {
      const tag = tags[index];
      const booking = tag === undefined ? "" : `  ; booking: ${tag}`;
      const marked =
        instrument && account === "Assets:Deposits" ? "\n    ; instrument: deposit" : "";
      return `account ${account}${booking}${marked}`;
    });
    return [...declarations, "", transactions.join("\n\n"), ""].join("\n");
  });

describe("lots over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s", async (path) => {
    await expectSaved(readFixture(path));
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(source);
  });

  it.each(lotsCases)("gives its saved results for %s", async (_, source) => {
    const outcome = await expectSaved(source);
    expect(outcome.acquisitions).not.toEqual([]);
  });

  it("reaches disposals, several lots per posting, quantities past 2^53 and diagnostics under every booking method", async () => {
    await fc.assert(
      fc.asyncProperty(lotsJournals, async (source) => {
        const outcome = await outcomeOf(parse(source));
        tally(outcome);
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only journals without lots.
    expect(exercised.disposals).toBeGreaterThan(parameters.numRuns / 4);
    expect(exercised.severalPerPosting).toBeGreaterThan(parameters.numRuns / 20);
    expect(exercised.pastSafeIntegers).toBeGreaterThan(parameters.numRuns / 20);
    expect(exercised.diagnosed).toBeGreaterThan(parameters.numRuns / 20);
  });
});

const exercised = { disposals: 0, severalPerPosting: 0, pastSafeIntegers: 0, diagnosed: 0 };

function tally(outcome: Outcome): void {
  const annotated = outcome.annotations.map(([, value]) => value);
  const lengths = annotated.map((value) => (Array.isArray(value) ? value.length : 0));
  if (lengths.some((length) => length > 0)) {
    exercised.disposals += 1;
  }
  if (lengths.some((length) => length > 1)) {
    exercised.severalPerPosting += 1;
  }
  if (/\d{16,}/.test(JSON.stringify(outcome.disposals))) {
    exercised.pastSafeIntegers += 1;
  }
  if (outcome.diagnostics.some((diagnostic) => diagnostic.code.startsWith("lots/"))) {
    exercised.diagnosed += 1;
  }
}

// Every posting at the same offsets in each journal, with a different quantity sold.
const journalOf = (sold: string): ParseResult =>
  parse(
    [
      "account Assets:Broker  ; booking: fifo",
      "",
      "2024-01-10 Buy",
      "    Assets:Broker    5 ACME @ 10.00 USD",
      "    Assets:Bank:Checking",
      "",
      "2024-02-10 Sell",
      `    Assets:Broker    -${sold} ACME @ 12.00 USD`,
      "    Assets:Bank:Checking",
      "",
    ].join("\n"),
  );

describe("lots over views and columns, across a journal set", () => {
  it("puts each journal's disposals in its own column", async () => {
    // Both journals put every posting at the same offsets with different quantities, so a
    // disposal written to or read from the wrong journal's column would show.
    const main = journalOf("1");
    const other = journalOf("4");
    const set = journalSetOf(
      new Map([
        ["main", main],
        ["other", other],
      ]),
    );
    const result = await host.run(set);
    const journals: unknown[] = [];
    for (const name of ["main", "other"]) {
      const views = result
        .useIn(name, journalTablesKey)
        .transactions.flatMap((transaction) => transaction.postings);
      expect(views).toHaveLength(4);
      journals.push({
        ...serviceOutcome(result.useIn(name, lotsKey)),
        annotations: views.map((view) => [
          view.start,
          plainDisposals(disposalsAt(result.useIn(name, lotsKey), view)),
        ]),
      });
    }
    const sale = result
      .useIn("other", journalTablesKey)
      .transactions.flatMap((transaction) => transaction.postings)[2];
    expect(
      sale === undefined
        ? undefined
        : disposalsAt(result.useIn("other", lotsKey), sale)?.map(
            (disposal) => disposal.quantity.quantity,
          ),
    ).toEqual([-4n]);
    saved.expect({ diagnostics: result.diagnostics, journals });
  });
});

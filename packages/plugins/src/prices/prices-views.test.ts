import * as fc from "fast-check";
import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { JournalSet, RunResult } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { instrumentsPlugin } from "../instruments/instruments.js";
import { journalReferencesPlugin } from "../journal-references/journal-references.js";
import { lotsPlugin } from "../lots/lots.js";
import { registerPlugin } from "../register/register.js";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { priceOptionsKey } from "./price-options.js";
import { priceTableKey } from "./price-table.js";
import type { Price, PriceMoment, PriceTable } from "./price-table.js";
import { pricesForTable, pricesPlugin } from "./prices.js";
import { instrumentsCases } from "../../test-support/instruments-cases.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { propertyParameters } from "../../../core/test-support/property-parameters.js";
import { edgeCases, fixtures, readFixture } from "../../../core/test-support/parity-journals.js";
import { join } from "node:path";
import { savedOutputs } from "../../../core/test-support/saved-outputs.js";

const saved = savedOutputs(join(import.meta.dirname, "../../test-support/saved"), "prices-views");

/*
 * The prices plugin over views and columns gives the outputs saved on main while it was
 * compared with its frozen tree-based reference, running with the live
 * consumers. Every diagnostic, the prices each journal's table is given, in order, since that
 * order decides ties, the table's answers for every commodity and pair at every price moment,
 * and what the valued reports print are saved.
 */

const parameters = propertyParameters(process.env);

const consumers = [
  tagsPlugin,
  accountsPlugin,
  commoditiesPlugin,
  balancingPlugin,
  uuidPlugin,
  journalReferencesPlugin,
  lotsPlugin,
  instrumentsPlugin,
  registerPlugin,
  balancePlugin,
];
const moved = createHost({ plugins: [pricesPlugin, ...consumers] });

function attempt(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}

// The one place the test reads the moved plugin's input to the table.
function movedPricesOf(result: RunResult, name: string): readonly Price[] {
  const from = result.useIn(name, priceOptionsKey).from;
  return pricesForTable(
    result.useIn(name, journalTablesKey),
    from.map((other) => result.useIn(other, journalTablesKey)),
  );
}

const dayBefore = ({ date, time }: PriceMoment): PriceMoment => ({
  date: { ...date, day: date.day - 1 },
  time,
});

/** Every price moment, the moment before each, and moments before and after them all. */
function momentsOf(prices: readonly Price[]): readonly PriceMoment[] {
  const moments = new Map<string, PriceMoment>();
  const add = (moment: PriceMoment): void => {
    moments.set(JSON.stringify(moment), moment);
  };
  add({ date: { year: 1900, month: 1, day: 1 }, time: { hour: 0, minute: 0, second: 0 } });
  add({ date: { year: 2999, month: 12, day: 31 }, time: { hour: 23, minute: 59, second: 59 } });
  for (const price of prices.slice(0, 12)) {
    add(price.moment);
    add(dayBefore(price.moment));
  }
  return [...moments.values()];
}

const quantity = { numerator: 3n, denominator: 1n };

function answersOf(table: PriceTable, moments: readonly PriceMoment[]): unknown {
  const commodities = [...table.commodities].slice(0, 8);
  return {
    commodities: [...table.commodities],
    priceCommodities: [...table.priceCommodities],
    latest: moments.map((at) => commodities.map((commodity) => table.latest(commodity, at))),
    convert: moments.map((at) =>
      commodities.map((from) =>
        commodities.map((to) => table.convert(quantity, from, to, at) ?? null),
      ),
    ),
  };
}

type Outcome = {
  readonly diagnostics: RunResult["diagnostics"];
  readonly journals: unknown;
  readonly reports: unknown;
};

function outcomeOf(
  set: JournalSet,
  result: RunResult,
  pricesOf: (name: string) => readonly Price[],
  momentsFor: (name: string) => readonly PriceMoment[],
): Outcome {
  return {
    diagnostics: result.diagnostics,
    journals: [...set.journals.keys()].map((name) => ({
      prices: pricesOf(name),
      answers: answersOf(result.useIn(name, priceTableKey), momentsFor(name)),
    })),
    reports: [
      ...[[], ["-V"], ["-X", "SGD"], ["-X", "$"]].flatMap((flags) => [
        attempt(() => {
          const register = result.report("register", [...flags, "--now", "2026-12-31"]);
          return [register.text, register.rows];
        }),
        attempt(() => {
          const balance = result.report("balance", [...flags, "--now", "2026-06-30"]);
          return [balance.text, balance.rows];
        }),
      ]),
      attempt(() => result.report("balance", ["-V", "--flat", "--now", "2026-01-01"]).text),
      ...["2026-04-15", "2027-01-15"].map((now) =>
        attempt(() => result.report("instruments", ["--now", now]).text),
      ),
    ],
  };
}

async function expectSaved(set: JournalSet): Promise<Outcome> {
  const actual = await outcomeOfSet(set);
  saved.expect(actual);
  return actual;
}

async function outcomeOfSet(set: JournalSet): Promise<Outcome> {
  const result = await moved.run(set);
  const movedPrices = new Map(
    [...set.journals.keys()].map((name) => [name, movedPricesOf(result, name)]),
  );
  const momentsFor = (name: string): readonly PriceMoment[] =>
    momentsOf(movedPrices.get(name) ?? []);
  return outcomeOf(set, result, (name) => movedPrices.get(name) ?? [], momentsFor);
}

function setOf(sources: Readonly<Record<string, string>>, focus?: string): JournalSet {
  return journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
}

const frontmatter = (from: readonly string[]): string =>
  `#ledgerlib option prices from ${JSON.stringify(from)}\n`;
/*
 * Journals for the generator. Commodity names come in slots of one width, and every line form
 * has one width for one pick of names, so journals drawn from one skeleton put their price
 * lines and amounts at the same offsets, and prices read from the wrong journal's rows would
 * look plausible. Journal names have one width too, so a `from` list does not move them. One
 * slot names both a commodity and the accounts posted to.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const nameSlots: readonly (readonly string[])[] = [
  ["SGD", "USD"],
  ["EUR", "GBP"],
  ["ACME", "ACMF"],
  ["Cash", "Bank"],
  ["$", "€"],
];
const otherSlot = (slot: number): number => (slot + 1) % nameSlots.length;

type Pick = { readonly name: (slot: number) => string };

// Every form of a price line has one width for one pick of names.
const priceForms: readonly ((pick: Pick, slot: number, day: string) => string)[] = [
  (pick, slot, day) => `P 2026-01-${day} ${pick.name(slot)} 5.00000 ${pick.name(otherSlot(slot))}`,
  (pick, slot, day) =>
    `P 2026-01-${day} 12:00:00 ${pick.name(slot)} 4 ${pick.name(otherSlot(slot))}`,
  (pick, slot, day) => `P 2026-01-${day} ${pick.name(otherSlot(slot))} 0.25 ${pick.name(slot)}`,
  (pick, slot, day) => `P 2026-01-${day} ${pick.name(slot)} 5 ${pick.name(slot)}`,
  (pick, slot, day) => `P 2026-01-${day} ${pick.name(slot)} 20`,
  (pick, slot, day) =>
    `P 2026-01-${day} ${pick.name(slot)} 123456789012345678.5 ${pick.name(otherSlot(slot))}`,
];

// Every form of a posting has one width for one pick of names.
const postingForms: readonly ((pick: Pick, slot: number) => string)[] = [
  (pick, slot) => `10.00 ${pick.name(slot)}`,
  () => "10",
  (pick, slot) => `2 ${pick.name(slot)} @ 5.000 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `-2 ${pick.name(slot)} @ 6 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `2 ${pick.name(slot)} @@ 1,000 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `-3 ${pick.name(slot)} @@ 10 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `2 ${pick.name(slot)} @ =5 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `2 ${pick.name(slot)} @@ =9 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `2 ${pick.name(slot)} {5.0000 ${pick.name(otherSlot(slot))}}`,
  (pick, slot) => `2 ${pick.name(slot)} {=5 ${pick.name(otherSlot(slot))}}`,
  (pick, slot) =>
    `2 ${pick.name(slot)} {=5 ${pick.name(otherSlot(slot))}} @ 6 ${pick.name(otherSlot(slot))}`,
  (pick, slot) =>
    `2 ${pick.name(slot)} {5 ${pick.name(otherSlot(slot))}} @ 7 ${pick.name(otherSlot(otherSlot(slot)))}`,
  (pick, slot) =>
    `0 ${pick.name(slot)} {5 ${pick.name(otherSlot(slot))}} @ 6 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `0 ${pick.name(slot)} @ 6 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `123456789012345678.25 ${pick.name(slot)} @ 3 ${pick.name(otherSlot(slot))}`,
  (pick, slot) => `3 ${pick.name(slot)} @@ 123456789012345678.5 ${pick.name(otherSlot(slot))}`,
];

type PriceShape = {
  readonly slot: number;
  readonly form: number;
  /** Before every transaction, between them, or after them all. */
  readonly at: 0 | 1 | 2;
  readonly day: 0 | 1;
};

type PostingShape = { readonly slot: number; readonly form: number };

type TransactionShape = {
  readonly first: PostingShape;
  readonly second: PostingShape;
  readonly elided: boolean;
  readonly month: number;
};

type JournalShape = {
  /** Places in `journalNames` that this journal's `from` names, any of them perhaps itself. */
  readonly from: readonly number[];
  readonly prices: readonly PriceShape[];
  readonly transactions: readonly TransactionShape[];
};

const priceShape: fc.Arbitrary<PriceShape> = fc.record({
  slot: fc.nat({ max: nameSlots.length - 1 }),
  form: fc.nat({ max: priceForms.length - 1 }),
  at: fc.constantFrom(0, 1, 1, 2),
  day: fc.constantFrom(0, 1),
});

const postingShape: fc.Arbitrary<PostingShape> = fc.record({
  slot: fc.nat({ max: nameSlots.length - 1 }),
  form: fc.nat({ max: postingForms.length - 1 }),
});

const skeleton: fc.Arbitrary<JournalShape> = fc.record({
  from: fc.array(fc.nat({ max: journalNames.length - 1 }), { maxLength: 2 }),
  prices: fc.array(priceShape, { maxLength: 6 }),
  transactions: fc.array(
    fc.record({
      first: postingShape,
      second: postingShape,
      elided: fc.boolean(),
      month: fc.nat({ max: 2 }),
    }),
    { minLength: 1, maxLength: 5 },
  ),
});

function picker(variants: readonly number[]): Pick {
  // One variant per slot for the whole journal, so a price line names what is posted.
  return {
    name: (at) => {
      const spellings = nameSlots[at] ?? [""];
      return spellings[(variants[at] ?? 0) % spellings.length] ?? "";
    },
  };
}

function priceText(shape: PriceShape, pick: Pick): string {
  const day = shape.day === 0 ? "01" : "10";
  return `${(priceForms[shape.form] ?? priceForms[0])?.(pick, shape.slot, day) ?? ""}\n`;
}

function postingText(shape: PostingShape, pick: Pick): string {
  return (postingForms[shape.form] ?? (() => "10"))(pick, shape.slot);
}

function transactionText(shape: TransactionShape, pick: Pick): string {
  // The account shares its name with the commodity of its slot, so names are interned in
  // either order and an index alone says nothing about which is a commodity.
  const first = `${pick.name(shape.first.slot)}  ${postingText(shape.first, pick)}`;
  const second = shape.elided
    ? "Equity:Opening"
    : `Equity:Opening  ${postingText(shape.second, pick)}`;
  return [`2026-0${String(1 + shape.month)}-10 Item`, `    ${first}`, `    ${second}`, ""].join(
    "\n",
  );
}

function journalText(shape: JournalShape, variants: readonly number[]): string {
  const pick = picker(variants);
  const prices = (at: number): string[] =>
    shape.prices.filter((price) => price.at === at).map((price) => priceText(price, pick));
  const transactions = shape.transactions.map((transaction) => transactionText(transaction, pick));
  const middle = Math.ceil(transactions.length / 2);
  const from = shape.from.map((at) => journalNames[at] ?? "alpha");
  return [
    ...(from.length === 0 ? [] : [frontmatter(from)]),
    ...prices(0),
    ...transactions.slice(0, middle),
    ...prices(1),
    ...transactions.slice(middle),
    ...prices(2),
  ].join("\n");
}

const journalSets: fc.Arbitrary<{ readonly sources: Record<string, string>; focus: string }> = fc
  .record({
    count: fc.constantFrom(1, 2, 2, 3),
    same: fc.boolean(),
    skeletons: fc.array(skeleton, { minLength: 3, maxLength: 3 }),
    variants: fc.array(fc.array(fc.nat({ max: 1 }), { minLength: nameSlots.length }), {
      minLength: 3,
      maxLength: 3,
    }),
    focus: fc.nat(),
  })
  .map(({ count, same, skeletons, variants, focus }) => {
    const names = journalNames.slice(0, count);
    const sources = Object.fromEntries(
      names.map((name, index) => {
        const shape = (same ? skeletons[0] : skeletons[index]) as JournalShape;
        return [name, journalText(shape, variants[index] as number[])];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });

const transaction = (date: string, lines: readonly string[]): string =>
  [`${date} Item`, ...lines.map((line) => `    ${line}`), ""].join("\n");

const identicalOffsets: Readonly<Record<string, string>> = {
  alpha: [
    frontmatter(["bravo"]),
    "P 2026-01-01 ACME 5.00 SGD",
    transaction("2026-01-10", ["Assets:Broker  2 ACME @ 6.00 SGD", "Assets:Cash"]),
  ].join("\n"),
  bravo: [
    frontmatter(["alpha"]),
    "P 2026-01-01 ACMF 7.00 USD",
    transaction("2026-01-10", ["Assets:Broker  2 ACMF @ 8.00 USD", "Assets:Cash"]),
  ].join("\n"),
};

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "costs, lot prices and price lines in commodities no posting amount writes",
    {
      main: [
        "P 2026-01-01 ACME 5.00000 JPY",
        "",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ 5.000 EUR", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  2 ACME {5.0000 GBP}", "Assets:Cash"]),
        transaction("2026-01-12", ["Assets:Broker  2 ACME @@ 1,000 CHF", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a posting amount with no commodity beside priced ones",
    {
      main: [
        transaction("2026-01-10", ["Assets:Cash  10", "Equity:Opening  -10"]),
        transaction("2026-01-11", ["Assets:Broker  2 ACME @ 5 SGD", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a cost or lot price with no commodity, which the core rejects",
    {
      main: [
        transaction("2026-01-10", ["Assets:Broker  10 ACME @ 5", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  10 @ 5 SGD", "Assets:Cash"]),
        transaction("2026-01-12", ["Assets:Broker  10 ACME {5}", "Assets:Cash"]),
        transaction("2026-01-13", ["Assets:Broker  2 ACME @ 5 SGD", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a price line whose price has no commodity",
    {
      main: [
        "P 2026-01-01 ACME 20",
        transaction("2026-01-10", ["Assets:Broker  2 ACME", "Equity:Opening  -40"]),
      ].join("\n"),
    },
  ],
  [
    "a fixated lot price beside a cost records nothing",
    {
      main: transaction("2026-01-10", ["Assets:Broker  2 ACME {=$20} @ $21", "Assets:Cash"]),
    },
  ],
  [
    "a fixated cost alone records its price",
    {
      main: [
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ =$21", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  2 ACME @@ =$50", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "a zero quantity falls back to its lot price",
    {
      main: [
        transaction("2026-01-10", ["Assets:Broker  0 ACME {$5} @ $6", "Assets:Cash  $0"]),
        transaction("2026-01-11", ["Assets:Broker  0 ACME @ $6", "Assets:Cash  $0"]),
        transaction("2026-01-12", ["Assets:Broker  0 ACME @@ $6", "Assets:Cash  $-6"]),
        transaction("2026-01-13", [
          "Assets:Broker  0.0000000000000000 ACME @ $5",
          "Assets:Cash  $0",
        ]),
        transaction("2026-01-14", [
          "Assets:Broker  0.0000000000000000 ACME {$5} @ $6",
          "Assets:Cash  $0",
        ]),
      ].join("\n"),
    },
  ],
  [
    "total costs on purchases and sales, divided by the quantity's magnitude",
    {
      main: [
        transaction("2026-01-10", ["Assets:Broker  3 ACME @@ $10", "Assets:Cash"]),
        transaction("2026-01-11", ["Assets:Broker  -7 ACME @@ $10", "Assets:Cash"]),
      ].join("\n"),
    },
  ],
  [
    "quantities, costs and prices past fifteen digits",
    {
      main: [
        "P 2026-01-01 ACME 123456789012345678.5 SGD",
        transaction("2026-01-10", [
          "Assets:Broker  123456789012345678.25 ACME @ 3 SGD",
          "Assets:Cash",
        ]),
        transaction("2026-01-11", [
          "Assets:Broker  3 ACME @@ 123456789012345678.5 SGD",
          "Assets:Cash",
        ]),
        transaction("2026-01-12", [
          "Assets:Broker  2 ACME {123456789012345678.75 SGD}",
          "Assets:Cash",
        ]),
      ].join("\n"),
    },
  ],
  [
    "price lines before, between and after transactions, tied with costs",
    {
      main: [
        "P 2026-01-10 ACME $1",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ SGD 2", "Assets:Cash"]),
        "P 2026-01-10 ACME EUR 3",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ $4", "Assets:Cash"]),
        "P 2026-01-10 ACME SGD 5",
        "P 2026-01-10 ACME $6",
      ].join("\n"),
    },
  ],
  [
    "a lot price and a cost in different commodities",
    {
      main: transaction("2026-01-10", ["Assets:Broker  2 ACME {$5} @ EUR 6", "Assets:Cash"]),
    },
  ],
  [
    "a lot with a date and a note beside a cost",
    {
      main: transaction("2026-01-10", [
        "Assets:Broker  2 ACME {$5} [2026-01-01] (note) @ $6",
        "Assets:Cash",
      ]),
    },
  ],
  [
    "a price journal gives its price lines only, never its costs",
    {
      main: [
        frontmatter(["market"]),
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ $5", "Assets:Cash"]),
      ].join("\n"),
      market: [
        "P 2026-01-10 ACME $7",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ EUR 8", "Assets:Cash"]),
        "P 2026-01-10 ACME 9 ACME",
        "P 2026-01-10 12:00:00 ACME EUR 10",
      ].join("\n"),
    },
  ],
  [
    "two price journals in from order, ahead of the journal's own lines",
    {
      main: [frontmatter(["second", "first"]), "P 2026-01-15 ACME $1.00", ""].join("\n"),
      first: "P 2026-01-15 ACME EUR 2\n",
      second: "P 2026-01-15 ACME SGD 3\nP 2026-01-15 ACME $4\n",
    },
  ],
  [
    "an account named P posted before the first price line",
    {
      main: [
        transaction("2026-01-10", ["P  2 ACME @ $5", "Assets:Cash"]),
        "P 2026-01-11 ACME $6",
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      main: [
        "P 2026-01-01 ACME $5",
        transaction("2026-01-10", ["Assets:Broker  2 ACME @ $6", "Assets:Cash"]),
      ]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
  ["two journals at identical offsets that name each other", identicalOffsets],
];

describe("prices over views and columns", () => {
  it.each(fixtures)("gives its saved results for %s alone", async (path) => {
    await expectSaved(setOf({ main: readFixture(path) }));
  });

  it.each(fixtures)("gives its saved results for %s beside itself", async (path) => {
    const source = readFixture(path);
    await expectSaved(
      setOf({ alpha: `${frontmatter(["bravo"])}${source}`, bravo: source }, "alpha"),
    );
  });

  it.each(edgeCases)("gives its saved results for %s", async (_, source) => {
    await expectSaved(setOf({ main: source }));
  });

  it.each(instrumentsCases.map((entry) => [entry.name, entry.source] as const))(
    "gives its saved results for the instruments case %s",
    async (_, source) => {
      await expectSaved(setOf({ main: source }));
    },
  );

  it.each(handCases)("gives its saved results for %s", async (_, sources) => {
    for (const focus of Object.keys(sources)) {
      await expectSaved(setOf(sources, focus));
    }
  });

  it("reads each journal's own prices at identical offsets", async () => {
    expect(identicalOffsets["alpha"]?.length).toBe(identicalOffsets["bravo"]?.length);
    const outcome = await expectSaved(setOf(identicalOffsets));
    const [alpha, bravo] = outcome.journals as readonly { readonly prices: readonly Price[] }[];
    // Each reads the other's price line first, then its own line and cost.
    expect(alpha?.prices.map((price) => price.commodity)).toEqual(["ACMF", "ACME", "ACME"]);
    expect(bravo?.prices.map((price) => price.commodity)).toEqual(["ACME", "ACMF", "ACMF"]);
  });

  it("records a price in the empty commodity from a price line", async () => {
    const result = await moved.run(setOf({ main: handCases[3]?.[1]["main"] ?? "" }));
    const prices = movedPricesOf(result, "main");
    expect(prices.map((price) => [price.commodity, price.price.commodity])).toEqual([["ACME", ""]]);
  });

  it("reaches costs and prices, others' lines and every rule on generated journal sets", async () => {
    const exercised = new Map<string, number>();
    const count = (what: string): void => {
      exercised.set(what, (exercised.get(what) ?? 0) + 1);
    };
    await fc.assert(
      fc.property(journalSets, async ({ sources, focus }) => {
        const set = setOf(sources, focus);
        const outcome = await outcomeOfSet(set);
        const texts = Object.values(sources);
        if (texts.length > 1 && texts.every((text) => text.length === texts[0]?.length)) {
          count("same-offsets");
        }
        const journals = outcome.journals as readonly { readonly prices: readonly Price[] }[];
        const ownPrices = (name: string): number => (sources[name]?.match(/^P /gm) ?? []).length;
        for (const [at, name] of Object.keys(sources).entries()) {
          const given = journals[at]?.prices.length ?? 0;
          if (given > 0 && /^ {4}.* @/m.test(sources[name] ?? "")) {
            count("costs-and-prices");
          }
          if (given > ownPrices(name)) {
            count("more-than-own-lines");
          }
        }
        for (const code of new Set(outcome.diagnostics.map((found) => found.code))) {
          count(code);
        }
      }),
      parameters,
    );
    // The generator must reach what the move could get wrong, not only plain journals.
    const atLeast = (what: string, share: number): void => {
      expect(exercised.get(what) ?? 0, what).toBeGreaterThan(parameters.numRuns * share);
    };
    atLeast("same-offsets", 1 / 10);
    atLeast("costs-and-prices", 1 / 4);
    atLeast("more-than-own-lines", 1 / 4);
    for (const code of [
      "prices/self-price",
      "prices/price-journal-is-self",
      "prices/unknown-price-journal",
    ]) {
      atLeast(code, 1 / 40);
    }
  });
});

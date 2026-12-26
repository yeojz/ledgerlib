import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, definePlugin, journalTablesKey, parse } from "@ledgerlib/core";
import type { Plugin, PostingView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { instrumentsCases, instrumentsOutcome } from "../../test-support/instruments-cases.js";
import { accountTreeKey, accountsPlugin } from "../accounts/accounts.js";
import type { TreeAccount } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { lotsKey, lotsPlugin } from "../lots/lots.js";
import type { Disposal, Lot, Lots } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { instrumentsKey, instrumentsPlugin } from "./instruments.js";

/*
 * Instruments reads the lots plugin service, which now works over views and columns.
 * Its placements, diagnostics and reports, and the lots report, were recorded before the
 * move, while lots still held tree objects, and must stay as recorded.
 */

const recorded = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../test-support/instruments-recorded.json"), "utf8"),
) as Record<string, unknown>;

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    pricesPlugin,
    tagsPlugin,
    lotsPlugin,
    instrumentsPlugin,
  ],
});

describe("instruments over the lots service", () => {
  it.each(instrumentsCases)(
    "gives what was recorded for $name",
    async ({ name, source, dates }) => {
      const result = await host.run(journalSetOf(parse(source)));
      expect(instrumentsOutcome(result, dates)).toEqual(recorded[name]);
    },
  );
});

const placementLines = (amount: string) => [
  "2026-01-15 Place",
  `  Assets:Deposits:Term  ${amount}`,
  "  Assets:Bank:Checking",
  "",
];

// Instruments asks for lots, and so checks them, only when an account has instrument terms.
const journalWithAPlacement = (amount: string) =>
  parse(
    [
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "  ; day-count: act/365",
      "  ; compounding: simple",
      "  ; payout: maturity",
      "  ; rate: 2026-01-01 3%",
      "",
      ...placementLines(amount),
    ].join("\n"),
  );

function lotOf(acquiredBy: PostingView): Lot {
  return {
    account: acquiredBy.account,
    commodity: "SGD",
    quantity: { quantity: 100_000n, scale: 2, commodity: "SGD" },
    price: undefined,
    basis: undefined,
    date: { year: 2026, month: 1, day: 15 },
    note: undefined,
    acquiredBy,
  };
}

function disposalOf(posting: PostingView, lot: Lot): Disposal {
  return {
    posting,
    date: { year: 2026, month: 2, day: 15 },
    lot,
    quantity: { quantity: -10_000n, scale: 2, commodity: "SGD" },
    proceeds: undefined,
    basis: undefined,
    gain: undefined,
  };
}

type Postings = { readonly main: PostingView; readonly other: PostingView };

type CrossJournalCase = {
  readonly name: string;
  readonly acquisitions: (postings: Postings) => readonly Lot[];
  readonly disposals: (postings: Postings) => readonly Disposal[];
};

// Every case mixes another journal's postings into the lots instruments reads beside the journal's declarations.
const crossJournalCases: readonly CrossJournalCase[] = [
  {
    name: "a lot acquired in another journal",
    acquisitions: ({ main, other }) => [lotOf(main), lotOf(other)],
    disposals: () => [],
  },
  {
    name: "a disposal posted in another journal",
    acquisitions: ({ main }) => [lotOf(main)],
    disposals: ({ main, other }) => [disposalOf(other, lotOf(main))],
  },
  {
    name: "a disposal of a lot acquired in another journal",
    acquisitions: ({ main }) => [lotOf(main)],
    disposals: ({ main, other }) => [disposalOf(main, lotOf(other))],
  },
  {
    name: "lots wholly of another journal than the declarations",
    acquisitions: ({ other }) => [lotOf(other)],
    disposals: () => [],
  },
];

// Stands in for lots, handing instruments the lots a case builds from both journals' postings.
function crossJournalLots(shape: CrossJournalCase): Plugin {
  return definePlugin({
    name: "lots",
    requires: ["accounts", "balancing", "commodities"],
    annotate: (context) => {
      const postingOf = (journal: string): PostingView => {
        const posting = context.useIn(journal, journalTablesKey).transactions[0]?.postings[0];
        if (posting === undefined) {
          throw new Error(`no posting in ${journal}`);
        }
        return posting;
      };
      // Only the main journal's visit gets the case's lots, so each case trips one check alone.
      const inMain = context.use(journalTablesKey) === context.useIn("main", journalTablesKey);
      const postings = { main: postingOf("main"), other: postingOf("other") };
      const acquisitions = inMain ? shape.acquisitions(postings) : [];
      const disposals = inMain ? shape.disposals(postings) : [];
      // Every set of accounts gets the case's lots, so each check sees them as it did.
      const lots: Lots = {
        openLots: () => acquisitions,
        disposals: () => disposals,
        acquisitions: () => acquisitions,
        forAccounts: () => lots,
      };
      context.provide(lotsKey, lots);
    },
  });
}

describe("instruments' index of lots", () => {
  it.each(crossJournalCases)(
    "refuses lots of more than one journal, whose posting rows would collide: $name",
    async (shape) => {
      const crossHost = createHost({
        plugins: [
          commoditiesPlugin,
          accountsPlugin,
          balancingPlugin,
          pricesPlugin,
          tagsPlugin,
          crossJournalLots(shape),
          instrumentsPlugin,
        ],
      });
      const set = journalSetOf(
        new Map([
          ["main", journalWithAPlacement("SGD 1,000.00")],
          ["other", journalWithAPlacement("SGD 2,000.00")],
        ]),
      );
      await expect(crossHost.run(set)).rejects.toThrow(/more than one journal/);
    },
  );

  it("reads no lots, so checks none, when no account has instrument terms", async () => {
    const [shape] = crossJournalCases;
    if (shape === undefined) {
      throw new Error("no case");
    }
    const crossHost = createHost({
      plugins: [
        commoditiesPlugin,
        accountsPlugin,
        balancingPlugin,
        pricesPlugin,
        tagsPlugin,
        crossJournalLots(shape),
        instrumentsPlugin,
      ],
    });
    const set = journalSetOf(
      new Map([
        ["main", parse(placementLines("SGD 1,000.00").join("\n"))],
        ["other", parse(placementLines("SGD 2,000.00").join("\n"))],
      ]),
    );
    const result = await crossHost.run(set);
    expect(result.use(instrumentsKey).placements()).toEqual([]);
  });
});

const declaredJournal = (rate: string) =>
  parse(
    [
      "account Assets:Deposits:Term",
      "  ; instrument: deposit",
      "  ; maturity: 2026-07-15",
      "  ; day-count: act/365",
      "  ; compounding: simple",
      "  ; payout: maturity",
      `  ; rate: ${rate}`,
      "",
      "2026-01-15 Place",
      "  Assets:Deposits:Term  SGD 1,000.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n"),
  );

// Stands in for accounts, handing each journal's visit a tree whose one declaration is the given journal's.
function declarationsOf(journalOf: (visited: string) => string): Plugin {
  return definePlugin({
    name: "accounts",
    directives: { account: () => undefined },
    annotate: (context) => {
      const visited = context.use(journalTablesKey) === context.useIn("main", journalTablesKey);
      const [declaration] = context
        .useIn(journalOf(visited ? "main" : "other"), journalTablesKey)
        .directives("account");
      const root: TreeAccount = {
        name: "",
        fullName: "",
        reportedName: "",
        parent: undefined,
        children: [],
        declaration: undefined,
      };
      const treeAccount: TreeAccount = {
        name: "Assets:Deposits:Term",
        fullName: "Assets:Deposits:Term",
        reportedName: "Assets:Deposits:Term",
        parent: root,
        children: [],
        declaration,
      };
      context.provide(accountTreeKey, {
        root,
        find: (fullName) => (fullName === treeAccount.fullName ? treeAccount : undefined),
        walk: () => [treeAccount],
      });
    },
  });
}

const hostOf = (accounts: Plugin) =>
  createHost({
    plugins: [
      commoditiesPlugin,
      accounts,
      balancingPlugin,
      pricesPlugin,
      tagsPlugin,
      lotsPlugin,
      instrumentsPlugin,
    ],
  });

describe("instruments' declarations from the account tree", () => {
  // Two journals whose declarations sit at the same offsets, so a crossed view reads plausibly.
  const set = journalSetOf(
    new Map([
      ["main", declaredJournal("2.50%")],
      ["other", declaredJournal("3.50%")],
    ]),
  );

  it("reads each journal's own declarations", async () => {
    const result = await hostOf(declarationsOf((visited) => visited)).run(set);
    expect(result.diagnostics).toEqual([]);
    expect(
      result
        .use(instrumentsKey)
        .placements()
        .map((placement) => placement.account),
    ).toEqual(["Assets:Deposits:Term"]);
  });

  it("refuses a declaration of another journal, whose rows would be read as this journal's", async () => {
    const crossed = declarationsOf((visited) => (visited === "main" ? "other" : "main"));
    await expect(hostOf(crossed).run(set)).rejects.toThrow(/declaration of another journal/);
  });
});

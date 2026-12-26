import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { journalTablesKey } from "../tables/journal-tables.js";
import type { JournalTables } from "../tables/journal-tables.js";
import { definePlugin } from "./define-plugin.js";
import { createHost } from "./host.js";

const household = `account Assets:Bank:Checking

2024-01-02 Opening
    Assets:Bank:Checking     100.00 USD
    Equity:Opening
`;

const personal = `2024-01-03 Employer
    Assets:Bank:Checking   1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries        20.00 USD
    Assets:Bank:Checking
`;

const market = "P 2024-01-01 ACME 10.00 USD\n";

/**
 * Three journals in an order that is neither alphabetical nor the focus first, so a set order
 * read any other way, or the focus read from the wrong journal, shows.
 */
function threeJournals(): {
  readonly journals: ReadonlyMap<string, JournalTables>;
  readonly tablesOf: (name: string) => JournalTables;
} {
  const journals = new Map([
    ["personal", parse(personal).tables],
    ["market", parse(market).tables],
    ["household", parse(household).tables],
  ]);
  return {
    journals,
    tablesOf: (name) => {
      const tables = journals.get(name);
      if (tables === undefined) {
        throw new Error(`no journal "${name}"`);
      }
      return tables;
    },
  };
}

type Seen = { readonly hook: string; readonly journal: string; readonly same: readonly boolean[] };

describe("the tables of each visit", () => {
  it("gives every hook the visited journal's tables, as tables and as the service", async () => {
    const { journals, tablesOf } = threeJournals();
    const seen: Seen[] = [];
    const record = definePlugin({
      name: "record",
      directives: { account: () => {}, P: () => {} },
      load: ({ tables, use, journalName }) => {
        seen.push({
          hook: "load",
          journal: journalName,
          same: [tables === tablesOf(journalName), use(journalTablesKey) === tables],
        });
      },
      annotate: ({ tables, use, useIn, journalName }) => {
        seen.push({
          hook: "annotate",
          journal: journalName,
          same: [
            tables === tablesOf(journalName),
            use(journalTablesKey) === tables,
            useIn("market", journalTablesKey) === tablesOf("market"),
          ],
        });
      },
      validate: ({ tables, use, journalName }) => {
        seen.push({
          hook: "validate",
          journal: journalName,
          same: [tables === tablesOf(journalName), use(journalTablesKey) === tables],
        });
      },
      reports: {
        payees: ({ tables, use, journalName }) => ({
          text: [
            journalName,
            String(tables === tablesOf("household")),
            String(use(journalTablesKey) === tables),
            tables.transactions.map((transaction) => transaction.payee).join(","),
          ].join(" "),
          rows: [],
        }),
      },
    });
    const result = await createHost({ plugins: [record] }).run({ focus: "household", journals });

    expect(seen.map(({ hook, journal }) => `${hook} ${journal}`)).toEqual(
      ["load", "annotate", "validate"].flatMap((hook) =>
        ["personal", "market", "household"].map((journal) => `${hook} ${journal}`),
      ),
    );
    for (const { same } of seen) {
      expect(same.every(Boolean)).toBe(true);
    }
    expect(result.report("payees", []).text).toBe("household true true Opening");
    expect(result.use(journalTablesKey)).toBe(tablesOf("household"));
    expect(result.useIn("personal", journalTablesKey)).toBe(tablesOf("personal"));
  });

  it("names every journal in set order, in one set shared by every hook of the run", async () => {
    const { journals } = threeJournals();
    const sets: ReadonlySet<string>[] = [];
    const record = definePlugin({
      name: "record",
      directives: { account: () => {}, P: () => {} },
      options: {
        names: [],
        apply: (_, { journalNames }) => {
          sets.push(journalNames);
          return { value: {}, store: () => {} };
        },
      },
      load: ({ journalNames }) => {
        sets.push(journalNames);
      },
      annotate: ({ journalNames }) => {
        sets.push(journalNames);
      },
      validate: ({ journalNames }) => {
        sets.push(journalNames);
      },
      reports: {
        names: ({ journalNames }) => {
          sets.push(journalNames);
          return { text: "", rows: [] };
        },
      },
    });
    const result = await createHost({ plugins: [record] }).run({ focus: "household", journals });
    result.report("names", []);

    expect(sets).toHaveLength(4 * 3 + 1);
    expect([...(sets[0] ?? [])]).toEqual(["personal", "market", "household"]);
    for (const names of sets) {
      expect(names).toBe(sets[0]);
    }
  });

  it("gives no hook the parsed tree or a map of the set", async () => {
    const keys: string[][] = [];
    const record = definePlugin({
      name: "record",
      directives: {
        account: (_, context) => {
          keys.push(Object.keys(context).toSorted());
        },
      },
      annotate: (context) => {
        keys.push(Object.keys(context).toSorted());
      },
      reports: {
        keys: (context) => {
          keys.push(Object.keys(context).toSorted());
          return { text: "", rows: [] };
        },
      },
    });
    const result = await createHost({ plugins: [record] }).run({
      focus: "main",
      journals: new Map([["main", parse(household).tables]]),
    });
    result.report("keys", []);

    expect(keys).toEqual([
      ["annotate", "diagnose"],
      [
        "annotate",
        "annotation",
        "diagnose",
        "journalName",
        "journalNames",
        "provide",
        "tables",
        "use",
        "useIn",
      ],
      [
        "annotation",
        "args",
        "decimalsMax",
        "journalName",
        "journalNames",
        "page",
        "tables",
        "use",
        "useIfProvided",
        "useIn",
      ],
    ]);
  });

  it("reads each run afresh, so a later run sees the journal it is given", async () => {
    const host = createHost({ plugins: [] });
    const first = await host.run({
      focus: "main",
      journals: new Map([["main", parse(household).tables]]),
    });
    const second = await host.run({
      focus: "main",
      journals: new Map([["main", parse(personal).tables]]),
    });
    expect(first.use(journalTablesKey).transactions).toHaveLength(1);
    expect(second.use(journalTablesKey).transactions).toHaveLength(2);
  });
});

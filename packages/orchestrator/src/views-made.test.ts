import { parse } from "@ledgerlib/core";
import type * as Columns from "@ledgerlib/core/columns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { Orchestrator, Response, JournalInput, LoadedConfig } from "./types.js";

/*
 * The built-in plugins walk the transactions table's rows and make a transaction's view only
 * where they need one: to report it, to show it, or to annotate it, as annotate takes a view.
 * Counted by wrapping the `transaction` of `viewsOf`, which every plugin makes a transaction's view with, and the getter
 * of `tables.transactions`, which makes a view of every transaction the first time it is read
 * on a journal's tables and keeps them.
 */

const made = vi.hoisted(() => ({ views: 0 }));

vi.mock("@ledgerlib/core/columns", async (importOriginal) => {
  const columns = await importOriginal<typeof Columns>();
  return {
    ...columns,
    viewsOf: (tables: Parameters<typeof columns.viewsOf>[0]) => {
      const views = columns.viewsOf(tables);
      return {
        ...views,
        transaction: (row: number) => {
          made.views += 1;
          return views.transaction(row);
        },
      };
    },
  };
});

const prototype: object = Object.getPrototypeOf(parse("").tables) as object;
const original = Object.getOwnPropertyDescriptor(prototype, "transactions");

beforeEach(() => {
  const get = original?.get;
  if (get === undefined) {
    throw new Error("JournalTables has no transactions getter");
  }
  made.views = 0;
  const listed = new WeakSet<object>();
  Object.defineProperty(prototype, "transactions", {
    ...original,
    get(this: object) {
      const views = get.call(this) as readonly unknown[];
      if (!listed.has(this)) {
        listed.add(this);
        made.views += views.length;
      }
      return views;
    },
  });
});

afterEach(() => {
  if (original !== undefined) {
    Object.defineProperty(prototype, "transactions", original);
  }
});

const loaded: LoadedConfig = {
  source: { kind: "built-in" },
  config: { plugins: [...builtinPlugins.values()] },
};

type Entry = readonly [payee: string, account: string, amount: number];

const entries: readonly Entry[] = [
  ["Groceries", "Expenses:Food", 20],
  ["Rent", "Expenses:Rent", 1000],
  ["Salary", "Income:Salary", -3000],
  ["Fuel", "Expenses:Transport", 50],
];

// Every amount written and every transaction balanced, so balancing has nothing to fill or report.
function journalOf(uuids: boolean): string {
  return entries
    .map(([payee, account, amount], index) =>
      [
        `2026-01-0${String(index + 2)} ${payee}`,
        ...(uuids ? [`    ; UUID: 00000000-0000-4000-8000-00000000000${String(index + 1)}`] : []),
        `    ${account}  ${String(amount)} SGD`,
        `    Assets:Bank:Checking  ${String(-amount)} SGD`,
        "",
      ].join("\n"),
    )
    .join("\n");
}

function orchestratorOf(files: Readonly<Record<string, string>>): Orchestrator {
  return createOrchestrator({
    newUuid: () => "00000000-0000-4000-8000-000000000099",
    store: createMemoryStore(files),
    config: loaded,
    now: () => new Date("2026-02-01T00:00:00Z"),
  });
}

const journals: readonly [JournalInput, ...JournalInput[]] = [
  { name: "main", address: "main.journal" },
];

type Run = (orchestrator: Orchestrator) => Promise<Response>;

const validate: Run = (orchestrator) => orchestrator.validate({ journals });
const balance: Run = (orchestrator) => orchestrator.balance({ journals });
const balanceOfFood: Run = (orchestrator) =>
  orchestrator.balance({ journals, patterns: ["Expenses:Food"] });
const balanceOfGroceries: Run = (orchestrator) =>
  orchestrator.balance({ journals, payees: ["Groceries"] });
const register: Run = (orchestrator) => orchestrator.register({ journals });
const registerOfFood: Run = (orchestrator) =>
  orchestrator.register({ journals, patterns: ["Expenses:Food"] });

type Case = { readonly name: string; readonly run: Run; readonly views: number };

async function viewsMade(run: Run, files: Readonly<Record<string, string>>): Promise<number> {
  const orchestrator = orchestratorOf(files);
  made.views = 0;
  const response = await run(orchestrator);
  expect(response.diagnostics).toEqual([]);
  return made.views;
}

// Comments to ledger, so the journal reads as before; the orchestrator lists them to check where they sit.
const frontmatter =
  "#ledgerlib plugin uses accounts\n#ledgerlib rule balancing/unbalanced error\n\n";

// Register shows each transaction a shown posting belongs to, so it makes that transaction's view.
const withoutUuids: readonly Case[] = [
  { name: "validate", run: validate, views: 0 },
  { name: "balance", run: balance, views: 0 },
  { name: "balance of one account", run: balanceOfFood, views: 0 },
  // A payee filter reads each transaction's payee from its view.
  { name: "balance of one payee", run: balanceOfGroceries, views: 4 },
  { name: "register", run: register, views: 4 },
  { name: "register of one account", run: registerOfFood, views: 1 },
];

// annotate takes a view, so writing each transaction's identity makes one, and nothing keeps it.
const withUuids: readonly Case[] = withoutUuids.map((each) => ({
  ...each,
  views: each.views + entries.length,
}));

// The personal journal's household account refers to the household journal, which holds the counterpart.
const referenceFiles: Readonly<Record<string, string>> = {
  "personal.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Assets:Shared:Household",
    "    ; journal: household",
    "",
    journalOf(false),
    "2026-01-06 Contribution",
    "    Assets:Shared:Household  100 SGD",
    "    Assets:Bank:Checking  -100 SGD",
    "",
  ].join("\n"),
  "household.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Equity:Contributions:Personal",
    "    ; journal: personal",
    "",
    "2026-01-06 Contribution",
    "    Assets:Bank:Checking  100 SGD",
    "    Equity:Contributions:Personal  -100 SGD",
    "",
  ].join("\n"),
};

const set: readonly [JournalInput, ...JournalInput[]] = [
  { name: "personal", address: "personal.journal" },
  { name: "household", address: "household.journal" },
];

// Pairing reads the date of each transaction with a journal posting, one in each journal. The
// run analyses each journal once for every journal's pass, so it makes each such view
// once; register then shows the focus journal's five.
// One transaction in each journal with two journal postings, so the run still makes one view of it.
const splitFiles: Readonly<Record<string, string>> = {
  "personal.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Assets:Shared:Household",
    "    ; journal: household",
    "",
    "2026-01-06 Contribution",
    "    Assets:Shared:Household  100 SGD",
    "    Assets:Shared:Household  50 SGD",
    "    Assets:Bank:Checking  -150 SGD",
    "",
  ].join("\n"),
  "household.journal": [
    "#ledgerlib plugin uses journal-references",
    "",
    "account Equity:Contributions:Personal",
    "    ; journal: personal",
    "",
    "2026-01-06 Contribution",
    "    Assets:Bank:Checking  150 SGD",
    "    Equity:Contributions:Personal  -100 SGD",
    "    Equity:Contributions:Personal  -50 SGD",
    "",
  ].join("\n"),
};

const overReferences: readonly Case[] = [
  { name: "balance", run: (orchestrator) => orchestrator.balance({ journals: set }), views: 2 },
  {
    name: "register",
    run: (orchestrator) => orchestrator.register({ journals: set }),
    views: 2 + 5,
  },
];

describe("transaction views a run makes over a journal that balances", () => {
  it.each(withoutUuids)("without uuids, a $name run makes $views", async ({ run, views }) => {
    expect(await viewsMade(run, { "main.journal": journalOf(false) })).toBe(views);
  });

  it.each(withoutUuids)(
    "opening with ledgerlib lines, a $name run makes $views",
    async ({ run, views }) => {
      expect(await viewsMade(run, { "main.journal": frontmatter + journalOf(false) })).toBe(views);
    },
  );

  it.each(withUuids)(
    "with a uuid on every transaction, a $name run makes $views",
    async ({ run, views }) => {
      expect(await viewsMade(run, { "main.journal": journalOf(true) })).toBe(views);
    },
  );

  it.each(overReferences)(
    "posting to a journal reference, a $name run makes $views",
    async ({ run, views }) => {
      expect(await viewsMade(run, referenceFiles)).toBe(views);
    },
  );

  it("posting twice to a journal reference in one transaction, a balance run makes 2", async () => {
    expect(
      await viewsMade((orchestrator) => orchestrator.balance({ journals: set }), splitFiles),
    ).toBe(2);
  });

  it("counts a view made through viewsOf, so a zero above is not a miss", async () => {
    const { viewsOf } = await import("@ledgerlib/core/columns");
    const views = viewsOf(parse(journalOf(false)).tables);
    expect(views.transaction(3).payee).toBe("Fuel");
    expect(made.views).toBe(1);
  });

  it("counts every view the array makes, once for each journal's tables", () => {
    const { tables } = parse(journalOf(false));
    expect(tables.transactions).toHaveLength(entries.length);
    expect(tables.transactions).toHaveLength(entries.length);
    expect(made.views).toBe(entries.length);
  });
});

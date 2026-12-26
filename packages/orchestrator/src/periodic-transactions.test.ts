import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { JournalInput, TransactionFields } from "./types.js";
import { lineIssuesOf, requestIssuesOf } from "./diagnostics.js";

/*
 * Periodic transactions are entries of their own kind: the transactions listing, the
 * uuid writes and the reports read only transactions, so a `~` entry is never listed, given a
 * uuid, replaced by one, or counted, while the journal around it reads and writes as before.
 */

const budgetUuid = "33333333-3333-4333-8333-333333333333";
const spendUuid = "11111111-1111-4111-8111-111111111111";

const declarations = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "account Expenses:Rent",
  "",
  "commodity SGD",
  "",
];
const budget = [
  "~ monthly",
  `    ; UUID: ${budgetUuid}`,
  "    Expenses:Food  200.00 SGD",
  "    Expenses:Rent  1000.00 SGD",
  "    Assets:Bank:Checking",
  "",
];
const spend = [
  "2024-01-05 Example Grocer",
  `    ; UUID: ${spendUuid}`,
  "    Expenses:Food  25.00 SGD",
  "    Assets:Bank:Checking",
  "",
];
const withoutUuid = [
  "2024-01-06 Example Grocer",
  "    Expenses:Food  5.00 SGD",
  "    Assets:Bank:Checking",
  "",
];

const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];

const lunch: TransactionFields = {
  date: "2024-01-07",
  payee: "Example Cafe",
  postings: [
    {
      account: "Expenses:Food",
      amount: { quantity: "1500", commodity: "SGD" },
    },
    { account: "Assets:Bank:Checking" },
  ],
};

function setup(text: string) {
  const store = createMemoryStore({ [address]: text });
  let next = 1;
  const orchestrator = createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid: () => {
      const uuid = `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
      next += 1;
      return uuid;
    },
  });
  return { orchestrator, textAt: async () => (await store.read(address)).text };
}

describe("periodic transactions through the orchestrator", () => {
  const journal = [...declarations, ...budget, ...spend].join("\n");

  it("validates a journal with periodic transactions without a diagnostic", async () => {
    const response = await setup(journal).orchestrator.validate({ journals: focus });
    expect(response.ok).toBe(true);
    expect(response.diagnostics).toEqual([]);
  });

  it("leaves them out of the balance report", async () => {
    const withBudget = await setup(journal).orchestrator.balance({ journals: focus });
    const withoutBudget = await setup([...declarations, ...spend].join("\n")).orchestrator.balance({
      journals: focus,
    });
    expect(withBudget.ok).toBe(true);
    expect(withBudget.output).toBe(withoutBudget.output);
    expect(withBudget.rows).toEqual(withoutBudget.rows);
  });

  it("leaves them out of the register", async () => {
    const withBudget = await setup(journal).orchestrator.register({ journals: focus });
    const withoutBudget = await setup([...declarations, ...spend].join("\n")).orchestrator.register(
      {
        journals: focus,
      },
    );
    expect(withBudget.output).toBe(withoutBudget.output);
  });

  it("leaves them out of the transactions listing, though one carries a uuid tag", async () => {
    const response = await setup(journal).orchestrator.transactions({ journals: focus });
    expect(response.rows?.map((row) => ("uuid" in row ? row.uuid : undefined))).toEqual([
      spendUuid,
    ]);
  });

  it("gives no uuid to a periodic transaction when assigning uuids", async () => {
    const text = [
      ...declarations,
      "~ yearly",
      "    Expenses:Rent  12.00 SGD",
      "    Assets:Bank:Checking",
      "",
      ...withoutUuid,
    ].join("\n");
    const { orchestrator, textAt } = setup(text);
    const response = await orchestrator.assignUuids({ journals: focus });
    expect(response.ok).toBe(true);
    const written = await textAt();
    expect(written.match(/UUID:/gu)).toHaveLength(1);
    expect(written).toContain("~ yearly\n    Expenses:Rent  12.00 SGD\n    Assets:Bank:Checking\n");
  });

  it("refuses to replace by a uuid only a periodic transaction carries", async () => {
    const { orchestrator, textAt } = setup(journal);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: budgetUuid,
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/unknown-uuid",
    ]);
    expect(await textAt()).toBe(journal);
  });

  it("appends a transaction after a periodic transaction at the end of the journal", async () => {
    const text = [...declarations, ...spend, ...budget].join("\n");
    const { orchestrator, textAt } = setup(text);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    const written = await textAt();
    expect(written.startsWith(text)).toBe(true);
    const after = await setup(written).orchestrator.validate({ journals: focus });
    expect(after.diagnostics).toEqual([]);
  });

  it("refuses a report while a budget rule reports an error, as for any error", async () => {
    const text = [
      ...declarations,
      "~ biweekly",
      "    Expenses:Food  100.00 SGD",
      "    Assets:Bank:Checking",
      "",
      ...spend,
    ].join("\n");
    const response = await setup(text).orchestrator.balance({ journals: focus });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
    expect(lineIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "budget/unsupported-period",
    ]);
  });

  it("ends the frontmatter at a periodic transaction, as at a transaction", async () => {
    const text = [
      "~ monthly",
      "    Expenses:Food  200.00 SGD",
      "    Assets:Bank:Checking",
      "",
      "#ledgerlib rule accounts/undeclared-account error",
      ...spend,
    ].join("\n");
    const response = await setup(text).orchestrator.validate({ journals: focus });
    expect(response.diagnostics.map(({ code }) => code)).toEqual(["core/frontmatter-late-line"]);
  });
});

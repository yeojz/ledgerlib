import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal": `2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking

2024-02-03 * Example Cafe
    Expenses:Dining  12.00 SGD
    Assets:Bank:Checking

2024-02-05 * Example Grocer
    Expenses:Groceries  30.00 SGD
    Assets:Bank:Checking
`,
});
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});
const journals = [{ name: "home", address: "home.journal" }] as const;

const expenses = await orchestrator.balance({ journals, patterns: ["Expenses"] });
console.log(expenses.output);
console.log(JSON.stringify(expenses.journals));

const page = await orchestrator.register({ journals, patterns: ["Expenses"], offset: 0, limit: 2 });
console.log(page.rowCount, page.rows?.length);
console.log(page.output);

const draft = await orchestrator.balance({
  journals: [
    {
      name: "draft",
      source: `2024-02-07 * Example Bakery
    Expenses:Dining  6.50 SGD
    Assets:Bank:Checking
`,
    },
  ],
});
console.log(draft.ok, JSON.stringify(draft.journals));
console.log(draft.output);

import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal": `2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
`,
});
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const answer = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
console.log(answer.ok);
console.log(answer.output);
console.log(JSON.stringify(answer.rows));

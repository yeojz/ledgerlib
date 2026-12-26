import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal": `2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking  -40.00 SGD
`,
});
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const missing = await orchestrator.balance({
  journals: [{ name: "away", address: "away.journal" }],
});
console.log(missing.ok, JSON.stringify(missing.diagnostics));

const unbalanced = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
console.log(unbalanced.ok);
for (const diagnostic of unbalanced.diagnostics) {
  console.log(JSON.stringify(diagnostic));
}

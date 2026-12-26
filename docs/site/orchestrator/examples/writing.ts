import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal": `account Assets:Bank:Checking
account Expenses:Groceries

2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
`,
});
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
  newUuid: () => "7c1e0a52-3d4b-4e8f-9a61-2b5c8d0e4f13",
});
const journals = [{ name: "home", address: "home.journal" }] as const;

const read = await orchestrator.validate({ journals });
const version = read.journals[0]?.version ?? "";

const lunch = {
  date: "2024-02-10",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Dining", amount: { quantity: "12.00", commodity: "SGD" } },
    { account: "Assets:Bank:Checking" },
  ],
} as const;

const added = await orchestrator.declareAccount({
  journals,
  expectedVersion: version,
  account: "Expenses:Dining",
});
console.log(added.ok, JSON.stringify(added.written));
console.log(added.output);

const appended = await orchestrator.appendTransaction({
  journals,
  expectedVersion: added.written?.version ?? "",
  transaction: lunch,
});
console.log(appended.ok, JSON.stringify(appended.written));
console.log(appended.output);

const again = await orchestrator.appendTransaction({
  journals,
  uuid: "7c1e0a52-3d4b-4e8f-9a61-2b5c8d0e4f13",
  transaction: lunch,
});
console.log(again.ok, JSON.stringify(again.written));

const stale = await orchestrator.appendTransaction({
  journals,
  expectedVersion: version,
  transaction: lunch,
});
console.log(stale.ok, JSON.stringify(stale.diagnostics));

console.log((await store.read("home.journal")).text);

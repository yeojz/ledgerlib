import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const orchestrator = createOrchestrator({
  store: createMemoryStore({
    "home.journal": `2026-12-01 Opening balance
    Assets:Bank:Checking  SGD 500.00
    Equity:Opening
`,
  }),
  config: builtinConfig,
  now: () => new Date("2026-12-31T00:00:00Z"),
  newUuid: () => "7c1e0a52-3d4b-4e8f-9a61-2b5c8d0e4f13",
});
const journals = [{ name: "home", address: "home.journal" }] as const;

const order = {
  date: "2026-12-30",
  payee: "Example Shop",
  tags: [
    { key: "item", value: "kettle" },
    { key: "item", value: "mug" },
  ],
  postings: [
    {
      account: "Expenses:Shopping",
      amount: { quantity: "100.00", commodity: "CNY" },
      cost: { total: { quantity: "18.90", commodity: "SGD" } },
      tags: [{ key: "colour", value: "blue" }],
    },
    { account: "Liabilities:Card", amount: { quantity: "-18.90", commodity: "SGD" } },
  ],
} as const;

const appended = await orchestrator.appendTransaction({
  journals,
  uuid: "order-1",
  transaction: order,
});
console.log(appended.output);

const again = await orchestrator.appendTransaction({
  journals,
  uuid: "order-1",
  transaction: order,
});
console.log(again.ok, again.written?.changed);

const untagged = await orchestrator.appendTransaction({
  journals,
  uuid: "order-1",
  transaction: { ...order, tags: [] },
});
console.log(untagged.ok, JSON.stringify(untagged.diagnostics));

const spent = await orchestrator.balance({ journals, basis: true, patterns: ["Shopping"] });
console.log(spent.output);

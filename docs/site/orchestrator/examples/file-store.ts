import { createFileStore } from "@ledgerlib/fs-node";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";

// The folder this program runs in, holding home.journal.
const store = createFileStore(".", [".journal"]);
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const addresses = await orchestrator.journalAddresses();
console.log(JSON.stringify(addresses.rows));

const answer = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
console.log(answer.output);

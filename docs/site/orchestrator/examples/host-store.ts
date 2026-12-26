import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import type { JournalSource } from "@ledgerlib/store";

// What a host outside JavaScript gives, such as a Rust program that runs the orchestrator: plain
// functions that take one JSON text and answer one. This host keeps its journals in a Map, each
// with a version it changes whenever it changes the text, and reads no include line.
const held = new Map([
  [
    "home.journal",
    {
      version: "1",
      text: `2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
`,
    },
  ],
]);
const host = {
  read: (argument: string): string => {
    const address = JSON.parse(argument) as string;
    const journal = held.get(address);
    return journal === undefined
      ? JSON.stringify({
          refused: { code: "journal/missing", message: `No journal at ${address}.` },
        })
      : JSON.stringify({ ok: { address, ...journal } });
  },
  list: (): string => JSON.stringify({ ok: [...held.keys()].toSorted() }),
  resolveInclude: (argument: string): string => {
    const { path } = JSON.parse(argument) as { path: string };
    const message = `include ${path} is not read by this store.`;
    return JSON.stringify({ ok: { kind: "refused", reason: "not-allowed", message } });
  },
};

// The JavaScript side: each call crosses as JSON, and a refusal becomes a rejection the
// orchestrator reads by its name and code.
function call<T>(answerer: (argument: string) => string, argument: unknown): Promise<T> {
  const answer = JSON.parse(answerer(JSON.stringify(argument ?? null))) as
    | { ok: T }
    | { refused: { code: string; message: string } };
  if ("refused" in answer) {
    const { code, message } = answer.refused;
    return Promise.reject(Object.assign(new Error(message), { name: "JournalStoreError", code }));
  }
  return Promise.resolve(answer.ok);
}

const store: JournalSource = {
  read: (address) => call(host.read, address),
  list: () => call(host.list, null),
  resolveInclude: (include) => call(host.resolveInclude, include),
};
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const found = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
console.log(found.output);
const missing = await orchestrator.balance({
  journals: [{ name: "away", address: "away.journal" }],
});
console.log(JSON.stringify(missing.diagnostics));

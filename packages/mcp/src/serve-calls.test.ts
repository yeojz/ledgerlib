import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import type { Orchestrator, Response } from "@ledgerlib/orchestrator";
import { serveCalls } from "./serve-calls.js";
import type { OrchestratorAnswerMessage, OrchestratorCallMessage } from "./worker-messages.js";

class FakePort extends EventEmitter {
  readonly posted: OrchestratorAnswerMessage[] = [];

  postMessage(message: OrchestratorAnswerMessage): void {
    this.posted.push(message);
  }

  send(call: OrchestratorCallMessage): void {
    this.emit("message", call);
  }
}

function responseOf(command: Response["command"], output: string): Response {
  return { ok: true, command, output, diagnostics: [], journals: [] };
}

const request = { journals: [{ name: "main", address: "main.journal" }] } as const;

function createOrchestrator(overrides: Partial<Orchestrator>): Orchestrator {
  return {
    validate: () => Promise.resolve(responseOf("validate", "")),
    balance: () => Promise.resolve(responseOf("balance", "")),
    register: () => Promise.resolve(responseOf("register", "")),
    budget: () => Promise.resolve(responseOf("budget", "")),
    lots: () => Promise.resolve(responseOf("lots", "")),
    instruments: () => Promise.resolve(responseOf("instruments", "")),
    transactions: () => Promise.resolve(responseOf("transactions", "")),
    print: () => Promise.resolve(responseOf("print", "")),
    rules: () => Promise.resolve(responseOf("rules", "")),
    plugins: () => Promise.resolve(responseOf("plugins", "")),
    journalAddresses: () => Promise.resolve(responseOf("journal_addresses", "")),
    appendTransaction: () => Promise.resolve(responseOf("append_transaction", "")),
    replaceTransaction: () => Promise.resolve(responseOf("replace_transaction", "")),
    declareAccount: () => Promise.resolve(responseOf("declare_account", "")),
    declareCommodity: () => Promise.resolve(responseOf("declare_commodity", "")),
    assignUuids: () => Promise.resolve(responseOf("assign_uuids", "")),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("serveCalls", () => {
  it("answers each call by its id", async () => {
    const port = new FakePort();
    serveCalls(
      port,
      createOrchestrator({ balance: () => Promise.resolve(responseOf("balance", "100 ACME\n")) }),
    );
    port.send({ id: 4, method: "balance", request });
    port.send({ id: 5, method: "validate", request });
    await settle();
    expect(port.posted).toEqual(
      expect.arrayContaining([
        { id: 4, answer: responseOf("balance", "100 ACME\n") },
        { id: 5, answer: responseOf("validate", "") },
      ]),
    );
  });

  it("answers a rejecting call with an error and keeps answering others", async () => {
    const port = new FakePort();
    serveCalls(
      port,
      createOrchestrator({
        balance: () => Promise.reject(new Error("the plugin broke")),
      }),
    );
    port.send({ id: 1, method: "balance", request });
    await settle();
    port.send({ id: 2, method: "validate", request });
    await settle();
    expect(port.posted).toEqual([
      { id: 1, error: "the plugin broke" },
      { id: 2, answer: responseOf("validate", "") },
    ]);
  });

  it("words a rejection that is not an error", async () => {
    const port = new FakePort();
    serveCalls(port, createOrchestrator({ lots: () => Promise.reject("plain text") }));
    port.send({ id: 1, method: "lots", request });
    await settle();
    expect(port.posted).toEqual([{ id: 1, error: "plain text" }]);
  });
});

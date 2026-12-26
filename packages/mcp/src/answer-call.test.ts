import { describe, expect, it } from "vitest";
import type { Orchestrator, Response, TransactionFields } from "@ledgerlib/orchestrator";
import { answerCall } from "./answer-call.js";
import type { OrchestratorCall } from "./worker-messages.js";

function responseOf(command: Response["command"]): Response {
  return {
    ok: true,
    command,
    output: `${command} output\n`,
    diagnostics: [],
    journals: [],
  };
}

const rules: Response = {
  ok: true,
  command: "rules",
  rows: [],
  diagnostics: [],
  journals: [],
};
const plugins: Response = {
  ok: true,
  command: "plugins",
  rows: [{ kind: "config", origin: "built-in" }],
  diagnostics: [],
  journals: [],
};
const journalAddresses: Response = {
  ok: true,
  command: "journal_addresses",
  rows: [{ kind: "journal-address", address: "main.journal" }],
  diagnostics: [],
  journals: [],
};
const journals = [{ name: "main", address: "main.journal" }] as const;
const exampleTransaction: TransactionFields = {
  date: "2026-01-05",
  payee: "Example Grocer",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "50.00", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

function createOrchestrator(received: unknown[]): Orchestrator {
  return {
    validate: (request) => {
      received.push(["validate", request]);
      return Promise.resolve(responseOf("validate"));
    },
    balance: (request) => {
      received.push(["balance", request]);
      return Promise.resolve(responseOf("balance"));
    },
    register: (request) => {
      received.push(["register", request]);
      return Promise.resolve(responseOf("register"));
    },
    budget: (request) => {
      received.push(["budget", request]);
      return Promise.resolve(responseOf("budget"));
    },
    lots: (request) => {
      received.push(["lots", request]);
      return Promise.resolve(responseOf("lots"));
    },
    instruments: (request) => {
      received.push(["instruments", request]);
      return Promise.resolve(responseOf("instruments"));
    },
    transactions: (request) => {
      received.push(["transactions", request]);
      return Promise.resolve(responseOf("transactions"));
    },
    print: (request) => {
      received.push(["print", request]);
      return Promise.resolve(responseOf("print"));
    },
    rules: () => {
      received.push(["rules"]);
      return Promise.resolve(rules);
    },
    plugins: () => {
      received.push(["plugins"]);
      return Promise.resolve(plugins);
    },
    journalAddresses: () => {
      received.push(["journalAddresses"]);
      return Promise.resolve(journalAddresses);
    },
    appendTransaction: (request) => {
      received.push(["appendTransaction", request]);
      return Promise.resolve(responseOf("append_transaction"));
    },
    replaceTransaction: (request) => {
      received.push(["replaceTransaction", request]);
      return Promise.resolve(responseOf("replace_transaction"));
    },
    declareAccount: (request) => {
      received.push(["declareAccount", request]);
      return Promise.resolve(responseOf("declare_account"));
    },
    declareCommodity: (request) => {
      received.push(["declareCommodity", request]);
      return Promise.resolve(responseOf("declare_commodity"));
    },
    assignUuids: (request) => {
      received.push(["assignUuids", request]);
      return Promise.resolve(responseOf("assign_uuids"));
    },
  };
}

const calls: readonly {
  call: OrchestratorCall;
  answer: Response;
}[] = [
  {
    call: { method: "validate", request: { journals: [...journals] } },
    answer: responseOf("validate"),
  },
  {
    call: { method: "balance", request: { journals: [...journals], market: true } },
    answer: responseOf("balance"),
  },
  {
    call: { method: "register", request: { journals: [...journals], patterns: ["bank"] } },
    answer: responseOf("register"),
  },
  {
    call: { method: "budget", request: { journals: [...journals], unbudgeted: "add" } },
    answer: responseOf("budget"),
  },
  {
    call: { method: "lots", request: { journals: [...journals], patterns: ["brokerage"] } },
    answer: responseOf("lots"),
  },
  {
    call: { method: "instruments", request: { journals: [...journals], exchange: "$" } },
    answer: responseOf("instruments"),
  },
  {
    call: { method: "transactions", request: { journals: [...journals] } },
    answer: responseOf("transactions"),
  },
  {
    call: { method: "print", request: { journals: [...journals], raw: true } },
    answer: responseOf("print"),
  },
  { call: { method: "rules", request: null }, answer: rules },
  { call: { method: "plugins", request: null }, answer: plugins },
  { call: { method: "journalAddresses", request: null }, answer: journalAddresses },
  {
    call: {
      method: "appendTransaction",
      request: { journals: [...journals], transaction: exampleTransaction },
    },
    answer: responseOf("append_transaction"),
  },
  {
    call: {
      method: "replaceTransaction",
      request: {
        journals: [...journals],
        uuid: "00000000-0000-4000-8000-000000000001",
        transaction: exampleTransaction,
      },
    },
    answer: responseOf("replace_transaction"),
  },
  {
    call: {
      method: "declareAccount",
      request: { journals: [...journals], account: "Assets:Bank:Checking" },
    },
    answer: responseOf("declare_account"),
  },
  {
    call: { method: "declareCommodity", request: { journals: [...journals], commodity: "USD" } },
    answer: responseOf("declare_commodity"),
  },
  {
    call: { method: "assignUuids", request: { journals: [...journals] } },
    answer: responseOf("assign_uuids"),
  },
];

describe("answerCall", () => {
  it.each(calls)(
    "calls $call.method with its request and keeps the id",
    async ({ call, answer }) => {
      const received: unknown[] = [];
      const message = await answerCall(createOrchestrator(received), { ...call, id: 7 });
      expect(message).toEqual({ id: 7, answer });
      expect(received).toEqual([
        call.request === null ? [call.method] : [call.method, call.request],
      ]);
    },
  );
});

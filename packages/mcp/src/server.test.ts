import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryTransport, type JSONRPCMessage } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { createMemoryStore, versionOfText } from "@ledgerlib/store";
import type {
  Orchestrator,
  AppendTransactionRequest,
  BalanceRequest,
  BudgetRequest,
  Command,
  DeclareAccountRequest,
  DeclareCommodityRequest,
  Response,
  InstrumentsRequest,
  JournalSetRequest,
  LotsRequest,
  PrintRequest,
  RegisterRequest,
  ReplaceTransactionRequest,
  TransactionsRequest,
} from "@ledgerlib/orchestrator";
import { builtinConfig, builtinPlugins, createOrchestrator } from "@ledgerlib/orchestrator";
import { createFileStore } from "@ledgerlib/fs-node";
import { createMcpServer, type StoreWording } from "./server.js";
import { lineIssuesOf, requestIssuesOf } from "@ledgerlib/orchestrator/internal";
import { expectOkAsDiagnosticsSay } from "../../orchestrator/test-support/response-ok.js";

type Received = {
  validate: JournalSetRequest[];
  balance: BalanceRequest[];
  register: RegisterRequest[];
  budget: BudgetRequest[];
  lots: LotsRequest[];
  instruments: InstrumentsRequest[];
  transactions: TransactionsRequest[];
  print: PrintRequest[];
  appendTransaction: AppendTransactionRequest[];
  replaceTransaction: ReplaceTransactionRequest[];
  declareAccount: DeclareAccountRequest[];
  declareCommodity: DeclareCommodityRequest[];
  assignUuids: JournalSetRequest[];
};

const cleanResponse: Response = {
  ok: true,
  command: "balance",
  output: "100 ACME Assets:Brokerage\n",
  rows: [
    {
      kind: "account",
      account: "Assets:Brokerage",
      depth: 0,
      amounts: [{ commodity: "ACME", quantity: "100" }],
    },
  ],
  diagnostics: [],
  journals: [],
};

const issueResponse: Response = {
  ok: false,
  command: "balance",
  diagnostics: [
    {
      on: "request",
      kind: "journal",
      code: "journal/unreadable",
      subject: "main.journal",
      message: "The journal cannot be read.",
    },
  ],
  journals: [],
};

const errorDiagnosticResponse: Response = {
  ok: false,
  command: "validate",
  diagnostics: [
    {
      on: "line",
      journal: "main",
      address: "main.journal",
      line: 3,
      column: 1,
      severity: "error",
      code: "unbalanced-transaction",
      message: "The transaction does not balance.",
    },
  ],
  journals: [],
};

const rules: Response = {
  ok: true,
  command: "rules",
  rows: [
    {
      kind: "rule",
      code: "unbalanced-transaction",
      plugin: "balance-check",
      description: "A transaction must balance.",
      severity: "error",
    },
  ],
  diagnostics: [],
  journals: [],
};

const plugins: Response = {
  ok: true,
  command: "plugins",
  rows: [
    { kind: "config", origin: "built-in" },
    { kind: "plugin", name: "balance-check", reports: ["balance"] },
  ],
  diagnostics: [],
  journals: [],
};

const journalListing: Response = {
  ok: true,
  command: "journal_addresses",
  rows: [
    { kind: "journal-address", address: "main.journal" },
    { kind: "journal-address", address: "2025/cash.ledger" },
  ],
  diagnostics: [],
  journals: [],
};

const failedJournalListing: Response = {
  ok: false,
  command: "journal_addresses",
  rows: [],
  diagnostics: [
    {
      on: "request",
      kind: "store",
      code: "store/failed",
      subject: "the journal store",
      message: "The folder cannot be listed.",
    },
  ],
  journals: [],
};

function createFakeOrchestrator(response: Response): {
  orchestrator: Orchestrator;
  received: Received;
} {
  const received: Received = {
    validate: [],
    balance: [],
    register: [],
    budget: [],
    lots: [],
    instruments: [],
    transactions: [],
    print: [],
    appendTransaction: [],
    replaceTransaction: [],
    declareAccount: [],
    declareCommodity: [],
    assignUuids: [],
  };
  const orchestrator: Orchestrator = {
    validate: (request) => {
      received.validate.push(request);
      return Promise.resolve(response);
    },
    balance: (request) => {
      received.balance.push(request);
      return Promise.resolve(response);
    },
    register: (request) => {
      received.register.push(request);
      return Promise.resolve(response);
    },
    budget: (request) => {
      received.budget.push(request);
      return Promise.resolve(response);
    },
    lots: (request) => {
      received.lots.push(request);
      return Promise.resolve(response);
    },
    instruments: (request) => {
      received.instruments.push(request);
      return Promise.resolve(response);
    },
    transactions: (request) => {
      received.transactions.push(request);
      return Promise.resolve(response);
    },
    print: (request) => {
      received.print.push(request);
      return Promise.resolve(response);
    },
    rules: () => Promise.resolve(rules),
    plugins: () => Promise.resolve(plugins),
    journalAddresses: () => Promise.resolve(journalListing),
    appendTransaction: (request) => {
      received.appendTransaction.push(request);
      return Promise.resolve(response);
    },
    replaceTransaction: (request) => {
      received.replaceTransaction.push(request);
      return Promise.resolve(response);
    },
    declareAccount: (request) => {
      received.declareAccount.push(request);
      return Promise.resolve(response);
    },
    declareCommodity: (request) => {
      received.declareCommodity.push(request);
      return Promise.resolve(response);
    },
    assignUuids: (request) => {
      received.assignUuids.push(request);
      return Promise.resolve(response);
    },
  };
  return { orchestrator, received };
}

type Reply = {
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly message: string };
};

type Client = {
  readonly call: (method: string, params?: Record<string, unknown>) => Promise<Reply>;
  readonly notify: (method: string, params: Record<string, unknown>) => Promise<void>;
};

function connectClient(orchestrator: Orchestrator): Promise<Client> {
  return connectClientWith(() => orchestrator);
}

async function connectClientWith(
  orchestratorFor: (signal: AbortSignal) => Orchestrator,
  wording?: StoreWording,
  report?: (line: string) => void,
): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const waiting = new Map<number, (reply: Reply) => void>();
  // The transport's own callback property is its only way to receive.
  // oxlint-disable-next-line unicorn/prefer-add-event-listener
  clientSide.onmessage = (message: JSONRPCMessage) => {
    if ("id" in message && typeof message.id === "number") {
      waiting.get(message.id)?.(message as Reply);
    }
  };
  await createMcpServer(orchestratorFor, "0.0.0", wording, report).connect(serverSide);
  await clientSide.start();
  let nextId = 1;
  const call = (method: string, params: Record<string, unknown> = {}): Promise<Reply> => {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      void clientSide.send({ jsonrpc: "2.0", id, method, params });
    });
  };
  await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test-client", version: "0.0.0" },
  });
  await clientSide.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const notify = (method: string, params: Record<string, unknown>): Promise<void> =>
    clientSide.send({ jsonrpc: "2.0", method, params });
  return { call, notify };
}

const focusJournal = { name: "main", address: "main.journal" };

describe("tools", () => {
  it("lists the fourteen tools", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly { name: string; description: string }[];
    expect(tools.map((tool) => tool.name).toSorted()).toEqual([
      "append_transaction",
      "assign_uuids",
      "balance",
      "budget",
      "declare_account",
      "declare_commodity",
      "instruments",
      "journal_addresses",
      "lots",
      "print",
      "register",
      "replace_transaction",
      "transactions",
      "validate",
    ]);
    const validate = tools.find((tool) => tool.name === "validate");
    expect(validate?.description).toContain("Start with validate and balance");
  });

  it("says in each report with amounts that a row amount is exact, with a fraction where its decimals never end", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly { name: string; description: string }[];
    for (const name of ["balance", "register", "budget", "lots", "instruments"]) {
      const tool = tools.find((each) => each.name === name);
      expect(tool?.description).toContain(
        "A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator).",
      );
      expect(tool?.description).not.toContain("carry up to the decimals cap");
    }
  });

  it("forwards validate journals unchanged and omits absent fields", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "validate",
      arguments: {
        journals: [focusJournal, { name: "prices", source: "P 2025-01-01 ACME $10\n" }],
      },
    });
    expect(received.validate).toEqual([
      { journals: [focusJournal, { name: "prices", source: "P 2025-01-01 ACME $10\n" }] },
    ]);
  });

  it("forwards balance valuation fields", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "balance",
      arguments: {
        journals: [focusJournal],
        market: true,
        exchange: "$",
        basis: false,
        now: "2025/01/02 03:04:05",
      },
    });
    expect(received.balance).toEqual([
      {
        journals: [focusJournal],
        market: true,
        exchange: "$",
        basis: false,
        now: "2025/01/02 03:04:05",
      },
    ]);
  });

  it("forwards the filter, period, depth, sort and payee fields", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const filters = {
      begin: "2024-01",
      end: "2024-07-01",
      period: "2024",
      depth: 2,
      sort: "payee, -amount",
      payees: ["grocer"],
      patterns: ["^expenses"],
    };
    await client.call("tools/call", {
      name: "register",
      arguments: { journals: [focusJournal], interval: "monthly", ...filters },
    });
    await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal], ...filters, sort: "-total" },
    });
    expect(received.register).toEqual([
      { journals: [focusJournal], interval: "monthly", ...filters },
    ]);
    expect(received.balance).toEqual([{ journals: [focusJournal], ...filters, sort: "-total" }]);
  });

  it("forwards flat to balance alone", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal], flat: true },
    });
    await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal], flat: false },
    });
    expect(received.balance).toEqual([
      { journals: [focusJournal], flat: true },
      { journals: [focusJournal], flat: false },
    ]);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      readonly name: string;
      readonly inputSchema: { readonly properties: Readonly<Record<string, unknown>> };
    }[];
    const propertiesOf = (name: string) =>
      Object.keys(tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {});
    expect(propertiesOf("balance")).toContain("flat");
    expect(propertiesOf("register")).not.toContain("flat");
  });

  it("omits optional fields of a bare balance request", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", { name: "balance", arguments: { journals: [focusJournal] } });
    expect(received.balance).toEqual([{ journals: [focusJournal] }]);
    expect(Object.keys(received.balance[0] ?? {})).toEqual(["journals"]);
  });

  it("forwards every budget field, and omits the absent ones", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const fields = {
      begin: "2024-01",
      end: "2024-07-01",
      period: "2024",
      interval: "monthly",
      depth: 2,
      flat: false,
      now: "2024-06-30",
      patterns: ["^expenses"],
      unbudgeted: "add",
    };
    await client.call("tools/call", {
      name: "budget",
      arguments: { journals: [focusJournal], ...fields },
    });
    await client.call("tools/call", { name: "budget", arguments: { journals: [focusJournal] } });
    expect(received.budget).toEqual([
      { journals: [focusJournal], ...fields },
      { journals: [focusJournal] },
    ]);
    expect(Object.keys(received.budget[1] ?? {})).toEqual(["journals"]);
  });

  it.each(["hide", "add", "only"])("forwards unbudgeted %s to the budget", async (unbudgeted) => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "budget",
      arguments: { journals: [focusJournal], unbudgeted },
    });
    expect(received.budget).toEqual([{ journals: [focusJournal], unbudgeted }]);
  });

  it.each([
    ["a payee", { payees: ["grocer"] }],
    ["a sort", { sort: "-total" }],
    ["a market valuation", { market: true }],
    ["an exchange", { exchange: "USD" }],
    ["a cost basis", { basis: true }],
    ["an unbudgeted that is not hide, add or only", { unbudgeted: "all" }],
    ["an interval that is not one of the five", { interval: "hourly" }],
  ])("refuses a budget call with %s before it reaches the orchestrator", async (_label, field) => {
    expect(await refused("budget", { journals: [focusJournal], ...field })).toBe(true);
  });

  it("describes the budget's rows, its unbudgeted accounts and its period in plain words", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      readonly name: string;
      readonly description: string;
      readonly inputSchema: {
        readonly properties: Readonly<Record<string, { readonly description?: string }>>;
      };
    }[];
    const budget = tools.find((tool) => tool.name === "budget");
    expect(budget?.description).toContain('kind "budget-account"');
    expect(budget?.description).toContain('kind "budget-total"');
    expect(budget?.description).toContain("never today's date");
    expect(budget?.inputSchema.properties["unbudgeted"]?.description).toContain("--add-budget");
    expect(budget?.inputSchema.properties["now"]?.description).not.toContain("value at");
  });

  it("forwards register patterns with valuation fields", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "register",
      arguments: { journals: [focusJournal], patterns: ["^assets:bank"], market: true },
    });
    expect(received.register).toEqual([
      { journals: [focusJournal], patterns: ["^assets:bank"], market: true },
    ]);
  });

  it("forwards lots patterns", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "lots",
      arguments: { journals: [focusJournal], patterns: ["brokerage"] },
    });
    expect(received.lots).toEqual([{ journals: [focusJournal], patterns: ["brokerage"] }]);
  });

  it("forwards instruments fields and takes no basis", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "instruments",
      arguments: {
        journals: [focusJournal],
        patterns: ["brokerage"],
        market: true,
        exchange: "$",
        now: "2025-01-02",
      },
    });
    expect(received.instruments).toEqual([
      {
        journals: [focusJournal],
        patterns: ["brokerage"],
        market: true,
        exchange: "$",
        now: "2025-01-02",
      },
    ]);
    const listing = await client.call("tools/list");
    const tools = listing.result?.["tools"] as readonly {
      name: string;
      inputSchema: { properties: Record<string, unknown> };
    }[];
    const instruments = tools.find((tool) => tool.name === "instruments");
    expect(Object.keys(instruments?.inputSchema.properties ?? {})).not.toContain("basis");
  });

  it("returns the response as structured content and as text", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["structuredContent"]).toEqual(cleanResponse);
    expect(reply.result?.["content"]).toEqual([
      { type: "text", text: JSON.stringify(cleanResponse, null, 2) },
    ]);
    expect(reply.result?.["isError"] ?? false).toBe(false);
  });

  it("marks a call with request issues as an error", async () => {
    const client = await connectClient(createFakeOrchestrator(issueResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toEqual(issueResponse);
  });

  it("does not mark an error diagnostic as a failed call", async () => {
    const client = await connectClient(
      createFakeOrchestrator(errorDiagnosticResponse).orchestrator,
    );
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"] ?? false).toBe(false);
    expect(reply.result?.["structuredContent"]).toEqual(errorDiagnosticResponse);
  });

  it("keeps the include chain of a diagnostic in a part", async () => {
    const inPart: Response = {
      ...errorDiagnosticResponse,
      diagnostics: [
        {
          on: "line",
          journal: "main",
          address: "parts/2024.journal",
          includedFrom: [{ address: "main.journal", line: 5, column: 1 }],
          line: 3,
          column: 1,
          severity: "error",
          code: "unbalanced-transaction",
          message: "The transaction does not balance.",
        },
      ],
    };
    const client = await connectClient(createFakeOrchestrator(inPart).orchestrator);
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["structuredContent"]).toEqual(inPart);
  });

  it("rejects an empty journal list", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [] },
    });
    expect(received.validate).toEqual([]);
    expect(reply.error !== undefined || reply.result?.["isError"] === true).toBe(true);
  });
});

const exampleTransaction = {
  date: "2026-01-05",
  payee: "Example Grocer",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "50.00", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const refusedWriteResponse: Response = {
  ...errorDiagnosticResponse,
  command: "append_transaction",
  journals: [],
};

async function refused(name: string, arguments_: Record<string, unknown>): Promise<boolean> {
  const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
  const client = await connectClient(orchestrator);
  const reply = await client.call("tools/call", { name, arguments: arguments_ });
  const calls = Object.values(received).reduce((total, list) => total + list.length, 0);
  return calls === 0 && (reply.error !== undefined || reply.result?.["isError"] === true);
}

describe("write tools", () => {
  type ToolListing = {
    name: string;
    description: string;
    inputSchema: { properties: Record<string, unknown>; additionalProperties?: boolean };
    outputSchema: { properties: { command: { enum: string[] } } };
  };

  async function listedTool(name: string): Promise<ToolListing | undefined> {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly ToolListing[];
    return tools.find((tool) => tool.name === name);
  }

  it.each([
    ["append_transaction", ["journals", "uuid", "part", "expectedVersion", "transaction"]],
    ["replace_transaction", ["journals", "uuid", "expectedVersion", "transaction"]],
    ["declare_account", ["journals", "part", "expectedVersion", "account"]],
    ["declare_commodity", ["journals", "part", "expectedVersion", "commodity"]],
    ["assign_uuids", ["journals", "part", "expectedVersion"]],
  ])("lists %s with its inputs and no others", async (name, inputs) => {
    const tool = await listedTool(name);
    expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual(inputs.toSorted());
    expect(tool?.inputSchema.additionalProperties).toBe(false);
    expect(tool?.description).toContain("focus journal");
    expect(tool?.outputSchema.properties.command.enum).toContain(name);
  });

  it("widens the response's command to every command", async () => {
    const tool = await listedTool("validate");
    expect(tool?.outputSchema.properties.command.enum.toSorted()).toEqual([
      "append_transaction",
      "assign_uuids",
      "balance",
      "budget",
      "declare_account",
      "declare_commodity",
      "instruments",
      "journal_addresses",
      "lots",
      "plugins",
      "print",
      "register",
      "replace_transaction",
      "rules",
      "transactions",
      "validate",
    ]);
  });

  it("rejects an unknown key in a write tool's arguments", async () => {
    await expect(
      refused("declare_account", {
        journals: [focusJournal],
        account: "Assets:Bank:Checking",
        extra: 1,
      }),
    ).resolves.toBe(true);
  });

  it("rejects a transaction with fewer than two postings", async () => {
    await expect(
      refused("append_transaction", {
        journals: [focusJournal],
        transaction: { ...exampleTransaction, postings: [exampleTransaction.postings[0]] },
      }),
    ).resolves.toBe(true);
  });

  it("rejects an unknown key inside a transaction and a status that is not allowed", async () => {
    await expect(
      refused("append_transaction", {
        journals: [focusJournal],
        transaction: { ...exampleTransaction, extra: 1 },
      }),
    ).resolves.toBe(true);
    await expect(
      refused("append_transaction", {
        journals: [focusJournal],
        transaction: { ...exampleTransaction, status: "voided" },
      }),
    ).resolves.toBe(true);
  });

  it.each([
    [
      "both kinds",
      { unit: { quantity: "1", commodity: "SGD" }, total: { quantity: "1", commodity: "SGD" } },
    ],
    ["no kind", {}],
    ["an unknown kind", { kind: "total", amount: { quantity: "1", commodity: "SGD" } }],
    ["a quantity that is not text", { total: { quantity: 1, commodity: "SGD" } }],
  ])("rejects a cost with %s, saying what a cost looks like", async (_name, cost) => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const [food, bank] = exampleTransaction.postings;
    const reply = await client.call("tools/call", {
      name: "append_transaction",
      arguments: {
        journals: [focusJournal],
        transaction: { ...exampleTransaction, postings: [{ ...food, cost }, bank] },
      },
    });
    expect(received.appendTransaction).toEqual([]);
    expect(JSON.stringify(reply)).toContain("Give the cost as one of unit or total");
  });

  it("tells an agent which list says what a replace loses", async () => {
    for (const name of ["transactions", "replace_transaction"]) {
      const tool = await listedTool(name);
      expect(tool?.description).toContain("lostOnReplace");
    }
  });

  it("says that a replace keeps only the costs and tags it is given", async () => {
    const replace = await listedTool("replace_transaction");
    expect(replace?.description).toContain("A cost or tag left out is removed");
  });

  it("forwards append_transaction without the optional fields left out", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "append_transaction",
      arguments: { journals: [focusJournal], transaction: exampleTransaction },
    });
    expect(received.appendTransaction).toEqual([
      { journals: [focusJournal], transaction: exampleTransaction },
    ]);
    const transaction = received.appendTransaction[0]?.transaction;
    expect(Object.keys(transaction ?? {}).toSorted()).toEqual(["date", "payee", "postings"]);
    expect(Object.keys(transaction?.postings[1] ?? {})).toEqual(["account"]);
  });

  it("forwards every optional field of a transaction when given", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const full = {
      date: "2026-01-05",
      payee: "Example Grocer",
      status: "cleared",
      code: "1001",
      note: "weekly shop",
      tags: [
        { key: "item", value: "pears" },
        { key: "item", value: "plums" },
      ],
      postings: [
        {
          account: "Expenses:Food",
          amount: { quantity: "50.00", commodity: "USD" },
          cost: { total: { quantity: "68.00", commodity: "SGD" } },
          note: "food",
          tags: [{ key: "stall", value: "7" }],
        },
        {
          account: "Assets:Bank:Checking",
          amount: { quantity: "-50.00", commodity: "USD" },
          cost: { unit: { quantity: "1.36", commodity: "SGD" } },
        },
        { account: "Equity:Opening" },
      ],
    };
    await client.call("tools/call", {
      name: "append_transaction",
      arguments: { journals: [focusJournal], transaction: full },
    });
    expect(received.appendTransaction).toEqual([{ journals: [focusJournal], transaction: full }]);
  });

  it("forwards append_transaction's part", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "append_transaction",
      arguments: {
        journals: [focusJournal],
        part: "parts/2025.journal",
        transaction: exampleTransaction,
      },
    });
    expect(received.appendTransaction).toEqual([
      { journals: [focusJournal], part: "parts/2025.journal", transaction: exampleTransaction },
    ]);
  });

  it("describes a write to a journal with parts: the one part written, and part with expectedVersion", async () => {
    const append = await listedTool("append_transaction");
    expect(append?.description).toContain(
      "In a journal whose include lines read parts, a write changes one part",
    );
    expect(append?.description).toContain(
      "On a journal with parts, a transaction goes to the end of its top part, the journal's own address, unless part names another part; name the part to keep the top part short.",
    );
    const declare = await listedTool("declare_account");
    expect(declare?.description).toContain("in whichever part of the journal");
    expect(declare?.description).toContain("request/part-after-use");
    const assign = await listedTool("assign_uuids");
    expect(assign?.description).toContain("request/part-required");
    const part = append?.inputSchema.properties["part"] as { description?: string } | undefined;
    expect(part?.description).toContain("request/not-a-part");
    const replace = await listedTool("replace_transaction");
    expect(replace?.description).toContain("writes the part that holds it");
  });

  it("forwards the part of declare_account, declare_commodity and assign_uuids", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const part = "parts/2025.journal";
    await client.call("tools/call", {
      name: "declare_account",
      arguments: { journals: [focusJournal], part, account: "Expenses:Food" },
    });
    await client.call("tools/call", {
      name: "declare_commodity",
      arguments: { journals: [focusJournal], part, commodity: "USD" },
    });
    await client.call("tools/call", {
      name: "assign_uuids",
      arguments: { journals: [focusJournal], part },
    });
    expect(received.declareAccount).toEqual([
      { journals: [focusJournal], part, account: "Expenses:Food" },
    ]);
    expect(received.declareCommodity).toEqual([
      { journals: [focusJournal], part, commodity: "USD" },
    ]);
    expect(received.assignUuids).toEqual([{ journals: [focusJournal], part }]);
  });

  it("forwards replace_transaction with its uuid", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    const uuid = "00000000-0000-4000-8000-000000000001";
    await client.call("tools/call", {
      name: "replace_transaction",
      arguments: { journals: [focusJournal], uuid, transaction: exampleTransaction },
    });
    expect(received.replaceTransaction).toEqual([
      { journals: [focusJournal], uuid, transaction: exampleTransaction },
    ]);
  });

  it("forwards declare_account, declare_commodity and assign_uuids", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "declare_account",
      arguments: { journals: [focusJournal], account: "Assets:Bank:Checking" },
    });
    await client.call("tools/call", {
      name: "declare_commodity",
      arguments: { journals: [focusJournal], commodity: "USD" },
    });
    await client.call("tools/call", {
      name: "assign_uuids",
      arguments: { journals: [focusJournal] },
    });
    expect(received.declareAccount).toEqual([
      { journals: [focusJournal], account: "Assets:Bank:Checking" },
    ]);
    expect(received.declareCommodity).toEqual([{ journals: [focusJournal], commodity: "USD" }]);
    expect(received.assignUuids).toEqual([{ journals: [focusJournal] }]);
  });

  // A refused write did not happen, so the call failed and an agent that reads only isError must see that.
  it("marks a refused write as an error and keeps its diagnostics as structured content", async () => {
    const client = await connectClient(createFakeOrchestrator(refusedWriteResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "append_transaction",
      arguments: { journals: [focusJournal], transaction: exampleTransaction },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toEqual(refusedWriteResponse);
  });

  it("does not mark a write that happened as an error", async () => {
    const client = await connectClient(
      createFakeOrchestrator({ ...cleanResponse, command: "declare_account" }).orchestrator,
    );
    const reply = await client.call("tools/call", {
      name: "declare_account",
      arguments: { journals: [focusJournal], account: "Assets:Bank:Checking" },
    });
    expect(reply.result?.["isError"]).toBe(false);
  });

  it("describes the failed call, the retry, a missing journal and the check after a stop", async () => {
    const tool = await listedTool("append_transaction");
    expect(tool?.description).toContain("isError is true");
    expect(tool?.description).toContain("journal/moved");
    expect(tool?.description).toContain("reads the journal afresh and tries once more");
    expect(tool?.description).toContain("server/write-outcome-unknown");
    expect(tool?.description).toContain("same uuid again writes nothing");
    expect(tool?.description).toContain(
      "A write to an address that holds no journal creates one there.",
    );
    expect(tool?.description).toContain("may already have been saved");
    expect(tool?.description).not.toMatch(/\b(file|folder|disk|path)\b/u);
  });

  it("tells an agent the store's own words for its addresses, its listing and a write that creates", async () => {
    const wording = {
      address: "An address is a key such as kv:household.",
      listing: "Every key the example store holds.",
      creates: "A write to a new key creates it.",
    };
    const client = await connectClientWith(
      () => createFakeOrchestrator(cleanResponse).orchestrator,
      wording,
    );
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      name: string;
      description: string;
      inputSchema: { properties: Record<string, unknown> };
    }[];
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    expect(byName.get("journal_addresses")?.description).toContain(wording.listing);
    expect(byName.get("append_transaction")?.description).toContain(wording.creates);
    expect(JSON.stringify(byName.get("validate")?.inputSchema.properties)).toContain(
      wording.address,
    );
  });

  it("points replace_transaction at the transactions tool for the uuid", async () => {
    const tool = await listedTool("replace_transaction");
    expect(tool?.description).toContain("Find the uuid with the transactions tool");
  });

  it("forwards transactions journals and describes its output", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "transactions",
      arguments: { journals: [focusJournal] },
    });
    expect(received.transactions).toEqual([{ journals: [focusJournal] }]);
    const tool = await listedTool("transactions");
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual([
      "journals",
      "offset",
      "limit",
    ]);
    expect(tool?.description).toContain("uuid (null when it has none)");
    expect(tool?.description).toContain("assign_uuids first");
  });

  it.each(["transactions", "print", "register", "lots"])(
    "forwards a page of %s, and describes the row count",
    async (name) => {
      const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
      const client = await connectClient(orchestrator);
      await client.call("tools/call", {
        name,
        arguments: { journals: [focusJournal], offset: -50, limit: 50 },
      });
      expect(received[name as "transactions" | "print" | "register" | "lots"]).toEqual([
        { journals: [focusJournal], offset: -50, limit: 50 },
      ]);
      const tool = await listedTool(name);
      expect(tool?.description).toContain("rowCount");
      expect(tool?.description).toContain("offset");
    },
  );

  it.each([{ offset: 1.5 }, { limit: -1 }, { offset: "5" }])(
    "refuses a page of transactions given as %o in its arguments",
    async (page) => {
      await expect(refused("transactions", { journals: [focusJournal], ...page })).resolves.toBe(
        true,
      );
    },
  );

  it("forwards print patterns, payees, dates and raw, and describes its output", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "print",
      arguments: {
        journals: [focusJournal],
        patterns: ["Food"],
        payees: ["Grocer"],
        begin: "2024-01-01",
        end: "2024-02-01",
        raw: true,
      },
    });
    expect(received.print).toEqual([
      {
        journals: [focusJournal],
        begin: "2024-01-01",
        end: "2024-02-01",
        payees: ["Grocer"],
        patterns: ["Food"],
        raw: true,
      },
    ]);
    const tool = await listedTool("print");
    expect(tool?.description).toContain("selects whole transactions");
    expect(tool?.description).toContain('as kind "printed-transaction"');
  });

  it("refuses an interval, a depth or a sort in print's arguments", async () => {
    for (const extra of [{ interval: "monthly" }, { depth: 2 }, { sort: "date" }]) {
      await expect(refused("print", { journals: [focusJournal], ...extra })).resolves.toBe(true);
    }
  });

  it("says give at least two postings once", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "append_transaction",
      arguments: {
        journals: [focusJournal],
        transaction: { ...exampleTransaction, postings: [exampleTransaction.postings[0]] },
      },
    });
    expect(JSON.stringify(reply).split("Give at least two postings.")).toHaveLength(2);
  });

  it("marks a write with request issues as an error", async () => {
    const client = await connectClient(createFakeOrchestrator(issueResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "assign_uuids",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"]).toBe(true);
  });
});

async function textOfReply(arguments_: Record<string, unknown>): Promise<string> {
  const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
  const reply = await client.call("tools/call", { name: "validate", arguments: arguments_ });
  return JSON.stringify(reply);
}

describe("input validation", () => {
  const journalsHelp =
    "Give at least one journal, each with a name and either its address in the journal store or its text as source.";

  it("says what to give when the journal list is empty", async () => {
    expect(await textOfReply({ journals: [] })).toContain(journalsHelp);
  });

  it("says what to give once when the journal list is empty", async () => {
    expect((await textOfReply({ journals: [] })).split(journalsHelp)).toHaveLength(2);
  });

  it("says what to give when a journal has neither address nor source", async () => {
    expect(await textOfReply({ journals: [{ name: "main" }] })).toContain(journalsHelp);
  });

  it("rejects an unknown key on a journal", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [{ ...focusJournal, folder: "elsewhere" }] },
    });
    expect(received.validate).toEqual([]);
  });

  it("rejects an unknown argument", async () => {
    const { orchestrator, received } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient(orchestrator);
    await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [focusJournal], verbose: true },
    });
    expect(received.validate).toEqual([]);
  });

  it("describes the journals as a plain array, not a tuple", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      name: string;
      inputSchema: { properties: { journals: Record<string, unknown> } };
    }[];
    const journals = tools.find((tool) => tool.name === "validate")?.inputSchema.properties
      .journals;
    expect(journals?.["minItems"]).toBe(1);
    expect(journals).not.toHaveProperty("prefixItems");
  });
});

/** The balance tool's answer when the orchestrator answers with these diagnostics. */
async function answerWith(diagnostics: readonly unknown[]) {
  const response = {
    ok: false,
    command: "balance",
    diagnostics,
    journals: [],
  } as unknown as Response;
  const client = await connectClient(createFakeOrchestrator(response).orchestrator);
  return client.call("tools/call", { name: "balance", arguments: { journals: [focusJournal] } });
}

/** The branches of a JSON Schema's oneOf or anyOf, nested ones flattened, or the schema itself. */
function branchesOf(schema: unknown): readonly Record<string, unknown>[] {
  const node = schema as Record<string, unknown>;
  const options = (node["oneOf"] ?? node["anyOf"]) as readonly unknown[] | undefined;
  return options === undefined ? [node] : options.flatMap(branchesOf);
}

/** A branch's constant `on`, and whether it requires `on`. */
function onOf(branch: Record<string, unknown>) {
  return {
    on: (branch["properties"] as Record<string, { const?: unknown }>)["on"]?.const,
    required: (branch["required"] as readonly string[]).includes("on"),
  };
}

describe("the diagnostics in the output schema", () => {
  const unbalanced = {
    journal: "main",
    address: "main.journal",
    line: 3,
    column: 1,
    severity: "error",
    code: "balancing/unbalanced",
    message: "The transaction does not balance.",
  } as const;
  const hasErrors = {
    kind: "journal",
    code: "journal/has-errors",
    subject: "main.journal",
    message: "main.journal has an error, so balance did not run.",
  } as const;

  it("takes a line issue and a request issue, each with its on", async () => {
    const reply = await answerWith([
      { on: "line", ...unbalanced },
      { on: "request", ...hasErrors },
    ]);
    expect(reply.error).toBeUndefined();
    expect(reply.result?.["structuredContent"]).toMatchObject({
      diagnostics: [{ on: "line" }, { on: "request" }],
    });
  });

  // The server checks an answer against the schema only when no request issue made it an error.
  it.each([
    ["a line issue without on", [unbalanced]],
    ["a request issue without on", [hasErrors]],
    ["an entry whose on names neither kind", [{ on: "file", ...unbalanced }]],
  ])("refuses %s", async (_, diagnostics) => {
    const reply = await answerWith(diagnostics);
    expect(reply.error !== undefined || reply.result?.["isError"] === true).toBe(true);
    expect(JSON.stringify(reply)).toMatch(/output schema|structured content|Invalid/iu);
  });

  it("publishes each kind with on required as a constant", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      name: string;
      outputSchema: { properties: Record<string, { items?: unknown }> };
    }[];
    const items = tools.find((tool) => tool.name === "balance")?.outputSchema.properties[
      "diagnostics"
    ]?.items;
    expect(branchesOf(items).map(onOf)).toEqual([
      { on: "line", required: true },
      ...["config", "journal", "request", "store", "server"].map(() => ({
        on: "request",
        required: true,
      })),
    ]);
  });
});

describe("the journal_addresses tool", () => {
  it("takes no arguments and answers the listing as structured content and as text", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/call", { name: "journal_addresses", arguments: {} });
    expect(reply.result?.["structuredContent"]).toEqual(journalListing);
    expect(reply.result?.["content"]).toEqual([
      { type: "text", text: JSON.stringify(journalListing, null, 2) },
    ]);
    expect(reply.result?.["isError"]).toBe(false);
  });

  it("marks a listing with request issues as an error", async () => {
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient({
      ...orchestrator,
      journalAddresses: () => Promise.resolve(failedJournalListing),
    });
    const reply = await client.call("tools/call", { name: "journal_addresses", arguments: {} });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toEqual(failedJournalListing);
  });

  it("rejects an argument", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/call", {
      name: "journal_addresses",
      arguments: { folder: "2025" },
    });
    expect(reply.error !== undefined || reply.result?.["isError"] === true).toBe(true);
  });

  it("describes itself in plain words with a strict empty input and an output schema", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("tools/list");
    const tools = reply.result?.["tools"] as readonly {
      name: string;
      description: string;
      inputSchema: { properties?: Record<string, unknown>; additionalProperties?: unknown };
      outputSchema: { properties: Record<string, unknown> };
    }[];
    const listing = tools.find((tool) => tool.name === "journal_addresses");
    expect(listing?.description).toContain('rows of kind "journal-address"');
    expect(listing?.description).toContain(
      "The addresses of the journals the journal store holds.",
    );
    expect(listing?.inputSchema.properties ?? {}).toEqual({});
    expect(listing?.inputSchema.additionalProperties).toBe(false);
    expect(Object.keys(listing?.outputSchema.properties ?? {}).toSorted()).toEqual([
      "command",
      "diagnostics",
      "journals",
      "ok",
      "output",
      "rowCount",
      "rows",
      "written",
    ]);
  });
});

describe("cancellation", () => {
  it("aborts the signal an orchestrator call was given when the client cancels the request", async () => {
    const signals: AbortSignal[] = [];
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const client = await connectClientWith((signal) => {
      signals.push(signal);
      return { ...orchestrator, balance: () => new Promise<Response>(() => undefined) };
    });
    void client.call("tools/call", { name: "balance", arguments: { journals: [focusJournal] } });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    await client.notify("notifications/cancelled", { requestId: 2, reason: "no longer needed" });
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe("a failing orchestrator", () => {
  it("answers a rejected call as a failed tool call with a response of server/failed", async () => {
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient({
      ...orchestrator,
      balance: () => Promise.reject(new Error("noisy-plugin threw")),
    });
    const reply = await client.call("tools/call", {
      name: "balance",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toEqual({
      ok: false,
      command: "balance",
      diagnostics: [
        {
          on: "request",
          kind: "server",
          code: "server/failed",
          subject: "balance",
          message: "The server failed while answering balance: noisy-plugin threw",
        },
      ],
      journals: [focusJournal],
    });
    expectOkAsDiagnosticsSay(reply.result?.["structuredContent"] as Response);
  });

  it("keeps answering the next call", async () => {
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient({
      ...orchestrator,
      balance: () => Promise.reject(new Error("noisy-plugin threw")),
    });
    await client.call("tools/call", { name: "balance", arguments: { journals: [focusJournal] } });
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["structuredContent"]).toEqual(cleanResponse);
  });
});

describe("resources", () => {
  it("lists the journal addresses, plugins and rules resources", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("resources/list");
    const resources = reply.result?.["resources"] as readonly { uri: string; mimeType: string }[];
    expect(resources.map((resource) => resource.uri).toSorted()).toEqual([
      "ledgerlib://journal-addresses",
      "ledgerlib://plugins",
      "ledgerlib://rules",
    ]);
    expect(resources.every((resource) => resource.mimeType === "application/json")).toBe(true);
  });

  it("reads the rule catalogue as indented JSON", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("resources/read", { uri: "ledgerlib://rules" });
    expect(reply.result?.["contents"]).toEqual([
      {
        uri: "ledgerlib://rules",
        mimeType: "application/json",
        text: JSON.stringify(rules, null, 2),
      },
    ]);
  });

  it("answers a resource whose listing fails with a response of server/failed, not a protocol error", async () => {
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const client = await connectClient({
      ...orchestrator,
      rules: () => Promise.reject(new Error("the worker went away")),
    });
    const reply = await client.call("resources/read", { uri: "ledgerlib://rules" });
    expect(reply.error).toBeUndefined();
    const contents = (reply.result?.["contents"] ?? []) as readonly { text: string }[];
    expect(JSON.parse(contents[0]?.text ?? "")).toEqual({
      ok: false,
      command: "rules",
      diagnostics: [
        {
          on: "request",
          kind: "server",
          code: "server/failed",
          subject: "rules",
          message: "The server failed while answering rules: the worker went away",
        },
      ],
      journals: [],
    });
  });

  it("reads the journal address listing as indented JSON", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("resources/read", { uri: "ledgerlib://journal-addresses" });
    expect(reply.result?.["contents"]).toEqual([
      {
        uri: "ledgerlib://journal-addresses",
        mimeType: "application/json",
        text: JSON.stringify(journalListing, null, 2),
      },
    ]);
  });

  it("reads the plugin listing as indented JSON", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const reply = await client.call("resources/read", { uri: "ledgerlib://plugins" });
    expect(reply.result?.["contents"]).toEqual([
      {
        uri: "ledgerlib://plugins",
        mimeType: "application/json",
        text: JSON.stringify(plugins, null, 2),
      },
    ]);
  });
});

describe("over the orchestrator", () => {
  const personal = [
    "account Assets:Bank:Checking",
    "account Equity:Opening",
    "account Expenses:Food",
    "",
    "2026-01-01 Opening balance",
    "    Assets:Bank:Checking  1,000.00 USD",
    "    Equity:Opening",
    "",
    "2026-01-05 Grocer",
    "    Expenses:Food  50.00 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  function realOrchestrator(): Orchestrator {
    return createOrchestrator({
      store: createMemoryStore({ "personal.journal": personal }),
      config: {
        source: { kind: "built-in" },
        config: { plugins: [...builtinPlugins.values()] },
      },
      now: () => new Date(2026, 0, 31),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
  }

  it("validates a journal and then answers its balance", async () => {
    const client = await connectClient(realOrchestrator());
    const journals = [{ name: "personal", address: "personal.journal" }];
    const validated = await client.call("tools/call", {
      name: "validate",
      arguments: { journals },
    });
    expect(validated.result?.["structuredContent"]).toEqual({
      ok: true,
      command: "validate",
      diagnostics: [],
      journals: [
        { name: "personal", address: "personal.journal", version: versionOfText(personal) },
      ],
    });
    const balanced = await client.call("tools/call", { name: "balance", arguments: { journals } });
    expect(balanced.result?.["isError"]).toBe(false);
    expect(balanced.result?.["structuredContent"]).toMatchObject({ ok: true, command: "balance" });
    const response = balanced.result?.["structuredContent"] as Response | undefined;
    expect(response?.output).toContain("950.00 USD  Assets:Bank:Checking");
  });

  it("answers a page of the transactions listing with its row count", async () => {
    const client = await connectClient(realOrchestrator());
    const journals = [{ name: "personal", address: "personal.journal" }];
    const reply = await client.call("tools/call", {
      name: "transactions",
      arguments: { journals, offset: -1, limit: 1 },
    });
    expect(reply.result?.["isError"]).toBe(false);
    const response = reply.result?.["structuredContent"] as Response;
    expect(response).toMatchObject({ ok: true, rowCount: 2, rows: [{ payee: "Grocer" }] });
  });

  it("locates an unbalanced transaction given inline", async () => {
    const client = await connectClient(realOrchestrator());
    const source =
      "2026-01-05 Grocer\n    Expenses:Food  50.00 USD\n    Assets:Bank:Checking  -40.00 USD\n";
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [{ name: "personal", source }] },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(response.ok).toBe(false);
    expect(response.diagnostics[0]).toMatchObject({
      on: "line",
      journal: "personal",
      line: 1,
      column: 1,
      severity: "error",
    });
    expect(response.diagnostics[0]).not.toHaveProperty("path");
  });

  it("preserves a plugin diagnostic for a whole posting through the MCP response", async () => {
    const source =
      "account Assets:Bank:Checking\n\n2026-01-05 Grocer\n    Expenses:Food:Groceries  50.00 USD\n    Assets:Bank:Checking  -50.00 USD\n";
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ "personal.journal": source }),
      config: {
        source: { kind: "built-in" },
        config: {
          plugins: [...builtinPlugins.values()],
          rules: { "accounts/undeclared-account": "error" },
        },
      },
      now: () => new Date(2026, 0, 31),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const client = await connectClient(orchestrator);
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [{ name: "personal", address: "personal.journal" }] },
    });

    const expected = {
      ok: false,
      command: "validate",
      diagnostics: [
        {
          on: "line",
          journal: "personal",
          address: "personal.journal",
          line: 4,
          column: 1,
          severity: "error",
          code: "accounts/undeclared-account",
          message:
            'The account "Expenses:Food:Groceries" is used but never declared. Add "account Expenses:Food:Groceries" above its first use, or check the account name for a typo.',
        },
      ],
      journals: [{ name: "personal", address: "personal.journal", version: versionOfText(source) }],
    };
    expect(reply.result?.["structuredContent"]).toEqual(expected);
    expect(reply.result?.["content"]).toContainEqual({
      type: "text",
      text: JSON.stringify(expected, null, 2),
    });
  });

  it("appends over append_transaction into a decimal comma journal in its marks, so 1.500 USD lands as 1,500 USD", async () => {
    const source =
      "--decimal-comma\n\naccount Assets:Bank:Checking\n\n2026-01-02 Opening balance\n    Assets:Bank:Checking  1.000,00 EUR\n    Equity:Opening\n";
    const store = createMemoryStore({ "personal.journal": source });
    const orchestrator = createOrchestrator({
      store,
      config: { source: { kind: "built-in" }, config: { plugins: [...builtinPlugins.values()] } },
      now: () => new Date(2026, 0, 31),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const client = await connectClient(orchestrator);
    const reply = await client.call("tools/call", {
      name: "append_transaction",
      arguments: {
        journals: [{ name: "personal", address: "personal.journal" }],
        transaction: {
          date: "2026-01-05",
          payee: "Example Cafe",
          postings: [
            { account: "Expenses:Food", amount: { quantity: "1.500", commodity: "USD" } },
            { account: "Assets:Bank:Checking" },
          ],
        },
      },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.ok).toBe(true);
    expect((await store.read("personal.journal")).text).toContain("Expenses:Food  1,500 USD\n");
  });

  // No report requires the uuid plugin: each reads uuids only when it is loaded.
  it.each([
    ["register", {}],
    ["lots", {}],
    ["instruments", { now: "2026-04-15" }],
  ])("answers %s with the uuid plugin left out, every uuid null", async (name, extra) => {
    const source = [
      "account Assets:Brokerage",
      "    ; booking: fifo",
      "account Assets:Deposits:Term",
      "    ; instrument: deposit",
      "    ; maturity: 2026-07-15",
      "    ; rate: 3.50%",
      "    ; day-count: act/365",
      "    ; compounding: simple",
      "    ; payout: maturity",
      "",
      "2026-01-10 Buy ACME",
      "    ; UUID: buy-1",
      "    Assets:Brokerage              10 ACME @ SGD 20.00",
      "    Assets:Bank:Checking",
      "",
      "2026-01-15 Place term deposit",
      "    ; UUID: place-1",
      "    Assets:Deposits:Term          SGD 10,000.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ "personal.journal": source }),
      config: {
        source: { kind: "built-in" },
        config: {
          plugins: [...builtinPlugins.values()].filter((plugin) => plugin.name !== "uuid"),
        },
      },
      now: () => new Date(2026, 3, 15),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const client = await connectClient(orchestrator);
    const reply = await client.call("tools/call", {
      name,
      arguments: { journals: [{ name: "personal", address: "personal.journal" }], ...extra },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    const uuids = (response.rows ?? []).filter((row) => "uuid" in row).map((row) => row["uuid"]);
    expect(uuids.length).toBeGreaterThan(0);
    expect(uuids.every((uuid) => uuid === null)).toBe(true);
  });
});

function writeHints(destructiveHint: boolean, idempotentHint: boolean) {
  return { readOnlyHint: false, openWorldHint: false, destructiveHint, idempotentHint };
}

describe("the contract an agent sees", () => {
  // Pins today's tool and resource contract, so each change the contract review makes shows here as a deliberate diff.
  it("names each tool's hints, input fields and answer fields, and each resource's URI", async () => {
    const client = await connectClient(createFakeOrchestrator(cleanResponse).orchestrator);
    const toolsReply = await client.call("tools/list");
    const tools = toolsReply.result?.["tools"] as readonly {
      name: string;
      annotations?: Record<string, unknown>;
      inputSchema: { properties?: Record<string, unknown> };
      outputSchema?: { properties?: Record<string, unknown> };
    }[];
    const contract = Object.fromEntries(
      tools
        .map((tool) => [
          tool.name,
          {
            annotations: tool.annotations ?? null,
            input: Object.keys(tool.inputSchema.properties ?? {}).toSorted(),
            output: Object.keys(tool.outputSchema?.properties ?? {}).toSorted(),
          },
        ])
        .toSorted(([left], [right]) => String(left).localeCompare(String(right))),
    );
    const response = [
      "command",
      "diagnostics",
      "journals",
      "ok",
      "output",
      "rowCount",
      "rows",
      "written",
    ];
    const read = { readOnlyHint: true, openWorldHint: false };
    const journalsOnly = { annotations: read, input: ["journals"], output: response };
    const report = ["begin", "depth", "end", "journals", "patterns", "payees", "period", "sort"];
    const valuation = ["basis", "exchange", "market", "now"];
    expect(contract).toEqual({
      append_transaction: {
        annotations: writeHints(false, false),
        input: ["expectedVersion", "journals", "part", "transaction", "uuid"],
        output: response,
      },
      assign_uuids: {
        annotations: writeHints(false, true),
        input: ["expectedVersion", "journals", "part"],
        output: response,
      },
      balance: {
        annotations: read,
        input: [...report, ...valuation, "flat"].toSorted(),
        output: response,
      },
      budget: {
        annotations: read,
        input: [
          "begin",
          "depth",
          "end",
          "flat",
          "interval",
          "journals",
          "now",
          "patterns",
          "period",
          "unbudgeted",
        ],
        output: response,
      },
      declare_account: {
        annotations: writeHints(false, true),
        input: ["account", "expectedVersion", "journals", "part"],
        output: response,
      },
      declare_commodity: {
        annotations: writeHints(false, true),
        input: ["commodity", "expectedVersion", "journals", "part"],
        output: response,
      },
      instruments: {
        annotations: read,
        input: ["exchange", "journals", "market", "now", "patterns"],
        output: response,
      },
      journal_addresses: { annotations: read, input: [], output: response },
      lots: {
        annotations: read,
        input: ["journals", "limit", "offset", "patterns"],
        output: response,
      },
      print: {
        annotations: read,
        input: [
          "begin",
          "end",
          "journals",
          "limit",
          "offset",
          "patterns",
          "payees",
          "period",
          "raw",
        ],
        output: response,
      },
      register: {
        annotations: read,
        input: [...report, ...valuation, "interval", "limit", "offset"].toSorted(),
        output: response,
      },
      replace_transaction: {
        annotations: writeHints(true, true),
        input: ["expectedVersion", "journals", "transaction", "uuid"],
        output: response,
      },
      transactions: { annotations: read, input: ["journals", "limit", "offset"], output: response },
      validate: journalsOnly,
    });
    const resourcesReply = await client.call("resources/list");
    const resources = resourcesReply.result?.["resources"] as readonly { uri: string }[];
    expect(resources.map(({ uri }) => uri).toSorted()).toEqual([
      "ledgerlib://journal-addresses",
      "ledgerlib://plugins",
      "ledgerlib://rules",
    ]);
  });
});

function folderWithParts(): string {
  const folder = mkdtempSync(join(tmpdir(), "ledgerlib-mcp-include-"));
  mkdirSync(join(folder, "parts"));
  writeFileSync(
    join(folder, "household.journal"),
    "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n\ninclude parts/2024.journal\n",
  );
  writeFileSync(
    join(folder, "parts/2024.journal"),
    "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking  -5.00 SGD\n",
  );
  return folder;
}

describe("a journal with parts, end to end over the file store", () => {
  it("answers a diagnostic in a part with its address and include chain", async () => {
    const folder = folderWithParts();
    const orchestrator = createOrchestrator({
      store: createFileStore(folder, [".journal"]),
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
    });
    const client = await connectClient(orchestrator as Orchestrator);
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [{ name: "household", address: "household.journal" }] },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address, line, includedFrom }) => ({
        code,
        address,
        line,
        includedFrom,
      })),
    ).toEqual([
      {
        code: "balancing/unbalanced",
        address: "parts/2024.journal",
        line: 1,
        includedFrom: [{ address: "household.journal", line: 5, column: 1 }],
      },
    ]);
    expect(
      response.journals.map(({ name, parts }) => ({
        name,
        parts: parts?.map(({ address }) => address),
      })),
    ).toEqual([{ name: "household", parts: ["parts/2024.journal"] }]);
  });
  it("reads the include lines of a journal given by its absolute path inside the folder", async () => {
    const folder = folderWithParts();
    const orchestrator = createOrchestrator({
      store: createFileStore(folder, [".journal"]),
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
    });
    const client = await connectClient(orchestrator as Orchestrator);
    const reply = await client.call("tools/call", {
      name: "validate",
      arguments: { journals: [{ name: "household", address: join(folder, "household.journal") }] },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address }) => ({ code, address })),
    ).toEqual([{ code: "balancing/unbalanced", address: "parts/2024.journal" }]);
    expect(response.journals.map(({ parts }) => parts?.map(({ address }) => address))).toEqual([
      ["parts/2024.journal"],
    ]);
  });
});

// A value JSON cannot write because the text would be longer than the longest string, as a
// report of many rows fails while its answer is turned into text.
const tooLongToWrite = {
  toJSON(): never {
    throw new RangeError("Invalid string length");
  },
};

const answerTooLong =
  "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period.";

/** The register pages, so its advice adds a page to the ways of narrowing it. */
const registerAnswerTooLong =
  "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.";

function withRows(command: Command, rows: unknown): Response {
  return { ...cleanResponse, command, rows: [rows] } as unknown as Response;
}

async function connectReporting(orchestrator: Orchestrator) {
  const lines: string[] = [];
  const client = await connectClientWith(
    () => orchestrator,
    undefined,
    (line) => {
      lines.push(line);
    },
  );
  return { client, lines };
}

describe("an answer too long to turn into text", () => {
  it("answers a tool with request/answer-too-long in its response, and logs once", async () => {
    const journals = [{ name: "main", address: "main.journal", version: "v1" }];
    const { orchestrator } = createFakeOrchestrator({
      ...withRows("register", tooLongToWrite),
      journals,
    });
    const { client, lines } = await connectReporting(orchestrator);
    const reply = await client.call("tools/call", {
      name: "register",
      arguments: { journals: [focusJournal] },
    });
    const response = {
      ok: false,
      command: "register",
      diagnostics: [
        {
          on: "request",
          kind: "request",
          code: "request/answer-too-long",
          subject: "register",
          message: registerAnswerTooLong,
        },
      ],
      journals,
    };
    expect(reply.result).toEqual({
      content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
      structuredContent: response,
      isError: true,
    });
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to register was too long to send, so the server answered request/answer-too-long instead.",
    ]);
  });

  it("asks for a smaller limit when the answer too long to send is a page", async () => {
    const { orchestrator } = createFakeOrchestrator({
      ...withRows("print", tooLongToWrite),
      rowCount: 20_000,
    });
    const { client } = await connectReporting(orchestrator);
    const reply = await client.call("tools/call", {
      name: "print",
      arguments: { journals: [focusJournal], limit: 10_000 },
    });
    const response = reply.result?.["structuredContent"] as Response;
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain("Ask for a smaller limit");
  });

  it("answers a resource with a JSON-RPC error carrying the same message, and logs once", async () => {
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const { client, lines } = await connectReporting({
      ...orchestrator,
      rules: () => Promise.resolve(withRows("rules", tooLongToWrite)),
    });
    const reply = await client.call("resources/read", {
      uri: "ledgerlib://rules",
    });
    expect(reply.result).toBeUndefined();
    expect(reply.error).toEqual({ code: -32603, message: answerTooLong });
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to rules was too long to send, so the server answered with an error instead.",
    ]);
  });

  it("leaves a tool's answer that fails to become text for another reason as it is", async () => {
    const { orchestrator } = createFakeOrchestrator(withRows("register", { amount: 1n }));
    const { client, lines } = await connectReporting(orchestrator);
    const reply = await client.call("tools/call", {
      name: "register",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toBeUndefined();
    expect(JSON.stringify(reply.result)).toContain("BigInt");
    expect(JSON.stringify(reply.result)).not.toContain("answer-too-long");
    expect(lines).toEqual([]);
  });

  it("leaves a tool's answer that fails with another RangeError, such as one nested too deep, as it is", async () => {
    const tooDeep = {
      toJSON(): never {
        throw new RangeError("Maximum call stack size exceeded");
      },
    };
    const { orchestrator } = createFakeOrchestrator(withRows("register", tooDeep));
    const { client, lines } = await connectReporting(orchestrator);
    const reply = await client.call("tools/call", {
      name: "register",
      arguments: { journals: [focusJournal] },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(JSON.stringify(reply.result)).toContain("Maximum call stack size exceeded");
    expect(JSON.stringify(reply.result)).not.toContain("answer-too-long");
    expect(lines).toEqual([]);
  });

  it("answers a write tool with request/answer-too-long in its response, and logs once", async () => {
    const journals = [{ name: "main", address: "main.journal", version: "v1" }];
    const { orchestrator } = createFakeOrchestrator({
      ...withRows("declare_account", tooLongToWrite),
      journals,
    });
    const { client, lines } = await connectReporting(orchestrator);
    const reply = await client.call("tools/call", {
      name: "declare_account",
      arguments: { journals: [focusJournal], account: "Assets:Bank:Checking" },
    });
    expect(reply.result?.["isError"]).toBe(true);
    expect(reply.result?.["structuredContent"]).toEqual({
      ok: false,
      command: "declare_account",
      diagnostics: [
        {
          on: "request",
          kind: "request",
          code: "request/answer-too-long",
          subject: "declare_account",
          message: answerTooLong,
        },
      ],
      journals,
    });
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to declare_account was too long to send, so the server answered request/answer-too-long instead.",
    ]);
  });

  it("leaves a failure worded as a string too long that is not a RangeError, such as a plugin's own, as it is", async () => {
    for (const failure of [
      new Error("Invalid string length"),
      new TypeError("Invalid string length"),
    ]) {
      const thrower = {
        toJSON(): never {
          throw failure;
        },
      };
      const { orchestrator } = createFakeOrchestrator(withRows("register", thrower));
      const { client, lines } = await connectReporting(orchestrator);
      const reply = await client.call("tools/call", {
        name: "register",
        arguments: { journals: [focusJournal] },
      });
      expect(reply.result?.["isError"]).toBe(true);
      expect(reply.result?.["structuredContent"]).toBeUndefined();
      expect(JSON.stringify(reply.result)).not.toContain("answer-too-long");
      expect(lines).toEqual([]);
    }
  });

  it("leaves a resource whose answer is circular as it is", async () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const { orchestrator } = createFakeOrchestrator(cleanResponse);
    const { client, lines } = await connectReporting({
      ...orchestrator,
      rules: () => Promise.resolve(withRows("rules", circular)),
    });
    const reply = await client.call("resources/read", {
      uri: "ledgerlib://rules",
    });
    expect(reply.error?.message).toContain("circular");
    expect(reply.error?.message).not.toBe(answerTooLong);
    expect(lines).toEqual([]);
  });
});

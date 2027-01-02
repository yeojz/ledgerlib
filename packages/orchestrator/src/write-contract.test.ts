import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore, type JournalStore, versionOfText } from "@ledgerlib/store";
import { requestIssueCodes } from "./issues.js";
import type { Orchestrator, JournalInput, LoadedConfig, TransactionFields } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

/*
 * The part of the write contract that no single write command owns: the client uuid and its
 * replay, the expected version and the order of the checks, a malformed request, and a fault.
 */

const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];
const journal = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "",
  "commodity USD",
  "",
].join("\n");

const lunch: TransactionFields = {
  date: "2024-01-04",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "15", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const clientUuid = "example-bank-ref-0001";

function setup(
  journals: Readonly<Record<string, string>>,
  loaded: LoadedConfig = builtinConfig,
): {
  readonly orchestrator: Orchestrator;
  readonly store: JournalStore;
  readonly textAt: (at: string) => Promise<string>;
} {
  const store = createMemoryStore(journals);
  let next = 0;
  return {
    orchestrator: createOrchestrator({
      store,
      config: loaded,
      now: () => new Date(2025, 0, 2),
      newUuid: () => {
        next += 1;
        return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
      },
    }),
    store,
    textAt: async (at) => (await store.read(at)).text,
  };
}

describe("append_transaction with a client uuid", () => {
  it("writes the transaction under the uuid given", async () => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    expect(response.rows).toEqual([
      expect.objectContaining({ kind: "transaction", uuid: clientUuid }),
    ]);
    expect(await textAt(address)).toContain(`; UUID: ${clientUuid}\n`);
  });

  it("answers a replay as done, changed false, and writes nothing", async () => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    const first = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    const afterFirst = await textAt(address);
    const replay = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      // The same amount written with more decimals is the same transaction.
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "15.000", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(first.written?.changed).toBe(true);
    expect(replay.ok).toBe(true);
    expect(replay.output).toBeUndefined();
    expect(replay.written).toEqual({ address, version: versionOfText(afterFirst), changed: false });
    expect(replay.rows).toEqual(first.rows);
    expect(await textAt(address)).toBe(afterFirst);
  });

  it("answers a replay as done even when its expected version is stale, as a retry that landed is", async () => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      expectedVersion: versionOfText(journal),
      transaction: lunch,
    });
    const afterFirst = await textAt(address);
    const retry = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      expectedVersion: versionOfText(journal),
      transaction: lunch,
    });
    expect(retry.ok).toBe(true);
    expect(retry.written?.changed).toBe(false);
    expect(await textAt(address)).toBe(afterFirst);
  });

  it("answers journal/has-errors, with no written and no row, to a replay once the set has an error", async () => {
    const { orchestrator, store, textAt } = setup({ [address]: journal });
    await orchestrator.appendTransaction({ journals: focus, uuid: clientUuid, transaction: lunch });
    // Someone breaks the journal by hand after the first append landed.
    const broken = `${await textAt(address)}\n2024-01-05 Example Broken\n    Expenses:Food  10 USD\n    Assets:Bank:Checking  -9 USD\n`;
    const { version } = await store.read(address);
    await store.write({ address, text: broken, expectedVersion: version });
    const replay = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(replay.ok).toBe(false);
    expect(requestIssuesOf(replay.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
    expect(replay.written).toBeUndefined();
    expect(replay.rows).toBeUndefined();
    expect(await textAt(address)).toBe(broken);
  });

  it("refuses the uuid on a different transaction as request/uuid-taken", async () => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    await orchestrator.appendTransaction({ journals: focus, uuid: clientUuid, transaction: lunch });
    const afterFirst = await textAt(address);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: { ...lunch, payee: "Example Bakery" },
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      expect.objectContaining({
        on: "request",
        kind: "request",
        code: "request/uuid-taken",
        subject: "append_transaction",
      }),
    ]);
    expect(await textAt(address)).toBe(afterFirst);
  });

  // Answering such a retry as done would hide that the journal and the request differ.
  it.each([
    ["a cost in total", ["    Expenses:Food  15.00 USD @@ 20.00 SGD"]],
    ["a cost per unit", ["    Expenses:Food  15.00 USD @ 1.50 SGD"]],
    ["a tag on the transaction", ["    ; item: kettle", "    Expenses:Food  15.00 USD"]],
    ["a tag on a posting", ["    Expenses:Food  15.00 USD", "    ; item: kettle"]],
  ])("refuses the uuid when the transaction it names also has %s", async (_name, lines) => {
    const held = [
      "2024-01-04 Example Cafe",
      `    ; UUID: ${clientUuid}`,
      ...lines,
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const holding = `${journal}\n${held}`;
    const { orchestrator, textAt } = setup({ [address]: holding });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/uuid-taken",
    ]);
    expect(await textAt(address)).toBe(holding);
  });

  it("refuses a uuid another journal of the set holds", async () => {
    const other = `2024-01-02 Example Employer\n    ; UUID: ${clientUuid}\n    Assets:Bank:Checking  10 USD\n    Income:Salary\n`;
    const { orchestrator, textAt } = setup({ [address]: journal, "other.journal": other });
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/uuid-taken",
    ]);
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain("other");
    expect(await textAt(address)).toBe(journal);
  });

  it("refuses a uuid several transactions of another journal of the set hold", async () => {
    const holding = (date: string): string =>
      `${date} Example Employer\n    ; UUID: ${clientUuid}\n    Assets:Bank:Checking  10 USD\n    Income:Salary\n`;
    const other = `${holding("2024-01-02")}\n${holding("2024-01-03")}`;
    const { orchestrator, textAt } = setup({ [address]: journal, "other.journal": other });
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/uuid-taken",
    ]);
    expect(await textAt(address)).toBe(journal);
  });

  it("refuses a uuid two transactions of the focus journal hold as journal/shared-uuid", async () => {
    const shared = `${journal}\n2024-01-02 A\n    ; UUID: ${clientUuid}\n    Expenses:Food  1 USD\n    Assets:Bank:Checking\n\n2024-01-03 B\n    ; UUID: ${clientUuid}\n    Expenses:Food  2 USD\n    Assets:Bank:Checking\n`;
    const { orchestrator } = setup({ [address]: shared });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/shared-uuid",
    ]);
  });

  it.each([
    "",
    " leading",
    "trailing ",
    "two\nlines",
    "nul\u0000inside",
    "half \ud800 pair",
    "next\u0085line",
  ])("refuses the uuid %j before reading any journal", async (uuid) => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/invalid",
    ]);
    // The request names its journals, so they are listed, without a version: none was read.
    expect(response.journals).toEqual([{ name: "main", address }]);
    expect(await textAt(address)).toBe(journal);
  });

  it("compares a uuid exactly, case included", async () => {
    const { orchestrator } = setup({ [address]: journal });
    await orchestrator.appendTransaction({ journals: focus, uuid: "Ref-A", transaction: lunch });
    const other = await orchestrator.appendTransaction({
      journals: focus,
      uuid: "ref-a",
      transaction: lunch,
    });
    expect(other.written?.changed).toBe(true);
  });

  it("needs the uuid plugin, as config/missing-plugin", async () => {
    const withoutUuid: LoadedConfig = {
      source: { kind: "built-in" },
      // The register report reads uuids too, so it goes with the uuid plugin.
      config: {
        plugins: builtinConfig.config.plugins.filter(
          ({ name }) => name !== "uuid" && name !== "register",
        ),
      },
    };
    const { orchestrator } = setup({ [address]: journal }, withoutUuid);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid: clientUuid,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "config/missing-plugin",
    ]);
    const without = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(without.ok).toBe(true);
  });
});

describe("expectedVersion", () => {
  it("writes when the journal is still at the version named", async () => {
    const { orchestrator } = setup({ [address]: journal });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
      expectedVersion: versionOfText(journal),
    });
    expect(response.written?.changed).toBe(true);
  });

  it("refuses a write as journal/moved when the journal has moved, carrying its version now", async () => {
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
      expectedVersion: versionOfText("an earlier text\n"),
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/moved",
        subject: address,
        message: `main.journal is at version ${versionOfText(journal)}, not the expected version ${versionOfText("an earlier text\n")}, so something changed it after it was read. Read it again, then send the write with its new version.`,
      },
    ]);
    expect(response.journals).toEqual([{ name: "main", address, version: versionOfText(journal) }]);
    expect(await textAt(address)).toBe(journal);
  });

  it("answers journal/missing for a journal that is not there", async () => {
    const { orchestrator, store } = setup({});
    const response = await orchestrator.appendTransaction({
      journals: focus,
      expectedVersion: versionOfText(journal),
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/missing",
    ]);
    expect(response.journals).toEqual([{ name: "main", address }]);
    expect(await store.list()).toEqual([]);
  });

  it("checks the version before running the change, so a moved journal is refused even when the change would fail", async () => {
    const { orchestrator } = setup({ [address]: journal });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      expectedVersion: "0".repeat(32),
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "10", commodity: "USD" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-9", commodity: "USD" } },
        ],
      },
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/moved",
    ]);
  });
});

describe("a store's refusal", () => {
  it("is recognised by its shape, so a copy of the class from another bundle counts", async () => {
    // What a store that bundles its own copy of JournalStoreError rejects with: not this module's class.
    class BundledCopy extends Error {
      readonly code = "journal/unwritable";
      constructor() {
        super("main.journal is read-only.");
        this.name = "JournalStoreError";
      }
    }
    const store: JournalStore = {
      ...createMemoryStore({ [address]: journal }),
      write: () => Promise.reject(new BundledCopy()),
    };
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/unwritable",
        subject: address,
        message: "main.journal is read-only.",
      },
    ]);
  });
});

/** The list with a hole before its item, as `[, item]` makes one. */
function withGap([item]: readonly [unknown]): readonly unknown[] {
  const gapped: unknown[] = [];
  gapped[1] = item;
  return gapped;
}

describe("a malformed request", () => {
  const named = [{ name: "main", address }];
  it.each([
    ["no request", undefined, []],
    ["journals with a gap", { journals: withGap(focus), transaction: lunch }, []],
    ["journals that are not a list", { journals: "main.journal", transaction: lunch }, []],
    ["a journal with no name", { journals: [{ address }], transaction: lunch }, []],
    [
      "a journal with an address and a source",
      { journals: [{ name: "a", address, source: "" }], transaction: lunch },
      [],
    ],
    ["no transaction", { journals: focus }, named],
    [
      "a transaction with no postings list",
      { journals: focus, transaction: { ...lunch, postings: "two" } },
      named,
    ],
    ["a uuid that is not text", { journals: focus, uuid: 7, transaction: lunch }, named],
    [
      "an expected version that is not text",
      { journals: focus, expectedVersion: 7, transaction: lunch },
      named,
    ],
  ])("answers request/invalid for %s, not a TypeError", async (_name, request, journals) => {
    const { orchestrator } = setup({ [address]: journal });
    const response = await orchestrator.appendTransaction(request as never);
    // Journals are listed whenever the request can be read as a journal set.
    expect(response).toMatchObject({ ok: false, command: "append_transaction", journals });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/invalid",
    ]);
  });

  it.each([
    ["a depth that is not a number", { journals: focus, depth: "two" }],
    ["a flat that is not true or false", { journals: focus, flat: "yes" }],
    ["patterns that are not a list of text", { journals: focus, patterns: "Expenses" }],
    ["patterns with a gap", { journals: focus, patterns: withGap(["Expenses"]) }],
  ])("answers request/invalid for a read with %s", async (_name, request) => {
    const { orchestrator } = setup({ [address]: journal });
    const response = await orchestrator.balance(request as never);
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/invalid",
    ]);
    expect(response.journals).toEqual([{ name: "main", address }]);
  });

  it("lists the request's journals, unread, when a config issue stops it", async () => {
    const { orchestrator } = setup(
      { [address]: journal },
      { source: { kind: "built-in" }, config: { plugins: [] } },
    );
    const response = await orchestrator.lots({ journals: focus });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "config/missing-plugin",
    ]);
    expect(response.journals).toEqual([{ name: "main", address }]);
  });
});

describe("a fault", () => {
  it("answers server/failed as a response when a plugin throws", async () => {
    const faulty = definePlugin({
      name: "faulty",
      validate() {
        throw new Error("a fault in the faulty plugin");
      },
    });
    const { orchestrator } = setup(
      { [address]: journal },
      {
        source: { kind: "built-in" },
        config: { plugins: [...builtinConfig.config.plugins, faulty] },
      },
    );
    const response = await orchestrator.validate({ journals: focus });
    expect(response).toMatchObject({
      ok: false,
      command: "validate",
      journals: [{ name: "main", address }],
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      expect.objectContaining({
        on: "request",
        kind: "server",
        code: "server/failed",
        subject: "validate",
      }),
    ]);
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(
      "a fault in the faulty plugin",
    );
  });
});

describe("requestIssueCodes", () => {
  it("starts every code with a kind, and gives every code a status", () => {
    for (const [code, { status }] of Object.entries(requestIssueCodes)) {
      expect(code).toMatch(/^(config|journal|request|store|server)\/[a-z-]+$/);
      expect(status === null || (status >= 400 && status < 600)).toBe(true);
    }
  });
});

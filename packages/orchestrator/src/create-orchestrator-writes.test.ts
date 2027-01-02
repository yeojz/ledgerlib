import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { optionLines } from "../../core/test-support/ledgerlib-lines.js";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import {
  JournalStoreError,
  createMemoryStore,
  versionOfText,
  type JournalStore,
} from "@ledgerlib/store";
import type {
  Orchestrator,
  Response,
  JournalInput,
  LoadedConfig,
  TransactionFields,
} from "./types.js";
import { lineIssuesOf, requestIssuesOf } from "./diagnostics.js";

const existingUuid = "11111111-1111-4111-8111-111111111111";
const otherUuid = "22222222-2222-4222-8222-222222222222";

function newUuidFor(counter: { next: number }): () => string {
  return () => {
    const uuid = `00000000-0000-4000-8000-${String(counter.next).padStart(12, "0")}`;
    counter.next += 1;
    return uuid;
  };
}

const firstUuid = "00000000-0000-4000-8000-000000000001";
const secondUuid = "00000000-0000-4000-8000-000000000002";

const declarations = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "account Income:Salary",
  "",
  "commodity USD",
  "",
];

function journalOf(lines: readonly string[], lineEnding = "\n"): string {
  return lines.join(lineEnding);
}

const salary = [
  "2024-01-02 Example Employer",
  `    ; UUID: ${existingUuid}`,
  "    Assets:Bank:Checking  1,000.00 USD",
  "    Income:Salary",
];

const groceries = [
  "2024-01-03 Example Grocer",
  `    ; UUID: ${otherUuid}`,
  "    Expenses:Food  25.00 USD",
  "    Assets:Bank:Checking",
];

const baseline = journalOf([...declarations, ...salary, "", ...groceries, ""]);
const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];

const lunch: TransactionFields = {
  date: "2024-01-04",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "1500", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

function setup(
  journals: Readonly<Record<string, string>>,
  loaded: LoadedConfig = builtinConfig,
): {
  readonly orchestrator: Orchestrator;
  readonly store: JournalStore;
  readonly textAt: (p: string) => Promise<string>;
} {
  const store = createMemoryStore(journals);
  return {
    orchestrator: createOrchestrator({
      store,
      config: loaded,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    }),
    store,
    textAt: async (target) => (await store.read(target)).text,
  };
}

function issueMessages(response: Response): readonly string[] {
  return requestIssuesOf(response.diagnostics).map(({ message }) => message);
}

describe("createOrchestrator dependencies", () => {
  it("gives no write methods to a read-only store, even with newUuid", () => {
    const store = createMemoryStore({});
    const dependencies = {
      store: { read: store.read, list: store.list, resolveInclude: store.resolveInclude },
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    };
    const orchestrator = createOrchestrator(dependencies);
    expect(Object.keys(orchestrator)).not.toContain("appendTransaction");
  });
});

function rejectingStore(land: boolean): JournalStore {
  const held = createMemoryStore({ [address]: baseline });
  return {
    ...held,
    write: async (write) => {
      if (land) {
        await held.write(write);
      }
      throw new Error("EIO: /private/path");
    },
  };
}

function orchestratorOver(store: JournalStore) {
  return createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid: newUuidFor({ next: 1 }),
  });
}

function racingStore(inner: JournalStore, otherWriter: string): JournalStore {
  let raced = false;
  return {
    ...inner,
    async read(target) {
      const stored = await inner.read(target);
      if (!raced) {
        raced = true;
        await inner.write({
          address: target,
          text: otherWriter,
          expectedVersion: stored.version,
        });
      }
      return stored;
    },
  };
}

describe("append_transaction", () => {
  it("adds the transaction after one blank line, in the journal's style, with a uuid", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const added = [
      "2024-01-04 Example Cafe",
      `    ; UUID: ${firstUuid}`,
      "    Expenses:Food  1,500.00 USD",
      "    Assets:Bank:Checking",
    ].join("\n");
    const written = `${baseline}\n${added}\n`;
    expect(response).toEqual({
      ok: true,
      command: "append_transaction",
      output: added,
      rows: [
        {
          kind: "transaction",
          uuid: firstUuid,
          address,
          line: 17,
          date: "2024-01-04",
          payee: "Example Cafe",
          postings: [
            { account: "Expenses:Food", amount: { commodity: "USD", quantity: "1500.00" } },
            { account: "Assets:Bank:Checking" },
          ],
          beyondFields: [],
          lostOnReplace: [],
        },
      ],
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
      written: { address, version: versionOfText(written), changed: true },
    });
    expect(await textAt(address)).toBe(written);
  });

  it("writes a status, code and notes", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        date: "2024-01-04",
        status: "cleared",
        code: "1001",
        payee: "Example Cafe",
        note: "team lunch",
        postings: [
          {
            account: "Expenses:Food",
            amount: { quantity: "12.50", commodity: "USD" },
            note: "food",
          },
          { account: "Assets:Bank:Checking", note: "paid by card" },
        ],
      },
    });
    expect((await textAt(address)).slice(baseline.length)).toBe(
      [
        "",
        "2024-01-04 * (1001) Example Cafe  ; team lunch",
        `    ; UUID: ${firstUuid}`,
        "    Expenses:Food  12.50 USD  ; food",
        "    Assets:Bank:Checking  ; paid by card",
        "",
      ].join("\n"),
    );
  });

  it("writes a pending status", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...lunch, status: "pending" },
    });
    expect(await textAt(address)).toContain("2024-01-04 ! Example Cafe\n");
  });

  it("keeps a CRLF journal's line ending throughout", async () => {
    const crlf = baseline.replaceAll("\n", "\r\n");
    const { orchestrator, textAt } = setup({ [address]: crlf });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(await textAt(address)).toBe(
      `${crlf}\r\n2024-01-04 Example Cafe\r\n    ; UUID: ${firstUuid}\r\n    Expenses:Food  1,500.00 USD\r\n    Assets:Bank:Checking\r\n`,
    );
  });

  it("ends a last line that has no line ending before adding the blank line", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline.trimEnd() });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const text = await textAt(address);
    expect(text.startsWith(`${baseline}\n2024-01-04 Example Cafe\n`)).toBe(true);
  });

  it("adds no second blank line when the journal already ends in one", async () => {
    const { orchestrator, textAt } = setup({ [address]: `${baseline}\n` });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect((await textAt(address)).startsWith(`${baseline}\n2024-01-04 Example Cafe\n`)).toBe(true);
  });

  it("creates a journal that does not exist yet", async () => {
    const { orchestrator, textAt } = setup({});
    const response = await orchestrator.appendTransaction({
      journals: [{ name: "new", address: "new.journal" }],
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    expect(await textAt("new.journal")).toBe(
      `2024-01-04 Example Cafe\n    ; UUID: ${firstUuid}\n    Expenses:Food  1500 USD\n    Assets:Bank:Checking\n`,
    );
  });

  it("writes a journal's own style: prefix symbol, without a gap", async () => {
    const dollars = journalOf([
      "2024-01-02 Example Employer",
      "    Assets:Bank:Checking  $1,000.00",
      "    Income:Salary",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: dollars });
    await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        date: "2024-01-04",
        payee: "Example Cafe",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "1500", commodity: "$" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-1500", commodity: "$" } },
        ],
      },
    });
    expect(await textAt(address)).toContain(
      "    Expenses:Food  $1,500.00\n    Assets:Bank:Checking  $-1,500.00\n",
    );
  });

  it("never rounds a quantity with more decimals than the style keeps", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "12.345", commodity: "USD" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-12.345", commodity: "USD" } },
        ],
      },
    });
    const text = await textAt(address);
    expect(text).toContain("    Expenses:Food  12.345 USD\n");
    expect(text).toContain("    Assets:Bank:Checking  -12.345 USD\n");
  });

  it("refuses a transaction that does not balance and writes nothing", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "10", commodity: "USD" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-9", commodity: "USD" } },
        ],
      },
    });
    expect(response.ok).toBe(false);
    expect(response.command).toBe("append_transaction");
    expect(response.output).toBeUndefined();
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/has-errors",
        subject: address,
        message: `${address} has an error, so append_transaction wrote nothing. Fix the errors the diagnostics list, then try again.`,
      },
    ]);
    expect(response.written).toBeUndefined();
    expect(
      lineIssuesOf(response.diagnostics).map(({ severity, address: at }) => [severity, at]),
    ).toEqual([["error", address]]);
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses every write to a journal that already has an error", async () => {
    const broken = `${baseline}\n2024-01-05 Example Cafe\n    Expenses:Food  10 USD\n    Assets:Bank:Checking  -9 USD\n`;
    const { orchestrator, textAt } = setup({ [address]: broken });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(false);
    expect(lineIssuesOf(response.diagnostics).some(({ severity }) => severity === "error")).toBe(
      true,
    );
    expect(await textAt(address)).toBe(broken);
  });

  it("tries once more after a moved version, then answers journal/moved with the version now", async () => {
    let writes = 0;
    const store: JournalStore = {
      ...createMemoryStore({ [address]: baseline }),
      write: () => {
        writes += 1;
        return Promise.reject(new JournalStoreError("journal/moved", "the store's own words"));
      },
    };
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(writes).toBe(2);
    expect(response).toEqual({
      ok: false,
      command: "append_transaction",
      diagnostics: [
        {
          on: "request",
          kind: "journal",
          code: "journal/moved",
          subject: address,
          message:
            "main.journal changed again while this write was being made a second time. Send the write again; it reads the journal afresh.",
        },
      ],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
    });
  });

  it("answers a store's refusal with its own code and words, having written nothing", async () => {
    const reasons = [
      new JournalStoreError("journal/unwritable", "main.journal is read-only."),
      new JournalStoreError(
        "journal/address-refused",
        "main.journal is outside the journal folder.",
      ),
      new JournalStoreError("store/failed", "The disk is full."),
    ];
    for (const reason of reasons) {
      const store: JournalStore = {
        ...createMemoryStore({ [address]: baseline }),
        write: () => Promise.reject(reason),
      };
      const orchestrator = createOrchestrator({
        store,
        config: builtinConfig,
        now: () => new Date(2025, 0, 2),
        newUuid: newUuidFor({ next: 1 }),
      });
      const response = await orchestrator.appendTransaction({
        journals: focus,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        expect.objectContaining({ code: reason.code, subject: address, message: reason.message }),
      ]);
    }
  });

  describe("a write the store rejects without saying why", () => {
    it("answers store/failed for a create when a fresh read finds nothing there", async () => {
      const held = createMemoryStore({});
      const store: JournalStore = {
        ...held,
        write: () => Promise.reject(new Error("EIO: /private/path")),
      };
      const response = await orchestratorOver(store).declareAccount({
        journals: focus,
        account: "Expenses:Rent",
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "store/failed",
      ]);
      expect(await store.list()).toEqual([]);
    });

    it("answers success when a fresh read finds the text landed", async () => {
      const store = rejectingStore(true);
      const response = await orchestratorOver(store).appendTransaction({
        journals: focus,
        transaction: lunch,
      });
      const now = await store.read(address);
      expect(response.ok).toBe(true);
      expect(response.written).toEqual({ address, version: now.version, changed: true });
    });

    it("answers store/failed when a fresh read finds the journal as it was", async () => {
      const response = await orchestratorOver(rejectingStore(false)).appendTransaction({
        journals: focus,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        {
          on: "request",
          kind: "store",
          code: "store/failed",
          subject: address,
          message:
            "Cannot write main.journal: the journal store failed without changing it. Try again later.",
        },
      ]);
    });

    it("answers store/write-outcome-unknown when a journal it read is missing afterwards", async () => {
      // Missing proves nothing was written only for a create: here the journal existed, so the
      // failed write may have removed it.
      const held = createMemoryStore({ [address]: baseline });
      let reads = 0;
      const store: JournalStore = {
        ...held,
        read: (at: string) => {
          reads += 1;
          return reads === 1
            ? held.read(at)
            : Promise.reject(new JournalStoreError("journal/missing", `${at} is not there.`));
        },
        write: () => Promise.reject(new Error("EIO")),
      };
      const response = await orchestratorOver(store).appendTransaction({
        journals: focus,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "store/write-outcome-unknown",
      ]);
    });

    it("answers store/write-outcome-unknown when a fresh read cannot tell", async () => {
      const store: JournalStore = {
        ...rejectingStore(false),
        read: (() => {
          let reads = 0;
          const held = createMemoryStore({ [address]: baseline });
          return (at: string) => {
            reads += 1;
            return reads === 1 ? held.read(at) : Promise.reject(new Error("gone"));
          };
        })(),
      };
      const response = await orchestratorOver(store).appendTransaction({
        journals: focus,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "store/write-outcome-unknown",
      ]);
      expect(requestIssuesOf(response.diagnostics)[0]?.message).not.toContain("/private/path");
    });
  });

  it("refuses an inline focus journal", async () => {
    const { orchestrator } = setup({});
    const response = await orchestrator.appendTransaction({
      journals: [{ name: "main", source: baseline }],
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("request");
    expect(issueMessages(response)[0]).toContain("by address");
  });

  it("reads other journals of the set without writing them", async () => {
    const { orchestrator, textAt } = setup({
      [address]: baseline,
      "other.journal": "account Assets:Cash\n",
    });
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    expect(await textAt("other.journal")).toBe("account Assets:Cash\n");
  });

  it("reports a missing other journal as a read issue and creates nothing", async () => {
    const { orchestrator, store, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("journal");
    expect(requestIssuesOf(response.diagnostics)[0]?.subject).toBe("other.journal");
    expect(await textAt(address)).toBe(baseline);
    await expect(store.read("other.journal")).rejects.toThrow();
  });

  it("creates nothing when the focus journal and another journal are both missing", async () => {
    const { orchestrator, store } = setup({});
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.subject).toBe("other.journal");
    expect(await store.list()).toEqual([]);
  });

  it("refuses the write when another journal of the set has an error", async () => {
    const { orchestrator, textAt } = setup({
      [address]: baseline,
      "other.journal":
        "2024-01-02 Broken\n    Expenses:Food  10 USD\n    Assets:Bank:Checking  -9 USD\n",
    });
    const response = await orchestrator.appendTransaction({
      journals: [...focus, { name: "other", address: "other.journal" }],
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(
      lineIssuesOf(response.diagnostics).map(({ journal, severity }) => [journal, severity]),
    ).toContainEqual(["other", "error"]);
    expect(await textAt(address)).toBe(baseline);
  });

  it("writes through a warning and returns it", async () => {
    const warning = definePlugin({
      name: "always-warns",
      rules: { noisy: { description: "Warns on every journal.", severity: "warning" } },
      validate(context) {
        context.diagnose("noisy", { start: 0, end: 1 }, "Look at this.");
      },
    });
    const { orchestrator, textAt } = setup(
      { [address]: baseline },
      {
        source: { kind: "built-in" },
        config: { plugins: [...builtinConfig.config.plugins, warning] },
      },
    );
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(true);
    expect(
      lineIssuesOf(response.diagnostics).map(({ severity, code }) => [severity, code]),
    ).toEqual([["warning", "always-warns/noisy"]]);
    expect(await textAt(address)).toContain("Example Cafe");
  });

  it("writes the quantity and commodity as given when the configuration has no commodities plugin", async () => {
    const { orchestrator, textAt } = setup(
      {
        [address]:
          "2024-01-02 Example Employer\n    Income:Salary  -1,000.00 USD\n    Assets:Bank:Checking  1,000.00 USD\n",
      },
      {
        source: { kind: "built-in" },
        config: {
          plugins: builtinConfig.config.plugins.filter(({ name }) =>
            ["tags", "uuid"].includes(name),
          ),
        },
      },
    );
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toContain("    Expenses:Food  1500 USD\n");
  });

  it("reads again and lands once after losing a real race, keeping the other writer's text", async () => {
    const inner = createMemoryStore({ [address]: baseline });
    const otherWriter = `${baseline}\n; written by someone else\n`;
    const orchestrator = createOrchestrator({
      store: racingStore(inner, otherWriter),
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const now = await inner.read(address);
    expect(response.ok).toBe(true);
    expect(now.text.startsWith(otherWriter)).toBe(true);
    expect(now.text).toContain("Example Cafe");
    expect(response.journals).toEqual([
      { name: "main", address, version: versionOfText(otherWriter) },
    ]);
    expect(response.written).toEqual({ address, version: now.version, changed: true });
  });

  it("answers journal/moved, without a retry, when the caller named the version it read", async () => {
    const inner = createMemoryStore({ [address]: baseline });
    const otherWriter = `${baseline}\n; written by someone else\n`;
    const orchestrator = createOrchestrator({
      store: racingStore(inner, otherWriter),
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      expectedVersion: versionOfText(baseline),
      transaction: lunch,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/moved",
        subject: address,
        message:
          "main.journal changed while this write was being made. Send the write again; it reads the journal afresh.",
      },
    ]);
    expect(response.journals).toEqual([
      { name: "main", address, version: versionOfText(otherWriter) },
    ]);
    expect((await inner.read(address)).text).toBe(otherWriter);
  });

  it("reads again and writes after a journal was created meanwhile by another writer", async () => {
    const inner = createMemoryStore({});
    let raced = false;
    const store: JournalStore = {
      ...inner,
      async read(target) {
        try {
          return await inner.read(target);
        } finally {
          if (!raced) {
            raced = true;
            await inner.write({ address: target, text: "; theirs\n", expectedVersion: null });
          }
        }
      },
    };
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(true);
    const { text } = await inner.read(address);
    expect(text.startsWith("; theirs\n")).toBe(true);
    expect(text).toContain("Example Cafe");
  });

  it("refuses an entry that would land inside an unclosed comment block", async () => {
    const text =
      "2024-01-01 Example Grocer\n    Expenses:Food  1 USD\n    Assets:Bank:Checking\n\ncomment\nold notes\n";
    const { orchestrator, textAt } = setup({ [address]: text });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.code).toBe("journal/entry-not-read");
    expect(requestIssuesOf(response.diagnostics)[0]?.subject).toBe(address);
    expect(await textAt(address)).toBe(text);
  });

  it("refuses a declaration that would land inside an unclosed comment block", async () => {
    const text = "comment\nnotes\n";
    const { orchestrator, textAt } = setup({ [address]: text });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.code).toBe("journal/entry-not-read");
    expect(await textAt(address)).toBe(text);
  });

  it("does not let a later inline journal of the same name and source report the written address", async () => {
    const warning = definePlugin({
      name: "always-warns",
      rules: { noisy: { description: "Warns on every journal.", severity: "warning" } },
      validate(context) {
        context.diagnose("noisy", { start: 0, end: 1 }, "Look at this.");
      },
    });
    const { orchestrator, textAt } = setup(
      { [address]: baseline },
      {
        source: { kind: "built-in" },
        config: { plugins: [...builtinConfig.config.plugins, warning] },
      },
    );
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const inline = await orchestrator.validate({
      journals: [{ name: "main", source: await textAt(address) }],
    });
    expect(lineIssuesOf(inline.diagnostics).map((diagnostic) => diagnostic.address)).toEqual([
      undefined,
    ]);
  });
});

const styledHeader = (options: string) => optionLines("format", options).split("\n");

const styledBaseline = (options: string) =>
  journalOf([...styledHeader(options), ...declarations, ...salary, "", ...groceries, ""]);

describe("writes in the journal's formatter style", () => {
  it("appends with the declared indent, each amount ending at the declared column", async () => {
    const before = styledBaseline('{ "indent": 2, "amount-column": 40 }');
    const { orchestrator, textAt } = setup({ [address]: before });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const added = [
      "2024-01-04 Example Cafe",
      `  ; UUID: ${firstUuid}`,
      "  Expenses:Food             1,500.00 USD",
      "  Assets:Bank:Checking",
    ].join("\n");
    expect(response).toMatchObject({ ok: true, output: added });
    expect(await textAt(address)).toBe(`${before}\n${added}\n`);
  });

  it("keeps two spaces before an amount whose account overflows the column", async () => {
    const before = styledBaseline('{ "amount-column": 10 }');
    const { orchestrator, textAt } = setup({ [address]: before });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(await textAt(address)).toContain("\n    Expenses:Food  1,500.00 USD\n");
  });

  it("writes as before when the frontmatter lists format with no options", async () => {
    const before = styledBaseline("{}");
    const { orchestrator, textAt } = setup({ [address]: before });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(await textAt(address)).toContain(
      `\n2024-01-04 Example Cafe\n    ; UUID: ${firstUuid}\n    Expenses:Food  1,500.00 USD\n    Assets:Bank:Checking\n`,
    );
  });

  it("replaces in the declared style and leaves every other line as written", async () => {
    const before = styledBaseline('{ "indent": 2, "amount-column": 40 }');
    const { orchestrator, textAt } = setup({ [address]: before });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Market",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "30", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    const rendered = [
      "2024-01-03 Example Market",
      `  ; UUID: ${otherUuid}`,
      "  Expenses:Food                30.00 USD",
      "  Assets:Bank:Checking",
    ].join("\n");
    expect(response).toMatchObject({ ok: true, output: rendered });
    expect(await textAt(address)).toBe(
      journalOf([
        ...styledHeader('{ "indent": 2, "amount-column": 40 }'),
        ...declarations,
        ...salary,
        "",
        rendered,
        "",
      ]),
    );
  });

  it("refuses to write into a journal whose style is wrong, like any other error", async () => {
    const before = styledBaseline('{ "indent": 0 }');
    const { orchestrator, textAt } = setup({ [address]: before });
    const response = await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    expect(response.ok).toBe(false);
    expect(response.diagnostics.map(({ code }) => code)).toEqual([
      "format/invalid-option",
      "journal/has-errors",
    ]);
    expect(await textAt(address)).toBe(before);
  });
});

describe("field checks", () => {
  const cases: readonly (readonly [string, TransactionFields, string])[] = [
    ["a date that is not real", { ...lunch, date: "2024-02-30" }, "date"],
    ["a date with slashes", { ...lunch, date: "2024/02/03" }, "date"],
    ["an empty payee", { ...lunch, payee: " " }, "payee is empty"],
    ["a payee with a line break", { ...lunch, payee: "Example\nCafe" }, "payee has a line break"],
    ["an empty code", { ...lunch, code: "" }, "code is empty"],
    ["a note with a line break", { ...lunch, note: "a\r\nb" }, "note has a line break"],
    [
      "an empty account",
      { ...lunch, postings: [{ account: "" }, { account: "Assets:Bank:Checking" }] },
      "account of posting 1 is empty",
    ],
    [
      "an empty commodity",
      {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "5", commodity: "" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
      "commodity of posting 1 is empty",
    ],
    [
      "a quantity that is not a plain decimal",
      {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "1,500", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
      "quantity",
    ],
    [
      "a posting note with a line break",
      {
        ...lunch,
        postings: [{ account: "Expenses:Food", note: "a\nb" }, { account: "Assets:Bank:Checking" }],
      },
      "note of posting 1 has a line break",
    ],
    [
      "a note with a posting date",
      { ...lunch, note: "paid [2024-03-01]" },
      "The note has a [ followed",
    ],
    [
      "a note with an effective date",
      { ...lunch, note: "see [=2024-05-01]" },
      "The note has a [ followed",
    ],
    [
      "a posting note with a posting date",
      {
        ...lunch,
        postings: [
          { account: "Expenses:Food", note: "[2024-03-01]" },
          { account: "Assets:Bank:Checking" },
        ],
      },
      "The note of posting 1 has a [ followed",
    ],
    [
      "an account holding a NUL character",
      {
        ...lunch,
        postings: [
          { account: "Expenses:Food\u0000Hidden", amount: { quantity: "10", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
      "account of posting 1 has a control character",
    ],
    [
      "a payee holding a NUL character",
      { ...lunch, payee: "Example\u0000Cafe" },
      "payee has a control character",
    ],
    [
      "a note holding another control character",
      { ...lunch, note: "weekly\u0007shop" },
      "note has a control character",
    ],
    [
      "a payee holding a lone high surrogate",
      { ...lunch, payee: "Example \ud800Cafe" },
      "payee holds a character that is not valid text",
    ],
    [
      "a note holding a lone low surrogate",
      { ...lunch, note: "weekly \udc00shop" },
      "note holds a character that is not valid text",
    ],
    [
      "an account holding a lone high surrogate",
      {
        ...lunch,
        postings: [{ account: "Expenses:\ud800Food" }, { account: "Assets:Bank:Checking" }],
      },
      "account of posting 1 holds a character that is not valid text",
    ],
    [
      "two postings without an amount",
      { ...lunch, postings: [{ account: "Expenses:Food" }, { account: "Assets:Bank:Checking" }] },
      "More than one posting has no amount",
    ],
  ];

  it.each(cases)(
    "refuses %s as a request issue naming the field",
    async (_name, transaction, words) => {
      const { orchestrator, textAt } = setup({ [address]: baseline });
      const response = await orchestrator.appendTransaction({ journals: focus, transaction });
      expect(response.ok).toBe(false);
      expect(requestIssuesOf(response.diagnostics)).toHaveLength(1);
      expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("request");
      expect(requestIssuesOf(response.diagnostics)[0]?.subject).toBe("append_transaction");
      expect(issueMessages(response)[0]).toContain(words);
      expect(await textAt(address)).toBe(baseline);
    },
  );

  it("writes a supplementary-plane character as given", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...lunch, payee: "Example Cafe \u{20000}" },
    });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toContain("2024-01-04 Example Cafe \u{20000}\n");
  });

  it("creates nothing for a transaction holding a lone surrogate", async () => {
    const { orchestrator, store } = setup({});
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...lunch, payee: "Example \udc00Cafe" },
    });
    expect(response.ok).toBe(false);
    expect(issueMessages(response)[0]).toContain("payee holds a character that is not valid text");
    await expect(store.read(address)).rejects.toThrow();
  });

  it("refuses a declaration name holding a NUL character", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:\u0000Rent",
    });
    expect(response.ok).toBe(false);
    expect(issueMessages(response)[0]).toContain("account has a control character");
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses a declaration name holding a lone surrogate", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:\ud800Rent",
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("request");
    expect(issueMessages(response)[0]).toContain(
      "account holds a character that is not valid text",
    );
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses a replacement holding a lone surrogate, leaving the transaction", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: { ...lunch, payee: "Example \ud800Grocer" },
    });
    expect(response.ok).toBe(false);
    expect(issueMessages(response)[0]).toContain("payee holds a character that is not valid text");
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses a note that would read as a uuid tag", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...lunch, note: "uuid: x" },
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("request");
    expect(issueMessages(response)[0]).toContain("note would not read back");
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses an account that holds two spaces", async () => {
    const { orchestrator } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food  Extra", amount: { quantity: "5", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(issueMessages(response)[0]).toContain("would not read back");
  });

  it("refuses a payee that would read as a note", async () => {
    const { orchestrator } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...lunch, payee: "Example  ; Cafe" },
    });
    expect(issueMessages(response)[0]).toContain("would not read back");
  });

  it("refuses a commodity that would need quoting", async () => {
    const { orchestrator } = setup({ [address]: baseline });
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...lunch,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "5", commodity: "A B" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(issueMessages(response)[0]).toContain("would not read back");
  });
});

describe("declare_account", () => {
  it("goes after the last account declaration", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
    });
    const written = baseline.replace(
      "account Income:Salary\n",
      "account Income:Salary\naccount Expenses:Rent\n",
    );
    expect(response).toEqual({
      ok: true,
      command: "declare_account",
      output: "account Expenses:Rent",
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
      written: { address, version: versionOfText(written), changed: true },
    });
    expect(await textAt(address)).toBe(written);
  });

  it("goes after the sub-lines of the last declaration", async () => {
    const withNote = baseline.replace(
      "account Income:Salary\n",
      "account Income:Salary\n    note Pay from the example employer\n",
    );
    const { orchestrator, textAt } = setup({ [address]: withNote });
    await orchestrator.declareAccount({ journals: focus, account: "Expenses:Rent" });
    expect(await textAt(address)).toBe(
      withNote.replace(
        "    note Pay from the example employer\n",
        "    note Pay from the example employer\naccount Expenses:Rent\n",
      ),
    );
  });

  it("ends a last declaration that has no line ending", async () => {
    const { orchestrator, textAt } = setup({ [address]: "account Assets:Bank:Checking" });
    await orchestrator.declareAccount({ journals: focus, account: "Expenses:Food" });
    expect(await textAt(address)).toBe("account Assets:Bank:Checking\naccount Expenses:Food\n");
  });

  it("goes before the first transaction, then one blank line, when there is no account declaration", async () => {
    const entries = journalOf([
      "2024-01-02 Example Employer",
      "    Assets:Bank:Checking  10 USD",
      "    Income:Salary",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: `commodity USD\n\n${entries}` });
    await orchestrator.declareAccount({ journals: focus, account: "Assets:Bank:Checking" });
    expect(await textAt(address)).toBe(
      `commodity USD\n\naccount Assets:Bank:Checking\n\n${entries}`,
    );
  });

  it("goes above the comment lines written directly above the first transaction", async () => {
    const text =
      "; Lunch at the grocer\n; paid by card\n2024-01-03 Example Grocer\n    Expenses:Food  25.00 USD\n    Assets:Bank:Checking\n";
    const { orchestrator, textAt } = setup({ [address]: text });
    await orchestrator.declareAccount({ journals: focus, account: "Expenses:Rent" });
    expect(await textAt(address)).toBe(`account Expenses:Rent\n\n${text}`);
  });

  it("goes at the end of a journal with no transaction, after one blank line", async () => {
    const { orchestrator, textAt } = setup({ [address]: "commodity USD\n" });
    await orchestrator.declareAccount({ journals: focus, account: "Assets:Bank:Checking" });
    expect(await textAt(address)).toBe("commodity USD\n\naccount Assets:Bank:Checking\n");
  });

  it("creates a journal that does not exist yet", async () => {
    const { orchestrator, textAt } = setup({});
    await orchestrator.declareAccount({
      journals: [{ name: "new", address: "new.journal" }],
      account: "Assets:Bank:Checking",
    });
    expect(await textAt("new.journal")).toBe("account Assets:Bank:Checking\n");
  });

  it("keeps a CRLF journal's line ending", async () => {
    const crlf = baseline.replaceAll("\n", "\r\n");
    const { orchestrator, textAt } = setup({ [address]: crlf });
    await orchestrator.declareAccount({ journals: focus, account: "Expenses:Rent" });
    expect(await textAt(address)).toBe(
      crlf.replace(
        "account Income:Salary\r\n",
        "account Income:Salary\r\naccount Expenses:Rent\r\n",
      ),
    );
  });

  it("goes above the first use when a later declaration of its kind follows it", async () => {
    const journal = journalOf([
      "account Assets:Bank:Checking",
      "commodity USD",
      "",
      "2024-01-01 Example Grocer",
      "    Expenses:Food  10 USD",
      "    Assets:Bank:Checking",
      "",
      "account Expenses:Rent",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toBe(
      journal.replace(
        "account Assets:Bank:Checking\n",
        "account Assets:Bank:Checking\naccount Expenses:Food\n",
      ),
    );
  });

  it("goes before the first transaction when every declaration of its kind follows the first use", async () => {
    const journal = journalOf([
      "commodity USD",
      "",
      "2024-01-01 Example Employer",
      "    Assets:Bank:Checking  100 USD",
      "    Income:Salary",
      "",
      "; Groceries",
      "2024-01-02 Example Grocer",
      "    Expenses:Food  10 USD",
      "    Assets:Bank:Checking",
      "",
      "account Assets:Bank:Checking",
      "account Expenses:Rent",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toBe(
      journal.replace("commodity USD\n\n", "commodity USD\n\naccount Expenses:Food\n\n"),
    );
  });

  it("writes nothing and answers changed false for an account already declared just so", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(response).toEqual({
      ok: true,
      command: "declare_account",
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
      written: { address, version: versionOfText(baseline), changed: false },
    });
    expect(await textAt(address)).toBe(baseline);
  });

  it("answers a declaration already there with the diagnostics of the journal as read", async () => {
    const warning = definePlugin({
      name: "always-warns",
      rules: { noisy: { description: "Warns on every journal.", severity: "warning" } },
      validate(context) {
        context.diagnose("noisy", { start: 0, end: 1 }, "Look at this.");
      },
    });
    const { orchestrator, textAt } = setup(
      { [address]: baseline },
      {
        source: { kind: "built-in" },
        config: { plugins: [...builtinConfig.config.plugins, warning] },
      },
    );
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(response.ok).toBe(true);
    expect(response.written).toEqual({ address, version: versionOfText(baseline), changed: false });
    expect(
      lineIssuesOf(response.diagnostics).map(({ severity, code, line }) => [severity, code, line]),
    ).toEqual([["warning", "always-warns/noisy", 1]]);
    expect(await textAt(address)).toBe(baseline);
  });

  it("writes nothing the second time the same account is declared", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const first = await orchestrator.declareAccount({ journals: focus, account: "Expenses:Rent" });
    const afterFirst = await textAt(address);
    const second = await orchestrator.declareAccount({ journals: focus, account: "Expenses:Rent" });
    expect(first.written?.changed).toBe(true);
    expect(second.written).toEqual({ address, version: versionOfText(afterFirst), changed: false });
    expect(await textAt(address)).toBe(afterFirst);
  });

  it("answers a repeated declaration as done even when its expected version is stale", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
      expectedVersion: versionOfText("an older text\n"),
    });
    expect(response.ok).toBe(true);
    expect(response.written?.changed).toBe(false);
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses an account declared with more than its name, and writes nothing", async () => {
    const withNote = baseline.replace(
      "account Expenses:Food\n",
      "account Expenses:Food\n    note Groceries and meals out\n",
    );
    const { orchestrator, textAt } = setup({ [address]: withNote });
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/declared-differently",
        subject: address,
        message:
          "The account Expenses:Food is already declared in main with more than its name, such as a comment or a sub-directive. Leave it as it is, or change it by hand.",
      },
    ]);
    expect(await textAt(address)).toBe(withNote);
  });

  it("passes a declaration that cures an undeclared-name error, judged on the journal as changed", async () => {
    const strict = {
      source: { kind: "built-in" },
      config: {
        ...builtinConfig.config,
        rules: { "accounts/undeclared-account": "error" },
      },
    } as const;
    const uses = `${baseline}\n2024-01-05 Example Landlord\n    Expenses:Rent  500 USD\n    Assets:Bank:Checking\n`;
    const { orchestrator, textAt } = setup({ [address]: uses }, strict);
    const before = await orchestrator.validate({ journals: focus });
    expect(before.diagnostics.map(({ code }) => code)).toContain("accounts/undeclared-account");
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent",
    });
    expect(response.ok).toBe(true);
    expect(response.written?.changed).toBe(true);
    expect(await textAt(address)).toContain("account Expenses:Rent\n");
  });

  it("refuses an empty account and one that would not read back", async () => {
    const { orchestrator } = setup({ [address]: baseline });
    const empty = await orchestrator.declareAccount({ journals: focus, account: "" });
    expect(issueMessages(empty)[0]).toContain("account is empty");
    const commented = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Rent ; x",
    });
    expect(issueMessages(commented)[0]).toContain("would not read back");
  });
});

describe("declare_commodity", () => {
  it("goes after the last commodity declaration", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareCommodity({ journals: focus, commodity: "EUR" });
    expect(response.output).toBe("commodity EUR");
    expect(await textAt(address)).toBe(
      baseline.replace("commodity USD\n", "commodity USD\ncommodity EUR\n"),
    );
  });

  it("goes above the first posting amount in it when a later declaration follows", async () => {
    const journal = journalOf([
      "commodity USD",
      "",
      "2024-01-01 Example Airline",
      "    Expenses:Travel  200 EUR",
      "    Assets:Bank:Checking",
      "",
      "commodity GBP",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.declareCommodity({ journals: focus, commodity: "EUR" });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toBe(
      journal.replace("commodity USD\n", "commodity USD\ncommodity EUR\n"),
    );
  });

  it("goes above a price line that names it before any transaction", async () => {
    const journal = journalOf([
      "P 2024-01-01 EUR 1.10 USD",
      "",
      "2024-01-02 Example Airline",
      "    Expenses:Travel  200 USD",
      "    Assets:Bank:Checking",
      "",
    ]);
    const { orchestrator, textAt } = setup({ [address]: journal });
    const response = await orchestrator.declareCommodity({ journals: focus, commodity: "EUR" });
    expect(response.ok).toBe(true);
    expect(await textAt(address)).toBe(`commodity EUR\n\n${journal}`);
  });

  it("writes nothing and answers changed false for a commodity already declared just so", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.declareCommodity({ journals: focus, commodity: "USD" });
    expect(response.ok).toBe(true);
    expect(response.output).toBeUndefined();
    expect(response.written).toEqual({ address, version: versionOfText(baseline), changed: false });
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses a commodity declared with a sub-directive", async () => {
    const withFormat = baseline.replace(
      "commodity USD\n",
      "commodity USD\n    format 1,000.00 USD\n",
    );
    const { orchestrator, textAt } = setup({ [address]: withFormat });
    const response = await orchestrator.declareCommodity({ journals: focus, commodity: "USD" });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/declared-differently",
    ]);
    expect(await textAt(address)).toBe(withFormat);
  });
});

describe("replace_transaction", () => {
  const replacement: TransactionFields = {
    date: "2024-01-03",
    payee: "Example Market",
    postings: [
      { account: "Expenses:Food", amount: { quantity: "30", commodity: "USD" } },
      { account: "Assets:Bank:Checking" },
    ],
  };

  it("replaces the transaction, keeps its uuid and leaves the rest byte for byte", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: replacement,
    });
    const rendered = [
      "2024-01-03 Example Market",
      `    ; UUID: ${otherUuid}`,
      "    Expenses:Food  30.00 USD",
      "    Assets:Bank:Checking",
    ].join("\n");
    const written = baseline.replace(groceries.join("\n"), rendered);
    expect(response).toEqual({
      ok: true,
      command: "replace_transaction",
      output: rendered,
      rows: [
        {
          kind: "transaction",
          uuid: otherUuid,
          address,
          line: 12,
          date: "2024-01-03",
          payee: "Example Market",
          postings: [
            { account: "Expenses:Food", amount: { commodity: "USD", quantity: "30.00" } },
            { account: "Assets:Bank:Checking" },
          ],
          beyondFields: [],
          lostOnReplace: [],
        },
      ],
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
      written: { address, version: versionOfText(written), changed: true },
    });
    expect(await textAt(address)).toBe(written);
  });

  it("writes nothing when the transaction already has the fields given", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.ok).toBe(true);
    expect(response.output).toBeUndefined();
    expect(response.written).toEqual({ address, version: versionOfText(baseline), changed: false });
    expect(response.rows).toEqual([
      expect.objectContaining({ uuid: otherUuid, payee: "Example Grocer" }),
    ]);
    expect(await textAt(address)).toBe(baseline);
  });

  it("rewrites a transaction with the fields given but laid out differently, and answers a change", async () => {
    const spaced = baseline.replace("Expenses:Food  25.00 USD", "Expenses:Food      25.00 USD");
    const { orchestrator, textAt } = setup({ [address]: spaced });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.written).toEqual({ address, version: versionOfText(baseline), changed: true });
    expect(await textAt(address)).toBe(baseline);
  });

  it("writes a change of written precision alone, as 25.00 to 25.000, though the fields are equal as numbers", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25.000", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.written?.changed).toBe(true);
    expect(await textAt(address)).toContain("Expenses:Food  25.000 USD");
  });

  it("cannot lower written precision below the commodity's style: 25.000 back to 25.00 writes nothing", async () => {
    const finer = baseline.replace("Expenses:Food  25.00 USD", "Expenses:Food  25.000 USD");
    const { orchestrator, textAt } = setup({ [address]: finer });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25.00", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.written).toEqual({ address, version: versionOfText(finer), changed: false });
    expect(await textAt(address)).toBe(finer);
  });

  it("writes the journal's own precision over a shorter one, as 25 to 25.00", async () => {
    const short = baseline.replace("Expenses:Food  25.00 USD", "Expenses:Food  25 USD");
    const { orchestrator, textAt } = setup({ [address]: short });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.written?.changed).toBe(true);
    expect(await textAt(address)).toBe(baseline);
  });

  it("replaces a transaction laid out differently when one field differs", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "25.01", commodity: "USD" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(response.written?.changed).toBe(true);
    expect(await textAt(address)).toContain("25.01 USD");
  });

  // A typed uuid can hold what a plain "; UUID: " line cannot, such as spaces at either end or an escaped line break.
  it.each([
    ['UUID:: "  receipt-42  "', "  receipt-42  "],
    ['UUID:: "receipt\\n42"', "receipt\n42"],
    ['uuid:: "receipt-42"', "receipt-42"],
  ])("keeps the typed uuid line %s as written", async (line, uuid) => {
    const typed = baseline.replace(`; UUID: ${otherUuid}`, `; ${line}`);
    const { orchestrator, textAt } = setup({ [address]: typed });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid,
      transaction: replacement,
    });
    const rendered = [
      "2024-01-03 Example Market",
      `    ; ${line}`,
      "    Expenses:Food  30.00 USD",
      "    Assets:Bank:Checking",
    ].join("\n");
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.output).toBe(rendered);
    const groceriesTyped = groceries.join("\n").replace(`; UUID: ${otherUuid}`, `; ${line}`);
    expect(await textAt(address)).toBe(typed.replace(groceriesTyped, rendered));
  });

  it("replaces a transaction in the middle and keeps the blank line after it", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: { ...replacement, date: "2024-01-02" },
    });
    const text = await textAt(address);
    expect(text.endsWith(`${groceries.join("\n")}\n`)).toBe(true);
    expect(text).toContain(`    Assets:Bank:Checking\n\n${groceries[0]}`);
    expect(text).toContain("2024-01-02 Example Market\n");
    expect(text).not.toContain("Example Employer");
  });

  it("keeps a CRLF journal's line ending and a missing final line ending", async () => {
    const crlf = baseline.replaceAll("\n", "\r\n").trimEnd();
    const { orchestrator, textAt } = setup({ [address]: crlf });
    await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: replacement,
    });
    const text = await textAt(address);
    expect(text.startsWith(crlf.slice(0, crlf.indexOf("2024-01-03")))).toBe(true);
    expect(text.endsWith("    Assets:Bank:Checking")).toBe(true);
    expect(text).not.toMatch(/[^\r]\n/);
  });

  it("refuses an unknown uuid", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: "33333333-3333-4333-8333-333333333333",
      transaction: replacement,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]?.code).toBe("request/unknown-uuid");
    expect(issueMessages(response)[0]).toContain("No transaction in main has uuid 33333333");
    expect(await textAt(address)).toBe(baseline);
  });

  it("refuses a uuid that several transactions hold", async () => {
    const twice = `${baseline}\n${salary.join("\n")}\n`;
    const { orchestrator } = setup({ [address]: twice });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: replacement,
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)[0]).toMatchObject({
      code: "journal/shared-uuid",
      subject: address,
    });
    expect(issueMessages(response)[0]).toContain("Several transactions");
  });

  it("reports a missing journal as a read issue rather than creating it", async () => {
    const { orchestrator, store } = setup({});
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: replacement,
    });
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("journal");
    await expect(store.read(address)).rejects.toThrow();
  });

  it("refuses a replacement that does not balance and writes nothing", async () => {
    const { orchestrator, textAt } = setup({ [address]: baseline });
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: {
        ...replacement,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "30", commodity: "USD" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-20", commodity: "USD" } },
        ],
      },
    });
    expect(response.ok).toBe(false);
    expect(lineIssuesOf(response.diagnostics).some(({ severity }) => severity === "error")).toBe(
      true,
    );
    expect(await textAt(address)).toBe(baseline);
  });

  it("asks for the uuid plugin when it is not loaded", async () => {
    const withoutUuid: LoadedConfig = {
      source: { kind: "built-in" },
      config: {
        plugins: builtinConfig.config.plugins.filter(
          ({ name }) => name !== "uuid" && name !== "register",
        ),
      },
    };
    const { orchestrator } = setup({ [address]: baseline }, withoutUuid);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: otherUuid,
      transaction: replacement,
    });
    expect(requestIssuesOf(response.diagnostics)[0]?.code).toBe("config/missing-plugin");
    expect(issueMessages(response)[0]).toContain('Remove "#ledgerlib plugin disable uuid"');
  });
});

describe("assign_uuids", () => {
  const bare = journalOf([
    ...declarations,
    "2024-01-02 Example Employer",
    "    Assets:Bank:Checking  1,000.00 USD",
    "    Income:Salary",
    "",
    "2024-01-03 Example Grocer",
    "    Expenses:Food  25.00 USD",
    "    Assets:Bank:Checking",
    "",
  ]);

  it("gives each transaction without a uuid one and answers with the lines added", async () => {
    const { orchestrator, textAt } = setup({ [address]: bare });
    const response = await orchestrator.assignUuids({ journals: focus });
    const written = bare
      .replace("Example Employer\n", `Example Employer\n    ; UUID: ${firstUuid}\n`)
      .replace("Example Grocer\n", `Example Grocer\n    ; UUID: ${secondUuid}\n`);
    expect(response).toEqual({
      ok: true,
      command: "assign_uuids",
      output: `; UUID: ${firstUuid}\n; UUID: ${secondUuid}`,
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(bare) }],
      written: { address, version: versionOfText(written), changed: true },
    });
    expect(await textAt(address)).toBe(written);
  });

  it("writes nothing when every transaction has a uuid", async () => {
    let writes = 0;
    const inner = createMemoryStore({ [address]: baseline });
    const store: JournalStore = {
      ...inner,
      write: (write) => {
        writes += 1;
        return inner.write(write);
      },
    };
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: newUuidFor({ next: 1 }),
    });
    const response = await orchestrator.assignUuids({ journals: focus });
    expect(response).toEqual({
      ok: true,
      command: "assign_uuids",
      diagnostics: [],
      journals: [{ name: "main", address, version: versionOfText(baseline) }],
      written: { address, version: versionOfText(baseline), changed: false },
    });
    expect(writes).toBe(0);
  });

  it("reports a missing journal as a read issue", async () => {
    const { orchestrator } = setup({});
    const response = await orchestrator.assignUuids({ journals: focus });
    expect(requestIssuesOf(response.diagnostics)[0]?.kind).toBe("journal");
  });
});

describe("reading after a write", () => {
  it("answers a read from the journal as written", async () => {
    const { orchestrator } = setup({ [address]: baseline });
    await orchestrator.appendTransaction({ journals: focus, transaction: lunch });
    const response = await orchestrator.validate({ journals: focus });
    expect(response.ok).toBe(true);
    const balance = await orchestrator.balance({ journals: focus });
    expect(balance.output).toContain("1,525.00 USD");
  });
});

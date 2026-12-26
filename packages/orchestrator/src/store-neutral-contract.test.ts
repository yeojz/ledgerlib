import { describe, expect, it } from "vitest";
import { builtinConfig, builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore, type JournalStore, type JournalWrite } from "@ledgerlib/store";
import { memoryHost, storeOverHost } from "../../store/test-support/host-shaped-store.js";
import { requestIssuesOf } from "./diagnostics.js";

// The contract names a journal by its address in the store, which the store alone gives a meaning;
// the orchestrator never reads an address as a path. These tests use addresses that are not paths at all,
// over the memory store and over a store a host outside JavaScript gives through JSON text.
// That store is the store package's test support, which it does not publish, so it is reached
// by a relative path into packages/store rather than by the package's name.
const fixedClock = new Date(2025, 0, 2, 3, 4, 5);
const fixedUuid = () => "00000000-0000-4000-8000-000000000001";

const balanced = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const unbalanced =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening  -90.00 USD\n";

const stores: readonly [string, (journals: Readonly<Record<string, string>>) => JournalStore][] = [
  ["the memory store", createMemoryStore],
  ["a store a host gives through JSON text", (journals) => storeOverHost(memoryHost(journals))],
];

describe.each(stores)("over %s", (_name, createStore) => {
  function orchestratorOver(journals: Readonly<Record<string, string>>, store?: JournalStore) {
    return createOrchestrator({
      store: store ?? createStore(journals),
      config: builtinConfig,
      now: () => fixedClock,
      newUuid: fixedUuid,
    });
  }

  describe("a journal named by its address", () => {
    it("reads the journal the store holds at that address", async () => {
      const orchestrator = orchestratorOver({ "household/2024": balanced });
      const response = await orchestrator.balance({
        journals: [{ name: "household", address: "household/2024" }],
      });
      expect(response.ok).toBe(true);
      expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    });

    it("locates a diagnostic by the journal's name and address, and never by a path", async () => {
      const orchestrator = orchestratorOver({ "kv:household": unbalanced });
      const response = await orchestrator.validate({
        journals: [{ name: "household", address: "kv:household" }],
      });
      const [diagnostic] = response.diagnostics;
      expect(diagnostic).toMatchObject({ journal: "household", address: "kv:household" });
      expect(diagnostic).not.toHaveProperty("path");
    });

    it("gives an inline journal's diagnostic no address", async () => {
      const orchestrator = orchestratorOver({});
      const response = await orchestrator.validate({
        journals: [{ name: "inline", source: unbalanced }],
      });
      expect(response.diagnostics[0]).not.toHaveProperty("address");
    });

    it("names the address an issue is about as its subject, in words that say no file or folder", async () => {
      const orchestrator = orchestratorOver({});
      const response = await orchestrator.balance({
        journals: [{ name: "household", address: "kv:missing" }],
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        {
          on: "request",
          kind: "journal",
          code: "journal/missing",
          subject: "kv:missing",
          message: "No journal at kv:missing.",
        },
      ]);
    });

    it("writes at the focus journal's address", async () => {
      const writes: JournalWrite[] = [];
      const held = createStore({ "kv:household": balanced });
      const store: JournalStore = {
        ...held,
        write: (write) => {
          writes.push(write);
          return held.write(write);
        },
      };
      const orchestrator = orchestratorOver({}, store);
      const response = await orchestrator.declareAccount({
        journals: [{ name: "household", address: "kv:household" }],
        account: "Assets:Bank:Savings",
      });
      expect(response.ok).toBe(true);
      expect(writes.map((write) => Object.keys(write).toSorted())).toEqual([
        ["address", "expectedVersion", "text"],
      ]);
      expect(writes[0]?.address).toBe("kv:household");
    });

    it("asks for the focus journal by address, not by path, when a write is given inline source", async () => {
      const orchestrator = orchestratorOver({});
      const response = await orchestrator.declareAccount({
        journals: [{ name: "household", source: balanced }],
        account: "Assets:Bank:Savings",
      });
      expect(requestIssuesOf(response.diagnostics).map(({ message }) => message)).toEqual([
        "The first journal is the one this changes, so give it by address rather than as inline source.",
      ]);
    });
  });

  describe("the listings, as responses with rows", () => {
    it("lists the store's journal addresses, sorted, as journal-address rows", async () => {
      const orchestrator = orchestratorOver({ "kv:b": balanced, "kv:a": balanced });
      await expect(orchestrator.journalAddresses()).resolves.toEqual({
        ok: true,
        command: "journal_addresses",
        rows: [
          { kind: "journal-address", address: "kv:a" },
          { kind: "journal-address", address: "kv:b" },
        ],
        diagnostics: [],
        journals: [],
      });
      expect(orchestrator).not.toHaveProperty("journals");
    });

    it("says the store could not be listed in words that name no folder", async () => {
      const store: JournalStore = {
        ...createStore({}),
        list: () => Promise.reject(new Error("unavailable")),
      };
      const response = await orchestratorOver({}, store).journalAddresses();
      expect(response).toMatchObject({ ok: false, command: "journal_addresses", rows: [] });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        {
          on: "request",
          kind: "store",
          code: "store/failed",
          subject: "the journal store",
          message:
            "The journals cannot be listed. Check that the journal store can be read, then try again.",
        },
      ]);
    });

    it("lists the rules in use as rule rows", async () => {
      const response = await orchestratorOver({}).rules();
      expect(response).toMatchObject({ ok: true, command: "rules", diagnostics: [] });
      expect(response.rows?.length).toBeGreaterThan(0);
      for (const row of response.rows ?? []) {
        expect(Object.keys(row).toSorted()).toEqual(
          ["code", "description", "kind", "plugin", "severity"].toSorted(),
        );
        expect(row.kind).toBe("rule");
      }
    });

    it("lists the config's origin first, then each plugin in use", async () => {
      const response = await orchestratorOver({}).plugins();
      expect(response).toMatchObject({ ok: true, command: "plugins", diagnostics: [] });
      const [first, ...plugins] = response.rows ?? [];
      expect(first).toEqual({ kind: "config", origin: "built-in" });
      expect(plugins.map(({ kind }) => kind)).toEqual(plugins.map(() => "plugin"));
      expect(plugins.map((row) => row["name"])).toEqual([...builtinPlugins.keys()]);
    });

    it("gives a config file's path on its config row", async () => {
      const orchestrator = createOrchestrator({
        store: createStore({}),
        config: {
          source: { kind: "file", path: "/example/config.ledgerlib" },
          config: { plugins: [...builtinPlugins.values()] },
        },
        now: () => fixedClock,
        newUuid: fixedUuid,
      });
      const [first] = (await orchestrator.plugins()).rows ?? [];
      expect(first).toEqual({
        kind: "config",
        origin: "file",
        path: "/example/config.ledgerlib",
      });
    });
  });

  describe("a config issue", () => {
    it("is of kind config, about the built-in config, and says config file", async () => {
      const orchestrator = createOrchestrator({
        store: createStore({ "kv:household": balanced }),
        config: { source: { kind: "built-in" }, config: { plugins: [] } },
        now: () => fixedClock,
        newUuid: fixedUuid,
      });
      const response = await orchestrator.lots({
        journals: [{ name: "household", address: "kv:household" }],
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        {
          on: "request",
          kind: "config",
          code: "config/missing-plugin",
          subject: "the built-in config",
          message:
            'No loaded plugin provides the "lots" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.',
        },
      ]);
    });
  });
});

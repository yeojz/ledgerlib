import { definePlugin, type Plugin, type ServiceKey } from "@ledgerlib/core";
import { createMemoryStore } from "@ledgerlib/store";
import { describe, expect, it } from "vitest";
import { buildConfig } from "./config/build-config.js";
import { builtinConfig, builtinPlugins } from "./config/builtin-plugins.js";
import type { JournalsLines } from "./config/read-config-file.js";
import { copiesRefusalOf } from "./core-copies.js";
import { createOrchestrator } from "./create-orchestrator.js";
import type { JournalInput } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

// Another copy of the core is stood in for by a record in this realm's list of copies, which every
// copy reads, and the objects that carry its brand, as a second installed copy would add and make.
const other = Object.freeze({ version: "9.0.0", brand: Symbol("other copy") });
const listed: unknown = Reflect.get(globalThis, Symbol.for("ledgerlib.core"));
if (!Array.isArray(listed)) {
  throw new Error("The core lists no copies on this realm's global");
}
listed.push(other);

function madeByOther<T extends object>(value: T): T {
  return Object.defineProperty(value, other.brand, { value: true });
}

const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";
const crossing = (what: string): string =>
  `Two copies of @ledgerlib/core are loaded, source and 9.0.0, and ${what} made by 9.0.0 reached source. ${advice}`;
const configPath = "/home/example/books/config.ledgerlib";
const journal =
  "2024-01-05 Example Grocer\n    Expenses:Food    USD 20.00\n    Assets:Bank:Checking\n";

function linesImporting(specifiers: readonly string[]): JournalsLines {
  return {
    imports: specifiers.map((specifier, index) => ({ specifier, line: index + 1 })),
    disables: [],
    plugins: {},
    rules: {},
    optionLines: new Map(),
    ruleLines: new Map(),
  };
}

function orchestratorWith(plugins: readonly Plugin[]) {
  return createOrchestrator({
    store: createMemoryStore({ "kv:books": journal }),
    config: {
      source: { kind: "built-in" },
      config: { plugins: [...builtinPlugins.values(), ...plugins] },
    },
    now: () => new Date(Date.UTC(2025, 0, 2)),
  });
}

const books: readonly [JournalInput] = [{ name: "books", address: "kv:books" }];

describe("a config whose import brought its own copy of the core", () => {
  it("refuses the plugin that copy defined, on its import line, and loads the others", async () => {
    const foreign = madeByOther({ ...definePlugin({ name: "probe" }) });
    const own = definePlugin({ name: "payees" });
    const built = await buildConfig(
      linesImporting(["@example.com/own-core", "@example.com/payees"]),
      (specifier) =>
        Promise.resolve({
          default: () => (specifier === "@example.com/own-core" ? foreign : own),
        }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [{ code: "config/invalid", message: `Line 1: ${crossing('the plugin "probe"')}` }],
    });
  });

  it("checks nothing else of the refused plugin, its options and rules included", async () => {
    const foreign = madeByOther({
      ...definePlugin({
        name: "probe",
        rules: { thing: { description: "A rule of the probe.", severity: "warning" } },
      }),
    });
    const built = await buildConfig(
      {
        ...linesImporting(["@example.com/own-core"]),
        plugins: { probe: { nokey: 1 } },
        optionLines: new Map([["probe", new Map([["nokey", 100]])]]),
        rules: { "probe/thing": "error" },
        ruleLines: new Map([["probe/thing", 200]]),
      },
      () => Promise.resolve({ default: () => foreign }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [{ code: "config/invalid", message: `Line 1: ${crossing('the plugin "probe"')}` }],
    });
  });
});

describe("an orchestrator while another copy of the core is loaded", () => {
  it("answers, with the copies warning on the focus journal's first line", async () => {
    const answer = await createOrchestrator({
      store: createMemoryStore({ "kv:books": journal }),
      config: builtinConfig,
      now: () => new Date(Date.UTC(2025, 0, 2)),
    }).validate({ journals: books });
    expect(answer.ok).toBe(true);
    expect(answer.diagnostics).toContainEqual(
      expect.objectContaining({
        on: "line",
        journal: "books",
        line: 1,
        column: 1,
        severity: "warning",
        code: "core/copies-loaded",
        message: expect.stringContaining("is loaded: source and 9.0.0."),
      }),
    );
  });

  it("answers a plugin the other copy defined, in a config written in code, as a config issue", async () => {
    const answer = await orchestratorWith([
      madeByOther({ ...definePlugin({ name: "probe" }) }),
    ]).balance({
      journals: books,
    });
    expect(requestIssuesOf(answer.diagnostics)).toEqual([
      {
        on: "request",
        kind: "config",
        code: "config/invalid",
        subject: "the built-in config",
        message: crossing('the plugin "probe"'),
      },
    ]);
  });

  it("answers a crossing in a run as a config issue, in the core's words", async () => {
    const key = madeByOther({ kind: "service", name: "probe/thing" }) as ServiceKey<number>;
    const uses: Plugin = {
      ...definePlugin({ name: "probe" }),
      validate: (context) => {
        context.use(key);
      },
    };
    const answer = await orchestratorWith([uses]).balance({ journals: books });
    expect(answer.ok).toBe(false);
    expect(answer.journals).toEqual([{ name: "books", address: "kv:books" }]);
    expect(requestIssuesOf(answer.diagnostics)).toEqual([
      {
        on: "request",
        kind: "config",
        code: "config/invalid",
        subject: "the built-in config",
        message: crossing('the service key "probe/thing"'),
      },
    ]);
  });
});

describe("copiesRefusalOf", () => {
  it("gives the message of the core's refusal, and nothing for anything else", () => {
    const refusal = Object.assign(new Error("Two copies"), { code: "core/second-copy" });
    expect(copiesRefusalOf(refusal)).toBe("Two copies");
    for (const notRefusal of [
      { code: "core/second-copy" },
      { code: "core/second-copy", message: 3 },
      Object.assign(new Error("other"), { code: "ERR_SOMETHING" }),
      new Error("no code"),
      "core/second-copy",
      null,
    ]) {
      expect(copiesRefusalOf(notRefusal)).toBeUndefined();
    }
  });
});

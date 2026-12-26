import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// This test runs the built packages, so it needs `pnpm build` first, as `pnpm check` runs it.
// The program below is run from this package's folder with Node.js's own resolution, which picks
// each package's built entry points, as a program that installed them would.
const packageFolder = resolve(import.meta.dirname, "..");
const probe = resolve(import.meta.dirname, "../fixtures/copy-probe-plugin/index.js");

const program = `
import { createHost, defineService, parse } from "@ledgerlib/core";
import { columnsOf } from "@ledgerlib/core/columns";
import { commodityStylesKey, ledgerlib } from "@ledgerlib/plugins";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import probeFactory from ${JSON.stringify(probe)};

// A program that embeds the host makes the probe from its factory with the API its packages export.
const probe = probeFactory(ledgerlib);

const text = [
  "2024-01-02 Opening",
  "    Assets:Bank:Checking  100.00 USD",
  "    Equity:Opening",
  "",
].join("\\n");
const results = {};

// The core's two entry points share one JournalTables, so the columns entry reads the main
// entry's tables.
const { tables } = parse(text);
results.columnsOfParsedTables = columnsOf(tables).transactions.count;

// A host from the core runs the orchestrator's built-in plugins and the probe over tables this program
// parsed, and a plugin of the program's own reads a built-in plugin's service by the key it
// imported.
const seenKey = defineService("program/seen");
const program = {
  name: "program",
  requires: ["commodities"],
  directives: {},
  rules: {},
  reports: {},
  annotate: (context) => context.provide(seenKey, context.use(commodityStylesKey).has("USD")),
};
const host = createHost({ plugins: [...builtinConfig.config.plugins, probe, program] });
const run = await host.run({ focus: "main", journals: new Map([["main", tables]]) });
results.hostDiagnostics = run.diagnostics.map((diagnostic) => diagnostic.message);
results.programReadTheService = run.useIn("main", seenKey);

// The orchestrator, given the probe in its config as a program would give it, runs it over a journal it
// reads from a store.
const orchestrator = createOrchestrator({
  store: createMemoryStore({ "kv:main": text }),
  config: { source: { kind: "built-in" }, config: { plugins: [...builtinConfig.config.plugins, probe] } },
  now: () => new Date(Date.UTC(2025, 0, 2)),
});
const answer = await orchestrator.balance({ journals: [{ name: "main", address: "kv:main" }] });
results.orchestratorDiagnostics = answer.diagnostics.map((diagnostic) => diagnostic.message);
results.orchestratorOk = answer.ok;
process.stdout.write(JSON.stringify(results));
`;

const allMatch = "service key ok; column key ok; columnsOf ok; view instanceof ok";

describe("a program that imports the built packages", () => {
  it("shares one copy of the core and the plugins with the orchestrator and with a plugin it imports", () => {
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", program], {
      cwd: packageFolder,
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({
      columnsOfParsedTables: 1,
      hostDiagnostics: [allMatch],
      programReadTheService: true,
      orchestratorDiagnostics: [allMatch],
      orchestratorOk: true,
    });
  });
});

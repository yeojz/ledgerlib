import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

// The orchestrator, the core, the plugins and the store are not tied to Node.js: their built files run in a vm
// context that has only the language's own globals, linking nothing but each other. The child process
// carries --experimental-vm-modules, so the flag and its warning stay out of the test run.
// These tests read the built dist folders, so they need `pnpm build` first, as `pnpm check` runs it.
const run = promisify(execFile);
const packagesFolder = resolve(import.meta.dirname, "../..");
const driver = resolve(import.meta.dirname, "../test-support/run-in-isolate.ts");
const builtFolders = {
  core: join(packagesFolder, "core/dist"),
  plugins: join(packagesFolder, "plugins/dist"),
  orchestrator: join(packagesFolder, "orchestrator/dist"),
  store: join(packagesFolder, "store/dist"),
};

type Outcome = { readonly ok: boolean; readonly stdout: string; readonly stderr: string };

async function runInIsolate(folders: Readonly<Record<string, string>>): Promise<Outcome> {
  try {
    const { stdout, stderr } = await run(process.execPath, [
      "--experimental-vm-modules",
      "--disable-warning=ExperimentalWarning",
      driver,
      JSON.stringify(folders),
    ]);
    return { ok: true, stdout, stderr };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    return { ok: false, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

const copies: string[] = [];

/**
 * A copy of the three built folders, with `plant` put into one built file: appended at the end of the
 * file named, or, given `after`, just inside the body that text opens, so it runs when that function
 * runs, in whichever built file holds it, since the bundler may move a function into a shared chunk.
 */
function plantedCopy(
  file:
    | { folder: keyof typeof builtFolders; name: string }
    | { folder: keyof typeof builtFolders; after: string },
  plant: string,
) {
  const root = mkdtempSync(join(tmpdir(), "ledgerlib-isolate-"));
  copies.push(root);
  const folders = Object.fromEntries(
    Object.entries(builtFolders).map(([name, folder]) => {
      const copy = join(root, name);
      cpSync(folder, copy, { recursive: true });
      return [name, copy];
    }),
  );
  const folder = folders[file.folder] ?? "";
  if ("name" in file) {
    appendFileSync(join(folder, file.name), `\n${plant}\n`);
    return folders;
  }
  const holding = readdirSync(folder).filter(
    (name) => name.endsWith(".js") && readFileSync(join(folder, name), "utf8").includes(file.after),
  );
  if (holding.length !== 1) {
    throw new Error(
      `${holding.length} built files hold ${file.after}, not one, so nothing was planted`,
    );
  }
  const path = join(folder, holding[0] ?? "");
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace(file.after, `${file.after}\n${plant}\n`));
  return folders;
}

afterAll(() => {
  for (const root of copies) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("the orchestrator with only the language's own globals", () => {
  it("answers every command, listing and write, and an issue of each kind", async () => {
    const outcome = await runInIsolate(builtFolders);
    expect(outcome.stderr).toBe("");
    expect(outcome.ok).toBe(true);
    const answers = JSON.parse(outcome.stdout) as Record<
      string,
      {
        ok: boolean;
        diagnostics: readonly { on: string; code: string }[];
        journals: readonly { version?: string }[];
        written?: { changed: boolean };
      }
    >;
    const answered = [
      "validate",
      "balance",
      "register",
      "lots",
      "instruments",
      "transactions",
      "rules",
      "plugins",
      "journalAddresses",
      "appendTransaction",
      "replaceTransaction",
      "declareAccount",
      "declareCommodity",
      "assignUuids",
      "appendWithUuid",
      "replayWithUuid",
      "declareAgain",
    ];
    for (const name of answered) {
      expect([name, answers[name]?.ok, answers[name]?.diagnostics]).toEqual([name, true, []]);
    }
    // The version token is computed in the isolate too, with no Node.js module and no TextEncoder, and is the one node:crypto gives, a lone surrogate as U+FFFD.
    expect(answers["validate"]?.journals[0]?.version).toMatch(/^[0-9a-f]{32}$/);
    expect((answers["version"] as unknown as { version: string }).version).toBe(
      createHash("sha256").update("2024-01-02 Caf\u00e9 \ud800\n").digest("hex").slice(0, 32),
    );
    expect(
      ["appendWithUuid", "replayWithUuid", "declareAgain"].map(
        (name) => answers[name]?.written?.changed,
      ),
    ).toEqual([true, false, false]);
    // The store's contract runs there too, over the memory store, and finds nothing it fails.
    expect(answers["contract"]).toEqual({ diagnostics: [], failures: [] });
    expect(answers["journalAddresses"]).toMatchObject({
      rows: [
        { kind: "journal-address", address: "kv:household" },
        { kind: "journal-address", address: "kv:moved" },
        { kind: "journal-address", address: "kv:unwritable" },
      ],
    });
    const issues = [
      "journalIssue",
      "unreadableIssue",
      "unwritableIssue",
      "movedIssue",
      "unlistableIssue",
      "requestIssue",
      "configIssue",
    ];
    const codes = issues.map((name) => [
      name,
      answers[name]?.ok,
      answers[name]?.diagnostics.map(({ code }) => code),
    ]);
    expect(codes).toEqual([
      ["journalIssue", false, ["journal/missing"]],
      ["unreadableIssue", false, ["store/failed"]],
      ["unwritableIssue", false, ["store/failed"]],
      ["movedIssue", false, ["journal/moved"]],
      ["unlistableIssue", false, ["store/failed"]],
      ["requestIssue", false, ["request/invalid"]],
      ["configIssue", false, ["config/missing-plugin"]],
    ]);
  });

  it("fails on a Node.js built-in planted in the core, naming it", async () => {
    const folders = plantedCopy({ folder: "core", name: "index.js" }, 'import "node:fs";');
    const outcome = await runInIsolate(folders);
    expect(outcome.ok).toBe(false);
    expect(outcome.stderr).toContain("refused import node:fs");
  });

  it.each([
    ["console", 'console.log("planted");'],
    ["WebAssembly", "WebAssembly.Module;"],
  ])("has no %s, which a JavaScript host need not give", async (global, plant) => {
    const folders = plantedCopy({ folder: "orchestrator", name: "index.js" }, plant);
    const outcome = await runInIsolate(folders);
    expect(outcome.ok).toBe(false);
    expect(outcome.stderr).toContain(`ReferenceError: ${global} is not defined`);
  });

  // Each function's opening line in the orchestrator's bundle, where the plant runs when the function does.
  it.each([
    ["the rule listing", "function listRules(hosted, loaded) {"],
    ["the plugin listing", "function listPlugins(hosted, loaded) {"],
    ["the unreadable journal issue", "function unreadableJournalMessage(address) {"],
    ["the unwritable journal issue", "function storeFailedMessage(address) {"],
    ["the journal address listing", "async function listJournalAddresses(store) {"],
  ])("fails on a host global read by %s, naming it", async (_where, after) => {
    const folders = plantedCopy({ folder: "orchestrator", after }, "process.env.LEDGERLIB;");
    const outcome = await runInIsolate(folders);
    expect(outcome.ok).toBe(false);
    expect(outcome.stderr).toContain("ReferenceError: process is not defined");
  });

  // The same in the store's bundles, which the orchestrator and the contract both run.
  it.each([
    ["the moved journal issue", "function movedVersionMessage({ address, cause }) {"],
    ["the version token", "function versionOfText(text) {"],
    ["the memory store", "function createMemoryStore(journals) {"],
    ["the store contract", "async function runStoreContract(subject) {"],
  ])("fails on a host global read by %s in the store, naming it", async (_where, after) => {
    const folders = plantedCopy({ folder: "store", after }, "process.env.LEDGERLIB;");
    const outcome = await runInIsolate(folders);
    expect(outcome.ok).toBe(false);
    expect(outcome.stderr).toContain("ReferenceError: process is not defined");
  });

  it("fails on a host global planted in the plugins, naming it", async () => {
    const folders = plantedCopy({ folder: "plugins", name: "index.js" }, "process.env.LEDGERLIB;");
    const outcome = await runInIsolate(folders);
    expect(outcome.ok).toBe(false);
    expect(outcome.stderr).toContain("ReferenceError: process is not defined");
  });
});

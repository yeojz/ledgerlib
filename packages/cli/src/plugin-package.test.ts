import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHost, parse, type Plugin } from "@ledgerlib/core";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { accountsPlugin, ledgerlib, type Ledgerlib } from "@ledgerlib/plugins";
import { runCli } from "./main.js";

const { builtinsOnly, importPlugin, checkImport } = createNodeConfigIo();

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function runIn(cwd: string, argv: readonly string[]) {
  let stdout = "";
  let stderr = "";
  const exit = runCli(argv, {
    cwd: () => cwd,
    isFile,
    builtinsOnly,
    importPlugin,
    checkImport,
    ...createNodeFolderIo(),
    readFile: (path) => readFileSync(path, "utf8"),
    readFileBytes: (path) => readFileSync(path),
    writeStdout: (text) => {
      stdout += text;
    },
    writeStderr: (text) => {
      stderr += text;
    },
    now: () => new Date(2025, 0, 2, 3, 4, 5),
    newUuid: () => "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b",
  });
  return { exit, stdout: () => stdout, stderr: () => stderr };
}

const listing = (path: string) =>
  [
    `Config file: ${path}`,
    "  commodities",
    "  accounts",
    "  balancing",
    "  budget (reports: budget)",
    "  journal-references",
    "  tags",
    "  prices",
    "  uuid (reports: transactions)",
    "  balance (reports: balance)",
    "  transaction-count (reports: transaction-count)",
    "",
  ].join("\n");

describe("a third-party plugin package", () => {
  const fixture = join(import.meta.dirname, "../fixtures/plugin-package");
  const journal =
    "2024-01-02 Opening\n    Assets:Bank:Checking  100 SGD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12 SGD\n    Assets:Bank:Checking\n";
  const configuration = [
    "#ledgerlib plugin import @example.com/ledgerlib-transaction-count",
    "#ledgerlib plugin disable register",
    "#ledgerlib plugin disable lots",
    "#ledgerlib plugin disable instruments",
    "#ledgerlib plugin disable format",
    "#ledgerlib plugin disable print",
    "",
  ].join("\n");
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ledgerlib-plugin-package-"));
    cpSync(fixture, join(root, "node_modules/@example.com/ledgerlib-transaction-count"), {
      recursive: true,
    });
    writeFileSync(join(root, "config.ledgerlib"), configuration);
    mkdirSync(join(root, "books/2024"), { recursive: true });
    writeFileSync(join(root, "books/2024/main.journal"), journal);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("loads the package named by --config from another working directory", async () => {
    const configPath = join(root, "config.ledgerlib");
    const run = runIn(dirname(root), ["plugins", "--config", configPath]);
    expect(await run.exit).toBe(0);
    expect(run.stdout()).toBe(listing(configPath));
    expect(run.stderr()).toBe("");
  });

  it("loads the package named by the file found in the working directory", async () => {
    const run = runIn(root, ["plugins"]);
    expect(await run.exit).toBe(0);
    expect(run.stdout()).toBe(listing(join(root, "config.ledgerlib")));
    expect(run.stderr()).toBe("");
  });

  it("refuses to load a package for a file found only in a parent directory", async () => {
    const run = runIn(join(root, "books/2024"), ["plugins"]);
    expect(await run.exit).toBe(1);
    expect(run.stdout()).toBe("");
    expect(run.stderr()).toBe(
      `${join(root, "config.ledgerlib")}: error: Line 1: This import line is in a config file found in a parent of the working directory, and only a config file in the working directory or one given with --config may load plugins. Run ledgerlib from ${root}, or pass --config ${join(root, "config.ledgerlib")}.\n`,
    );
  });

  it("still reports on a journal while the package is loaded", async () => {
    const run = runIn(root, ["balance", join(root, "books/2024/main.journal")]);
    expect(await run.exit).toBe(0);
    expect(run.stdout()).toContain("Expenses:Food");
    expect(run.stderr()).toBe("");
  });

  it("runs the package's report over a journal", async () => {
    const module = (await importPlugin(
      "@example.com/ledgerlib-transaction-count",
      join(root, "config.ledgerlib"),
    )) as { readonly default: (api: Ledgerlib) => Plugin };
    const parsed = parse(journal);
    const result = await createHost({
      plugins: [accountsPlugin, module.default(ledgerlib)],
    }).run({
      focus: "main",
      journals: new Map([["main", parsed.tables]]),
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.report("transaction-count", [])).toEqual({
      text: "2 transactions\n",
      rows: [{ kind: "count", transactions: 2 }],
    });
  });

  it("reports a package that is not installed", async () => {
    rmSync(join(root, "node_modules"), { recursive: true });
    const run = runIn(root, ["plugins"]);
    expect(await run.exit).toBe(1);
    expect(run.stdout()).toBe("");
    expect(run.stderr()).toContain(`${join(root, "config.ledgerlib")}: error: Line 1: Cannot find`);
    expect(run.stderr()).toContain("@example.com/ledgerlib-transaction-count");
  });

  it("loads the same plugin from a file beside the config file, named with ./", async () => {
    rmSync(join(root, "node_modules"), { recursive: true });
    mkdirSync(join(root, "plugins"));
    cpSync(join(fixture, "index.js"), join(root, "plugins/transaction-count.js"));
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "books", private: true, type: "module" }),
    );
    writeFileSync(
      join(root, "config.ledgerlib"),
      configuration.replace(
        "@example.com/ledgerlib-transaction-count",
        "./plugins/transaction-count.js",
      ),
    );
    const run = runIn(root, ["plugins"]);
    expect(await run.exit).toBe(0);
    expect(run.stdout()).toBe(listing(join(root, "config.ledgerlib")));
    expect(run.stderr()).toBe("");
  });

  it("refuses a ./ file that leads outside the config file's folder", async () => {
    mkdirSync(join(root, "books/config"), { recursive: true });
    const inner = join(root, "books/config/config.ledgerlib");
    writeFileSync(inner, "#ledgerlib plugin import ./../../outside.js\n");
    const run = runIn(root, ["plugins", "--config", inner]);
    expect(await run.exit).toBe(1);
    expect(run.stderr()).toBe(
      `${inner}: error: Line 1: The import "./../../outside.js" is not a file this config may load. Write ./ and then a path inside the config file's folder, with no empty, "." or ".." part and no backslash, "%" or ":", ending in .js, .mjs or .cjs.\n`,
    );
  });
});

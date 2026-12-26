import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, describe, expect, it } from "vitest";

// These tests run the built server, so they need `pnpm build` first, as `pnpm check` runs it. The
// plugin is the command-line tool's probe, which reads the built-in plugins' keys through the API
// the host hands its factory; its project holds no ledgerlib package, as beside a server installed
// elsewhere.
const bin = resolve(import.meta.dirname, "../dist/bin.js");
const probe = resolve(import.meta.dirname, "../../cli/fixtures/copy-probe-plugin");
const probePackage = "@example.com/ledgerlib-copy-probe";
const coreVersion = (
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../core/package.json"), "utf8")) as {
    version: string;
  }
).version;

const journal = [
  "2024-01-02 Opening",
  "    Assets:Bank:Checking  100.00 USD",
  "    Equity:Opening",
  "",
  "2024-01-03 Example shop",
  "    Expenses:Food  12.00 USD",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A folder of journals whose config file imports `specifier`, with the probe installed as a package. */
function makeFolder(
  specifier: string,
  peerDependencies?: Readonly<Record<string, string>>,
): string {
  const root = mkdtempSync(join(tmpdir(), "ledgerlib-mcp-factory-"));
  roots.push(root);
  const installed = join(root, "node_modules", probePackage);
  mkdirSync(installed, { recursive: true });
  cpSync(probe, installed, { recursive: true });
  if (peerDependencies !== undefined) {
    const manifestPath = join(installed, "package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    writeFileSync(
      manifestPath,
      JSON.stringify({
        ...manifest,
        peerDependencies,
        peerDependenciesMeta: Object.fromEntries(
          Object.keys(peerDependencies).map((name) => [name, { optional: true }]),
        ),
      }),
    );
  }
  writeFileSync(join(root, "config.ledgerlib"), `#ledgerlib plugin import ${specifier}\n`);
  writeFileSync(join(root, "books.journal"), journal);
  return root;
}

function messageLine(message: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`;
}

/** Starts the server on `root`, initialises it, and gives its answer to one validate call. */
function validateOver(root: string): Promise<unknown> {
  return new Promise((done, fail) => {
    const server = spawn(
      process.execPath,
      [bin, root, "--config", join(root, "config.ledgerlib")],
      {
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stderr = "";
    server.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    server.on("exit", (code) => {
      fail(new Error(`The server exited with ${String(code)}: ${stderr}`));
    });
    createInterface({ input: server.stdout }).on("line", (line) => {
      const message = JSON.parse(line) as { id?: number; result?: unknown };
      if (message.id === 1) {
        server.stdin.write(messageLine({ method: "notifications/initialized" }));
        server.stdin.write(
          messageLine({
            id: 2,
            method: "tools/call",
            params: {
              name: "validate",
              arguments: { journals: [{ name: "books", address: "books.journal" }] },
            },
          }),
        );
      } else if (message.id === 2) {
        server.removeAllListeners("exit");
        server.kill();
        done(message.result);
      }
    });
    server.stdin.write(
      messageLine({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "plugin-factory-test", version: "0.0.0" },
        },
      }),
    );
  });
}

describe("the built MCP server with a plugin factory on an import line", () => {
  it("loads the factory's plugin from a project with no ledgerlib package, and it reads the server's keys", async () => {
    const result = (await validateOver(makeFolder(probePackage))) as {
      structuredContent: { diagnostics: readonly { code?: string; message?: string }[] };
    };
    expect(
      result.structuredContent.diagnostics.filter(({ code }) => code === "copy-probe/result"),
    ).toEqual([
      expect.objectContaining({
        message: "service key ok; column key ok; columnsOf ok; view instanceof ok",
      }),
    ]);
  });

  it("refuses, before it starts, a package whose range for the core excludes the server's version", () => {
    const range = `>${coreVersion}`;
    const root = makeFolder(probePackage, { "@ledgerlib/core": range });
    const run = spawnSync(
      process.execPath,
      [bin, root, "--config", join(root, "config.ledgerlib")],
      {
        encoding: "utf8",
        input: "",
      },
    );
    expect(run.stderr).toBe(
      `${join(root, "config.ledgerlib")}: error: Line 1: The package "${probePackage}" is made for @ledgerlib/core ${JSON.stringify(range)}, and this ledgerlib is ${coreVersion}, outside that range. Install a version of the package made for ${coreVersion}, or a ledgerlib its range includes.\n`,
    );
    expect(run.status).toBe(1);
  });

  it("refuses, before it starts, a file whose default export is not a factory", () => {
    const root = makeFolder("./plain.mjs");
    writeFileSync(join(root, "plain.mjs"), 'export default { name: "plain" };\n');
    const run = spawnSync(
      process.execPath,
      [bin, root, "--config", join(root, "config.ledgerlib")],
      {
        encoding: "utf8",
        input: "",
      },
    );
    expect(run.stderr).toContain(
      'Line 1: The import "./plain.mjs" does not export a plugin factory as its default.',
    );
    expect(run.status).toBe(1);
  });
});

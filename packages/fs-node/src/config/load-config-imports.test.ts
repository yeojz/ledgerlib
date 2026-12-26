import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeConfigIo } from "../create-node-config-io.js";
import { ConfigError, loadConfig, loadNamedConfig, loadNamedConfigFile } from "./load-config.js";

let sandbox: string;
let project: string;
let ran: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-load-imports-"));
  project = join(sandbox, "books");
  mkdirSync(project);
  ran = join(sandbox, "ran.log");
  // A plugin that leaves a mark when its module runs, so a test sees whether it was imported.
  writeFileSync(
    join(project, "ok.mjs"),
    `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(ran)}, "ran\\n");\nexport default (ledgerlib) => ledgerlib.definePlugin({ name: "ok" });\n`,
  );
  writeFileSync(join(sandbox, "outside.mjs"), "export default {};\n");
  symlinkSync(join(sandbox, "outside.mjs"), join(project, "link.mjs"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

async function issuesOf(config: string): Promise<readonly string[]> {
  writeFileSync(join(project, "config.ledgerlib"), config);
  try {
    await loadConfig(undefined, project, createNodeConfigIo());
  } catch (error) {
    if (error instanceof ConfigError) {
      return error.issues.map(({ message }) => message);
    }
    throw error;
  }
  return [];
}

const importOk = "#ledgerlib plugin import ./ok.mjs\n";

describe("loadConfig before any import", () => {
  it.each([
    ["an import that leads outside the folder", "#ledgerlib plugin import ./link.mjs\n"],
    ["an import of a file that is not there", "#ledgerlib plugin import ./missing.mjs\n"],
    ["a disable line that names no built-in", "#ledgerlib plugin disable nope\n"],
    ["options of a journal-only plugin", "#ledgerlib option prices from []\n"],
    ["a rule of no plugin a built-in or the core declares", "#ledgerlib rule accounts/nope off\n"],
    ["a set line with a mistake", "#ledgerlib set mcp timeout 0\n"],
    ["a line a config does not read", "#ledgerlib nope\n"],
  ])("imports nothing when the config has %s", async (_label, line) => {
    const issues = await issuesOf(importOk + line);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.startsWith("Line 2: "))).toBe(true);
    expect(existsSync(ran)).toBe(false);
  });

  it("imports nothing at the MCP server's start, which names its file", async () => {
    const path = join(project, "config.ledgerlib");
    writeFileSync(path, `${importOk}#ledgerlib plugin import ./link.mjs\n`);
    await expect(loadNamedConfig(path, sandbox, createNodeConfigIo())).rejects.toThrow(ConfigError);
    expect(existsSync(ran)).toBe(false);
  });

  it("reports every issue found before the imports in one refusal, in line order", async () => {
    expect(
      await issuesOf(
        [
          "#ledgerlib plugin import ./link.mjs",
          "#ledgerlib plugin disable pricez",
          "#ledgerlib set mcp timeout 0",
          "#ledgerlib rule accounts/nope off",
          "",
        ].join("\n"),
      ),
    ).toEqual([
      expect.stringMatching(/^Line 1: The import "\.\/link\.mjs" leads outside the folder/u),
      expect.stringMatching(/^Line 2: There is no built-in plugin "pricez" to disable\./u),
      expect.stringMatching(/^Line 3: The MCP server's setting "timeout"/u),
      expect.stringMatching(/^Line 4: There is no rule "accounts\/nope"/u),
    ]);
  });

  it("imports the plugin once every check passes", async () => {
    expect(await issuesOf(importOk)).toEqual([]);
    expect(existsSync(ran)).toBe(true);
  });

  it("keeps a config file reached by a link to the link's own folder", async () => {
    const elsewhere = join(sandbox, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(project, "config.ledgerlib"), importOk);
    symlinkSync(join(project, "config.ledgerlib"), join(elsewhere, "c.ledgerlib"));
    await expect(
      loadNamedConfig(join(elsewhere, "c.ledgerlib"), sandbox, createNodeConfigIo()),
    ).rejects.toThrow(/Cannot find the file "\.\/ok\.mjs" in the folder that holds/u);
    writeFileSync(
      join(elsewhere, "ok.mjs"),
      'export default (ledgerlib) => ledgerlib.definePlugin({ name: "ok" });\n',
    );
    const loaded = await loadNamedConfig(
      join(elsewhere, "c.ledgerlib"),
      sandbox,
      createNodeConfigIo(),
    );
    expect(loaded.config.plugins.at(-1)?.name).toBe("ok");
    expect(existsSync(ran)).toBe(false);
  });

  it.each([
    [
      "a package that is not installed",
      "#ledgerlib plugin import @example.com/no-such-package\n",
      /^Line 2: Cannot find the package "@example\.com\/no-such-package"\./u,
    ],
    [
      "a subpath its package does not export",
      "#ledgerlib plugin import withexp/nope.js\n",
      /^Line 2: The package "withexp\/nope\.js" has no entry point that can be loaded\./u,
    ],
  ])("resolves %s before any import runs, without running it", async (_label, line, message) => {
    const installed = join(project, "node_modules", "withexp");
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, "package.json"),
      JSON.stringify({
        name: "withexp",
        version: "1.0.0",
        type: "module",
        exports: { ".": "./index.js" },
      }),
    );
    writeFileSync(
      join(installed, "index.js"),
      `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(ran)}, "pkg\\n");\nexport default {};\n`,
    );
    const issues = await issuesOf(importOk + line);
    expect(issues).toEqual([expect.stringMatching(message)]);
    expect(existsSync(ran)).toBe(false);
  });

  it("shows the whole first round when the MCP server reads its settings, ./ files included", () => {
    const path = join(project, "config.ledgerlib");
    writeFileSync(
      path,
      `${importOk}#ledgerlib rule accounts/nope off\n#ledgerlib plugin import ./link.mjs\n`,
    );
    let issues: readonly string[] = [];
    try {
      loadNamedConfigFile(path, sandbox, createNodeConfigIo());
    } catch (error) {
      if (!(error instanceof ConfigError)) {
        throw error;
      }
      issues = error.issues.map(({ message }) => message);
    }
    expect(issues).toEqual([
      expect.stringMatching(/^Line 2: There is no rule "accounts\/nope"/u),
      expect.stringMatching(/^Line 3: The import "\.\/link\.mjs" leads outside the folder/u),
    ]);
    expect(existsSync(ran)).toBe(false);
  });
});

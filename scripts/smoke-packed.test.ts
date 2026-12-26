/*
 * The smoke test's own reading of what it installs: which entries a manifest exports, which maps
 * a package may not hold, how a failed or misplaced import is reported, and what a tools/list
 * answer must hold. The full run packs and installs every package, so it runs as
 * `pnpm smoke:packed` in the release workflows rather than here.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  cliIssues,
  entrySpecifiers,
  failureReport,
  loadEntries,
  loadIssues,
  mapIssues,
  smokeOptions,
  SmokeFailure,
  SmokeUsage,
  tarballFileName,
  tarballIssues,
  toolIssues,
  toolNamesOf,
} from "./smoke-packed.ts";

const made: string[] = [];
afterAll(() => {
  for (const path of made) {
    rmSync(path, { recursive: true, force: true });
  }
});

function filesOf(entries: Readonly<Record<string, string>>): Map<string, () => string> {
  return new Map(Object.entries(entries).map(([path, text]) => [path, () => text]));
}

/** A project with one installed package that exports a file it holds and one it lacks. */
function project(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-smoke-test-")));
  made.splice(made.length, 0, folder);
  const installed = join(folder, "node_modules", "@example", "widgets");
  mkdirSync(join(installed, "dist"), { recursive: true });
  writeFileSync(join(folder, "package.json"), '{ "private": true, "type": "module" }\n');
  writeFileSync(
    join(installed, "package.json"),
    JSON.stringify({
      name: "@example/widgets",
      type: "module",
      exports: { ".": "./dist/index.js", "./missing": "./dist/missing.js" },
    }),
  );
  writeFileSync(join(installed, "dist", "index.js"), "export const widget = 1;\n");
  return folder;
}

describe("entrySpecifiers", () => {
  it("names one specifier for each subpath of the exports", () => {
    expect(
      entrySpecifiers({
        name: "@example/widgets",
        exports: {
          ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
          "./columns": { types: "./dist/columns.d.ts", default: "./dist/columns.js" },
        },
      }),
    ).toEqual(["@example/widgets", "@example/widgets/columns"]);
  });

  it("names the package alone when its exports are one file or one set of conditions", () => {
    expect(entrySpecifiers({ name: "@example/widgets", exports: "./dist/index.js" })).toEqual([
      "@example/widgets",
    ]);
    expect(
      entrySpecifiers({ name: "@example/widgets", exports: { default: "./dist/index.js" } }),
    ).toEqual(["@example/widgets"]);
  });

  it("names nothing for a program, which exports nothing", () => {
    expect(entrySpecifiers({ name: "@example/tool", bin: { tool: "./dist/bin.js" } })).toEqual([]);
  });

  it("refuses a subpath pattern, which names no one entry to import", () => {
    expect(() =>
      entrySpecifiers({ name: "@example/widgets", exports: { "./parts/*": "./dist/parts/*.js" } }),
    ).toThrow(
      new SmokeFailure(
        'The export "./parts/*" of @example/widgets is a pattern, which names no one entry to import.',
      ),
    );
  });
});

describe("mapIssues", () => {
  it("refuses a declaration map, which the packages do not publish", () => {
    expect(
      mapIssues(
        "@example/widgets",
        filesOf({
          "dist/index.d.ts": "",
          "dist/index.d.ts.map": '{"sources":["../src/index.ts"]}',
        }),
      ),
    ).toEqual([
      "@example/widgets holds the declaration map dist/index.d.ts.map, which is not published.",
    ]);
  });

  it("accepts a source map that embeds its sources or names a file the package holds", () => {
    expect(
      mapIssues(
        "@example/widgets",
        filesOf({
          "dist/index.js": "",
          "dist/index.js.map": '{"sources":["../src/index.ts"],"sourcesContent":["export {};"]}',
          "dist/chunk.js": "",
          "dist/chunk.js.map": '{"sourceRoot":"","sources":["../lib/chunk.js"]}',
          "lib/chunk.js": "",
        }),
      ),
    ).toEqual([]);
  });

  it("refuses a source map naming a source it neither embeds nor holds", () => {
    expect(
      mapIssues(
        "@example/widgets",
        filesOf({
          "dist/index.js.map":
            '{"sources":["../src/index.ts","../src/parts.ts"],"sourcesContent":["export {};",null]}',
        }),
      ),
    ).toEqual([
      "@example/widgets holds dist/index.js.map, whose source ../src/parts.ts is neither embedded nor packed.",
    ]);
  });

  it("refuses a .map file that is no source map", () => {
    expect(mapIssues("@example/widgets", filesOf({ "dist/index.js.map": "[]" }))).toEqual([
      "@example/widgets holds dist/index.js.map, which is no source map.",
    ]);
  });
});

describe("loading the entries", () => {
  it("imports each entry in the project, and reports one whose file is missing", () => {
    const folder = project();
    const loads = loadEntries(folder, ["@example/widgets", "@example/widgets/missing"]);
    expect(loads[0]).toEqual({
      specifier: "@example/widgets",
      url: pathToFileURL(join(folder, "node_modules/@example/widgets/dist/index.js")).href,
      exported: 1,
    });
    const issues = loadIssues(folder, loads);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^Importing @example\/widgets\/missing failed: Cannot find module /u);
  });

  it("refuses an entry found outside the installed project, as a workspace link would be", () => {
    expect(
      loadIssues("/project", [
        {
          specifier: "@example/widgets",
          url: "file:///workspace/packages/widgets/dist/index.js",
          exported: 1,
        },
      ]),
    ).toEqual([
      "@example/widgets resolved to file:///workspace/packages/widgets/dist/index.js, outside the installed project.",
    ]);
  });
});

describe("toolNamesOf", () => {
  it("reads the names from a tools/list result", () => {
    expect(
      toolNamesOf({
        jsonrpc: "2.0",
        id: 2,
        result: { tools: [{ name: "validate" }, { name: "balance" }] },
      }),
    ).toEqual(["validate", "balance"]);
  });

  it("refuses an answer with no list of tools, or a tool with no name", () => {
    expect(() => toolNamesOf({ jsonrpc: "2.0", id: 2, error: { code: -32601 } })).toThrow(
      new SmokeFailure(
        'The server answered tools/list with {"jsonrpc":"2.0","id":2,"error":{"code":-32601}}.',
      ),
    );
    expect(() => toolNamesOf({ result: { tools: [{ title: "Validate" }] } })).toThrow(
      new SmokeFailure('The server listed a tool with no name: {"title":"Validate"}.'),
    );
  });
});

describe("cliIssues", () => {
  it("passes a command whose installed output is the workspace build's", () => {
    expect(cliIssues(["--version"], "ledgerlib 1.2.0\n", "ledgerlib 1.2.0\n")).toEqual([]);
  });

  it("reports a command whose installed output differs from the workspace build's", () => {
    expect(
      cliIssues(
        ["balance", "household.journal"],
        "  950.00 USD  Assets:Bank:Checking\n",
        "  1000.00 USD  Assets:Bank:Checking\n",
      ),
    ).toEqual([
      "The installed ledgerlib balance household.journal printed\n  950.00 USD  Assets:Bank:Checking\n\nwhere the workspace's build printed\n  1000.00 USD  Assets:Bank:Checking\n",
    ]);
  });
});

describe("toolIssues", () => {
  it("passes an installed server that lists the workspace build's tools in its order", () => {
    expect(toolIssues(["validate", "balance"], ["validate", "balance"])).toEqual([]);
  });

  it.each([
    [["validate"], ["validate", "balance"]],
    [
      ["balance", "validate"],
      ["validate", "balance"],
    ],
    [
      ["validate", "register"],
      ["validate", "balance"],
    ],
  ])("reports an installed server listing %j where the build lists %j", (installed, built) => {
    expect(toolIssues(installed, built)).toEqual([
      `The installed ledgerlib-mcp listed ${installed.length} tools (${installed.join(", ")}), where the workspace's build lists ${built.length} (${built.join(", ")}).`,
    ]);
  });

  it("reports an installed server that lists no tools, even when the build lists none", () => {
    expect(toolIssues([], [])).toEqual([
      "The installed ledgerlib-mcp listed 0 tools (), where the workspace's build lists 0 ().",
    ]);
  });
});

describe("failureReport", () => {
  it("passes when no check found an issue", () => {
    expect(failureReport([])).toBeUndefined();
  });

  it("fails with every issue a check found, the CLI's and the MCP server's alike", () => {
    const issues = [
      ...cliIssues(["--version"], "ledgerlib 1.2.1\n", "ledgerlib 1.2.0\n"),
      ...toolIssues(["validate"], ["validate", "balance"]),
    ];
    expect(failureReport(issues)).toBe(
      [
        "The packed packages failed the smoke test:",
        "- The installed ledgerlib --version printed",
        "ledgerlib 1.2.1",
        "",
        "where the workspace's build printed",
        "ledgerlib 1.2.0",
        "",
        "- The installed ledgerlib-mcp listed 1 tools (validate), where the workspace's build lists 2 (validate, balance).",
        "",
      ].join("\n"),
    );
  });
});

describe("smokeOptions", () => {
  it("packs the workspace's packages when given no argument", () => {
    expect(smokeOptions([], "/work")).toEqual({ tarballs: undefined });
  });

  it("takes packed tarballs from a folder, resolved from the folder the command was run in", () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-smoke-options-")));
    made.splice(made.length, 0, folder);
    mkdirSync(join(folder, "packed"));
    expect(smokeOptions(["--tarballs", "packed"], folder)).toEqual({
      tarballs: join(folder, "packed"),
    });
    expect(smokeOptions(["--tarballs", join(folder, "packed")], "/work")).toEqual({
      tarballs: join(folder, "packed"),
    });
  });

  it("refuses a folder that is not there", () => {
    expect(() => smokeOptions(["--tarballs", "missing"], "/work")).toThrow(
      new SmokeFailure("There is no folder /work/missing to take the packed tarballs from."),
    );
  });

  it.each([[["--tarballs"]], [["--tarball", "packed"]], [["--tarballs", "a", "b"]]])(
    "refuses %j as a usage error",
    (argv) => {
      expect(() => smokeOptions(argv, "/work")).toThrow(
        new SmokeUsage("Usage: node scripts/smoke-packed.ts [--tarballs <folder>]"),
      );
    },
  );
});

describe("the script's arguments", () => {
  const script = join(import.meta.dirname, "smoke-packed.ts");

  function runScript(args: readonly string[], initCwd: string) {
    const ran = spawnSync(process.execPath, [script, ...args], {
      cwd: join(import.meta.dirname, ".."),
      env: { PATH: process.env["PATH"] ?? "", INIT_CWD: initCwd },
      encoding: "utf8",
    });
    return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
  }

  it("reports a usage error alone, before it builds anything", () => {
    expect(runScript(["--tarball", "packed"], tmpdir())).toEqual({
      status: 2,
      stdout: "",
      stderr: "Usage: node scripts/smoke-packed.ts [--tarballs <folder>]\n",
    });
  });

  it("refuses a folder that is not there, resolved from INIT_CWD, before it builds anything", () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-smoke-init-")));
    made.splice(made.length, 0, folder);
    expect(runScript(["--tarballs", "packed"], folder)).toEqual({
      status: 1,
      stdout: "",
      stderr: `The packed packages failed the smoke test: There is no folder ${join(folder, "packed")} to take the packed tarballs from.\n`,
    });
  });
});

describe("tarballFileName", () => {
  it("names a tarball as a pack does, the scope's @ dropped and its slash a hyphen", () => {
    expect(tarballFileName("@example/widgets", "1.2.0")).toBe("example-widgets-1.2.0.tgz");
    expect(tarballFileName("widgets", "1.2.0")).toBe("widgets-1.2.0.tgz");
  });
});

describe("tarballIssues", () => {
  const expected = new Map([
    ["@example/core 1.2.0", "example-core-1.2.0.tgz"],
    ["@example/tool 1.2.0", "example-tool-1.2.0.tgz"],
  ]);

  it("passes a folder holding one tarball for each package and nothing else", () => {
    expect(tarballIssues(expected, ["example-tool-1.2.0.tgz", "example-core-1.2.0.tgz"])).toEqual(
      [],
    );
  });

  it("reports a package with no tarball, and a file that is no package's", () => {
    expect(
      tarballIssues(expected, ["example-core-1.1.0.tgz", "example-tool-1.2.0.tgz", "notes.txt"]),
    ).toEqual([
      "The folder holds no example-core-1.2.0.tgz for @example/core 1.2.0.",
      "The folder holds example-core-1.1.0.tgz, which is no package of the workspace's.",
      "The folder holds notes.txt, which is no package of the workspace's.",
    ]);
  });
});

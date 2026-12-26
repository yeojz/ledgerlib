import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  allowedImports,
  buildConstants,
  commitOf,
  entriesOf,
  importIssues,
  internalEntries,
  isPackageSpecifier,
} from "./bundle-package.ts";

const root = join(import.meta.dirname, "..");

function manifestOf(folder: string): unknown {
  return JSON.parse(readFileSync(join(root, "packages", folder, "package.json"), "utf8"));
}

describe("entriesOf", () => {
  it("takes each export's source file and gives it the name its built file has", () => {
    expect(entriesOf(manifestOf("core"))).toEqual({
      index: "src/index.ts",
      columns: "src/columns.ts",
    });
    expect(entriesOf(manifestOf("orchestrator"))).toEqual({
      index: "src/index.ts",
      internal: "src/internal.ts",
    });
    expect(entriesOf(manifestOf("store"))).toEqual({
      index: "src/index.ts",
      contract: "src/contract.ts",
    });
  });

  it("adds each bin and the files the package loads by path or on demand", () => {
    expect(entriesOf(manifestOf("cli"))).toEqual({ bin: "src/bin.ts", main: "src/main.ts" });
    expect(entriesOf(manifestOf("mcp"))).toEqual({
      bin: "src/bin.ts",
      "orchestrator-thread": "src/orchestrator-thread.ts",
    });
  });

  it("refuses an export whose built file is not its source file's", () => {
    expect(() =>
      entriesOf({
        name: "@example.com/odd",
        exports: { ".": { "@ledgerlib/source": "./src/index.ts", default: "./dist/main.js" } },
      }),
    ).toThrow(
      'The export "." of @example.com/odd builds ./src/index.ts, so its default is ./dist/index.js, not ./dist/main.js.',
    );
  });

  it("refuses an export with no source file, which it could not build", () => {
    expect(() =>
      entriesOf({ name: "@example.com/odd", exports: { ".": { default: "./dist/index.js" } } }),
    ).toThrow('The export "." of @example.com/odd names no "@ledgerlib/source" file to build.');
  });

  it("refuses a bin outside dist", () => {
    expect(() => entriesOf({ name: "@example.com/odd", bin: { odd: "./src/bin.ts" } })).toThrow(
      'The bin "odd" of @example.com/odd is ./src/bin.ts, not a file of ./dist.',
    );
  });

  it("names only packages that exist as having internal entries", () => {
    for (const name of Object.keys(internalEntries)) {
      expect(name.startsWith("@ledgerlib/")).toBe(true);
      expect(existsSync(join(root, "packages", name.slice("@ledgerlib/".length)))).toBe(true);
    }
  });
});

describe("isPackageSpecifier", () => {
  it("is true of an installed package's name, with or without a scope or subpath", () => {
    for (const specifier of [
      "zod",
      "@ledgerlib/core",
      "@ledgerlib/core/columns",
      "@modelcontextprotocol/server/stdio",
    ]) {
      expect({ specifier, external: isPackageSpecifier(specifier) }).toEqual({
        specifier,
        external: true,
      });
    }
  });

  it("is false of the package's own files and of the bundler's own modules", () => {
    for (const specifier of [
      "./tables/views.js",
      "../index.js",
      "/root/src/index.ts",
      "C:\\src\\index.ts",
      "\0rolldown/runtime.js",
      "",
    ]) {
      expect({ specifier, external: isPackageSpecifier(specifier) }).toEqual({
        specifier,
        external: false,
      });
    }
  });
});

/** A chunk of a bundle, with the imports rolldown reports for it. */
function chunk(
  fileName: string,
  imports: readonly string[],
  dynamicImports: readonly string[] = [],
) {
  return { fileName, imports, dynamicImports };
}

describe("importIssues", () => {
  it("holds each data package to the packages it may import, and its own chunks", () => {
    expect(allowedImports).toEqual({
      "@ledgerlib/core": [],
      "@ledgerlib/plugins": ["@ledgerlib/core", "@ledgerlib/core/columns"],
      "@ledgerlib/orchestrator": [
        "@ledgerlib/core",
        "@ledgerlib/core/columns",
        "@ledgerlib/plugins",
        "@ledgerlib/plugins/internal",
        "@ledgerlib/store",
        "semver",
      ],
      "@ledgerlib/store": [],
    });
    const own = chunk("chunk-a.js", []);
    expect(importIssues("@ledgerlib/core", [chunk("index.js", ["chunk-a.js"]), own])).toEqual([]);
    expect(
      importIssues("@ledgerlib/plugins", [
        chunk("index.js", ["chunk-a.js", "@ledgerlib/core", "@ledgerlib/core/columns"]),
        own,
      ]),
    ).toEqual([]);
    expect(
      importIssues("@ledgerlib/orchestrator", [
        chunk("index.js", ["@ledgerlib/core", "@ledgerlib/core/columns", "@ledgerlib/plugins"]),
        chunk("internal.js", ["@ledgerlib/plugins/internal"]),
      ]),
    ).toEqual([]);
  });

  it("refuses the core any other package, ledgerlib's own included", () => {
    expect(importIssues("@ledgerlib/core", [chunk("index.js", ["@ledgerlib/plugins"])])).toEqual([
      "index.js imports @ledgerlib/plugins, which @ledgerlib/core may not: it imports nothing outside itself.",
    ]);
  });

  it("refuses the plugins anything but the core, in any of their chunks", () => {
    expect(
      importIssues("@ledgerlib/plugins", [
        chunk("index.js", ["chunk-a.js", "@ledgerlib/core"]),
        chunk("chunk-a.js", ["@ledgerlib/orchestrator"]),
      ]),
    ).toEqual([
      "chunk-a.js imports @ledgerlib/orchestrator, which @ledgerlib/plugins may not: it may import only @ledgerlib/core and @ledgerlib/core/columns.",
    ]);
  });

  it("refuses the orchestrator a Node.js package of ledgerlib's, a built-in or any other, static or dynamic", () => {
    expect(
      importIssues("@ledgerlib/orchestrator", [
        chunk("index.js", ["chunk-a.js"]),
        chunk("chunk-a.js", ["@ledgerlib/fs-node", "node:fs"], ["zod", "@ledgerlib/mcp"]),
      ]),
    ).toEqual(
      ["@ledgerlib/fs-node", "node:fs", "zod", "@ledgerlib/mcp"].map(
        (specifier) =>
          `chunk-a.js imports ${specifier}, which @ledgerlib/orchestrator may not: it may import only @ledgerlib/core, @ledgerlib/core/columns, @ledgerlib/plugins, @ledgerlib/plugins/internal, @ledgerlib/store and semver.`,
      ),
    );
  });

  it("refuses the store any other package, the core included", () => {
    expect(importIssues("@ledgerlib/store", [chunk("index.js", ["@ledgerlib/core"])])).toEqual([
      "index.js imports @ledgerlib/core, which @ledgerlib/store may not: it imports nothing outside itself.",
    ]);
  });

  it("refuses the orchestrator the store's contract, which only a store's tests run", () => {
    expect(
      importIssues("@ledgerlib/orchestrator", [chunk("index.js", ["@ledgerlib/store/contract"])]),
    ).toEqual([
      "index.js imports @ledgerlib/store/contract, which @ledgerlib/orchestrator may not: it may import only @ledgerlib/core, @ledgerlib/core/columns, @ledgerlib/plugins, @ledgerlib/plugins/internal, @ledgerlib/store and semver.",
    ]);
  });

  it("lets a Node.js package import what it depends on", () => {
    expect(importIssues("@ledgerlib/mcp", [chunk("bin.js", ["node:fs", "zod"])])).toEqual([]);
  });
});

// The built packages, as `pnpm build` leaves them, which `pnpm check` runs before the tests.
describe("commitOf", () => {
  const made: string[] = [];
  /** A new empty folder outside any git checkout, removed once the tests are done. */
  function outsideAnyCheckout(): string {
    const folder = mkdtempSync(join(tmpdir(), "ledgerlib-no-git-"));
    made.splice(made.length, 0, folder);
    return folder;
  }
  afterAll(() => {
    for (const folder of made) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("names the commit a checkout is at", () => {
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout;
    expect(commitOf(root)).toBe(head.trim());
  });

  it("says unknown for a folder outside any git checkout, so the build identity stays valid", () => {
    expect(commitOf(outsideAnyCheckout())).toBe("unknown");
  });

  it("reads the folder's own checkout even when git's variables name another, as in a hook", () => {
    const gitDir = spawnSync("git", ["rev-parse", "--absolute-git-dir"], {
      cwd: root,
      encoding: "utf8",
    }).stdout.trim();
    vi.stubEnv("GIT_DIR", gitDir);
    vi.stubEnv("GIT_WORK_TREE", root);
    try {
      expect(commitOf(outsideAnyCheckout())).toBe("unknown");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("buildConstants", () => {
  it("gives every bundle the package's version and the commit it is built from, as literals", () => {
    expect(buildConstants("0.1.0", "3f2a1b9c")).toEqual({
      LEDGERLIB_BUILD_VERSION: '"0.1.0"',
      LEDGERLIB_BUILD_COMMIT: '"3f2a1b9c"',
    });
  });
});

describe("the built packages", () => {
  const folders = ["core", "plugins", "orchestrator", "store", "fs-node", "cli", "mcp"];

  it("tell an MCP client the version their package.json holds, as the server's own", () => {
    const { version } = manifestOf("mcp") as { readonly version: string };
    const journals = mkdtempSync(join(tmpdir(), "ledgerlib-server-"));
    try {
      const initialize = {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test-client", version: "0.0.0" },
        },
      };
      const run = spawnSync(
        process.execPath,
        [join(root, "packages", "mcp", "dist", "bin.js"), journals],
        { encoding: "utf8", input: `${JSON.stringify(initialize)}\n`, timeout: 20_000 },
      );
      const answers = run.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as { id?: number; result?: { serverInfo?: unknown } });
      expect(answers.find((answer) => answer.id === 1)?.result?.serverInfo).toEqual({
        name: "ledgerlib",
        version,
      });
    } finally {
      rmSync(journals, { recursive: true, force: true });
    }
  });

  it.each([
    ["cli", "bin.js"],
    ["mcp", "bin.js"],
  ])(
    "print the version their package.json holds, then the build of this checkout's commit, when %s is asked for it",
    (folder, bin) => {
      const { version } = manifestOf(folder) as { readonly version: string };
      const run = spawnSync(
        process.execPath,
        [join(root, "packages", folder, "dist", bin), "--version"],
        {
          encoding: "utf8",
        },
      );
      // pnpm check builds before it tests; a build made before the last commit names that one.
      expect(
        { status: run.status, stdout: run.stdout, stderr: run.stderr },
        "a build older than HEAD names an earlier commit; run pnpm build",
      ).toEqual({
        status: 0,
        stdout: `${version}\nbuild ${version}+${commitOf(root)}\n`,
        stderr: "",
      });
    },
  );

  it("hold one file per entry point and the chunks they share, with no file per module", () => {
    for (const folder of folders) {
      const dist = join(root, "packages", folder, "dist");
      const scripts = readdirSync(dist, { recursive: true, encoding: "utf8" }).filter((file) =>
        file.endsWith(".js"),
      );
      const entries = Object.keys(entriesOf(manifestOf(folder))).map((name) => `${name}.js`);
      expect({
        folder,
        entries: scripts.filter((file) => !file.startsWith("chunk-")).toSorted(),
      }).toEqual({ folder, entries: entries.toSorted() });
    }
  });

  it("define the core's JournalTables in one file, which both of its entry points import", () => {
    const dist = join(root, "packages/core/dist");
    const defining = readdirSync(dist)
      .filter((file) => file.endsWith(".js"))
      .filter((file) =>
        /\b(?:class JournalTables\b|JournalTables = class\b)/u.test(
          readFileSync(join(dist, file), "utf8"),
        ),
      );
    expect(defining).toHaveLength(1);
    const [shared] = defining;
    for (const entry of ["index.js", "columns.js"]) {
      expect(readFileSync(join(dist, entry), "utf8")).toContain(`from "./${shared ?? ""}"`);
    }
  });
});

describe("each entry point's source map", () => {
  it("names the TypeScript sources the entry was built from, or the entry only re-exports", () => {
    for (const folder of ["core", "plugins", "orchestrator", "store", "fs-node", "cli", "mcp"]) {
      const dist = join(root, "packages", folder, "dist");
      for (const name of Object.keys(entriesOf(manifestOf(folder)))) {
        const mapPath = join(dist, `${name}.js.map`);
        if (!existsSync(mapPath)) {
          // An entry with no code of its own, such as `export { a } from "./chunk.js"`, has no map.
          const lines = readFileSync(join(dist, `${name}.js`), "utf8")
            .trim()
            .split("\n");
          expect({
            folder,
            name,
            lines: lines.filter(
              (line) => !/^export \{.*\} from "\.\/chunk-[\w-]+\.js";$/u.test(line),
            ),
          }).toEqual({ folder, name, lines: [] });
          continue;
        }
        const map = JSON.parse(readFileSync(mapPath, "utf8")) as { sources: readonly string[] };
        expect(map.sources.length).toBeGreaterThan(0);
        expect({
          folder,
          name,
          outside: map.sources.filter((source) => !/^\.\.\/src\/.+\.ts$/u.test(source)),
        }).toEqual({ folder, name, outside: [] });
      }
    }
  });
});

describe("each package's bundle", () => {
  it("holds only the package's own code, every other package left an import", () => {
    for (const folder of ["core", "plugins", "orchestrator", "store", "fs-node", "cli", "mcp"]) {
      const dist = join(root, "packages", folder, "dist");
      const files = readdirSync(dist, { encoding: "utf8" });
      const maps = files.filter((file) => file.endsWith(".js.map"));
      expect(maps.length).toBeGreaterThan(0);
      for (const map of maps) {
        const { sources } = JSON.parse(readFileSync(join(dist, map), "utf8")) as {
          sources: readonly string[];
        };
        // A bundled copy of another package would show as ../../core/src/..., or a path through
        // node_modules; the package's own sources are ../src/....
        expect({
          folder,
          map,
          foreign: sources.filter((source) => !/^\.\.\/src\/.+\.ts$/u.test(source)),
        }).toEqual({ folder, map, foreign: [] });
      }
      // Every script is mapped but an entry that only re-exports its chunks.
      for (const script of files.filter((file) => file.endsWith(".js"))) {
        if (!files.includes(`${script}.map`)) {
          expect(readFileSync(join(dist, script), "utf8")).toMatch(
            /^(?:export \{[^}]*\} from "\.\/chunk-[\w-]+\.js";\n?)+$/u,
          );
        }
      }
    }
  });
});

// A copy of the orchestrator's sources, built by the script as `pnpm build` runs it, from the copy's folder.
describe("bundling a package", () => {
  const copies: string[] = [];
  const script = join(root, "scripts/bundle-package.ts");

  afterAll(() => {
    for (const copy of copies) {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  function copyOf(name: string, { withDist = true }: { withDist?: boolean } = {}): string {
    const copy = mkdtempSync(join(tmpdir(), "ledgerlib-bundle-"));
    copies.push(copy);
    cpSync(join(root, "tsconfig.base.json"), join(copy, "tsconfig.base.json"));
    const folder = join(copy, "packages", name);
    mkdirSync(withDist ? join(folder, "dist") : folder, { recursive: true });
    for (const file of ["package.json", "tsconfig.build.json"]) {
      cpSync(join(root, "packages", name, file), join(folder, file));
    }
    cpSync(join(root, "packages", name, "src"), join(folder, "src"), { recursive: true });
    return folder;
  }

  function bundle(folder: string) {
    return spawnSync(process.execPath, [script], { cwd: folder, encoding: "utf8" });
  }

  it("writes each entry point, then removes what an earlier build left and no source declares", () => {
    const folder = copyOf("orchestrator");
    mkdirSync(join(folder, "dist/write"));
    writeFileSync(join(folder, "dist/write/plans.js"), "export {};\n");
    writeFileSync(join(folder, "dist/write/plans.js.map"), "{}\n");
    writeFileSync(join(folder, "dist/index.js"), "export {};\n");
    writeFileSync(join(folder, "dist/index.d.ts"), "export {};\n");
    writeFileSync(join(folder, "dist/write/plans.d.ts"), "export {};\n");
    // A declaration whose source was deleted, as tsc leaves it.
    writeFileSync(join(folder, "dist/write/gone.d.ts"), "export {};\n");
    writeFileSync(join(folder, "dist/write/gone.d.ts.map"), "{}\n");
    const run = bundle(folder);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    for (const removed of [
      "write/plans.js",
      "write/plans.js.map",
      "write/gone.d.ts",
      "write/gone.d.ts.map",
    ]) {
      expect({ removed, there: existsSync(join(folder, "dist", removed)) }).toEqual({
        removed,
        there: false,
      });
    }
    for (const kept of ["index.d.ts", "write/plans.d.ts", "index.js", "index.js.map"]) {
      expect({ kept, there: existsSync(join(folder, "dist", kept)) }).toEqual({
        kept,
        there: true,
      });
    }
    expect(readFileSync(join(folder, "dist/index.js"), "utf8")).toContain("createOrchestrator");
  });

  it("says what to run first when the package has no dist folder, and fails", () => {
    const folder = copyOf("orchestrator", { withDist: false });
    const run = bundle(folder);
    expect(run.stderr).toBe(
      "There is no dist folder to bundle into. Run tsc -p tsconfig.build.json --emitDeclarationOnly first, as the package's build script does.\n",
    );
    expect(run.status).toBe(1);
  });

  it.each([
    ["core", "@ledgerlib/plugins", "it imports nothing outside itself."],
    [
      "plugins",
      "@ledgerlib/orchestrator",
      "it may import only @ledgerlib/core and @ledgerlib/core/columns.",
    ],
    [
      "orchestrator",
      "@ledgerlib/fs-node",
      "it may import only @ledgerlib/core, @ledgerlib/core/columns, @ledgerlib/plugins, @ledgerlib/plugins/internal, @ledgerlib/store and semver.",
    ],
    ["store", "@ledgerlib/core", "it imports nothing outside itself."],
  ])("fails, naming the import, when the %s would import %s", (name, specifier, rule) => {
    const folder = copyOf(name);
    appendFileSync(join(folder, "src/index.ts"), `\nimport "${specifier}";\n`);
    const run = bundle(folder);
    expect(run.stderr).toContain(
      `index.js imports ${specifier}, which @ledgerlib/${name} may not: ${rule}`,
    );
    expect(run.status).toBe(1);
  });

  it("fails, naming the import, when the orchestrator would import a Node.js built-in", () => {
    const folder = copyOf("orchestrator");
    appendFileSync(join(folder, "src/index.ts"), '\nexport { readFileSync } from "node:fs";\n');
    const run = bundle(folder);
    expect(run.stderr).toContain(
      "index.js imports node:fs, which @ledgerlib/orchestrator may not: it may import only @ledgerlib/core, @ledgerlib/core/columns, @ledgerlib/plugins, @ledgerlib/plugins/internal, @ledgerlib/store and semver.",
    );
    expect(run.status).toBe(1);
  });
});

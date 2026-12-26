import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// These tests run the built tool, so they need `pnpm build` first, as `pnpm check` runs it.
const bin = resolve(import.meta.dirname, "../dist/bin.js");
const packages = resolve(import.meta.dirname, "../..");
const fixture = resolve(import.meta.dirname, "../fixtures/copy-probe-plugin");
const probePackage = "@example.com/ledgerlib-copy-probe";
// The version the core is built as, read from its manifest, which a release rewrites.
const coreVersion = (
  JSON.parse(readFileSync(join(packages, "core/package.json"), "utf8")) as { version: string }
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

const allOk =
  "books.journal:1:1: warning: service key ok; column key ok; columnsOf ok; view instanceof ok [copy-probe/result]\n";

/**
 * Where a project's `@ledgerlib/core` and `@ledgerlib/plugins` come from. "beside the tool" links
 * the very packages the built tool imports, as an install of the plugin next to the tool gives.
 * "own copies" gives the project copies of its own, as beside a tool installed elsewhere. "none"
 * installs no ledgerlib package at all, as a project that only uses a globally installed tool.
 */
type Layout = "beside the tool" | "own copies" | "none";

const roots: string[] = [];

function makeProject(layout: Layout): string {
  // The tool names the config by the folder it runs in, which the system gives as its real path:
  // on macOS the temporary folder is reached through a link, /var to /private/var.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-plugin-copies-")));
  roots.push(root);
  mkdirSync(join(root, "node_modules/@ledgerlib"), { recursive: true });
  for (const name of layout === "none" ? [] : ["core", "plugins"]) {
    const installed = join(root, "node_modules/@ledgerlib", name);
    if (layout === "beside the tool") {
      symlinkSync(join(packages, name), installed, "dir");
    } else {
      // A copy of the built package, as an install beside a tool installed elsewhere would give.
      mkdirSync(installed);
      cpSync(join(packages, name, "package.json"), join(installed, "package.json"));
      cpSync(join(packages, name, "dist"), join(installed, "dist"), { recursive: true });
    }
  }
  writeFileSync(join(root, "books.journal"), journal);
  return root;
}

/** Installs the probe in `root` as a package, with `peerDependencies` added to its manifest. */
function installProbe(root: string, peerDependencies?: Readonly<Record<string, string>>): void {
  const installed = join(root, "node_modules", probePackage);
  cpSync(fixture, installed, { recursive: true });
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
}

function importing(root: string, specifier: string): void {
  writeFileSync(join(root, "config.ledgerlib"), `#ledgerlib plugin import ${specifier}\n`);
}

function runBalance(root: string) {
  return spawnSync(process.execPath, [bin, "balance", "books.journal"], {
    cwd: root,
    encoding: "utf8",
  });
}

function configError(root: string, message: string): string {
  return `${join(root, "config.ledgerlib")}: error: Line 1: ${message}\n`;
}

/** A plugin module whose top-level code writes `marker`, so a test can tell it never ran. */
const markingPlugin = (marker: string): string =>
  `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran\\n");\nexport default (ledgerlib) => ledgerlib.definePlugin({ name: "payees" });\n`;

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("a plugin factory imported by the built tool", () => {
  it.each<[string, Layout]>([
    ["installed beside the tool", "beside the tool"],
    ["in a project with no ledgerlib package, the tool installed elsewhere", "none"],
    ["in a project with copies of its own of the core and the plugins", "own copies"],
  ])("loads from a package %s, and reads the tool's keys, columns and views", (_name, layout) => {
    const root = makeProject(layout);
    installProbe(root);
    importing(root, probePackage);
    const run = runBalance(root);
    expect(run.stderr).toBe(allOk);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Expenses:Food");
  });

  it("loads from a ./ file beside the config file", () => {
    const root = makeProject("none");
    cpSync(join(fixture, "index.js"), join(root, "copy-probe.mjs"));
    importing(root, "./copy-probe.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe(allOk);
    expect(run.status).toBe(0);
  });

  it("loads a package whose declared range for the core includes the tool's version", () => {
    const root = makeProject("none");
    installProbe(root, { "@ledgerlib/core": coreVersion });
    importing(root, probePackage);
    const run = runBalance(root);
    expect(run.stderr).toBe(allOk);
    expect(run.status).toBe(0);
  });

  it("refuses a package whose declared range for the core excludes the tool's version, naming both", () => {
    const root = makeProject("none");
    const range = `>${coreVersion}`;
    installProbe(root, { "@ledgerlib/core": range });
    importing(root, probePackage);
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        `The package "${probePackage}" is made for @ledgerlib/core ${JSON.stringify(range)}, and this ledgerlib is ${coreVersion}, outside that range. Install a version of the package made for ${coreVersion}, or a ledgerlib its range includes.`,
      ),
    );
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
  });

  it("refuses a package installed under an alias whose range excludes the tool's version, before its code runs", () => {
    const root = makeProject("none");
    const range = `>${coreVersion}`;
    // Installed as `"payees": "npm:@example.com/ledgerlib-copy-probe@1"` would be: the folder is
    // named for the alias, and the manifest keeps the package's own name.
    const installed = join(root, "node_modules/payees");
    mkdirSync(installed, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(fixture, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
    writeFileSync(
      join(installed, "package.json"),
      JSON.stringify({
        ...manifest,
        peerDependencies: { "@ledgerlib/core": range },
        peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
      }),
    );
    const marker = join(root, "ran.txt");
    writeFileSync(
      join(installed, "index.js"),
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran\\n");\nexport default (ledgerlib) => ledgerlib.definePlugin({ name: "payees" });\n`,
    );
    importing(root, "payees");
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        `The package "payees" is made for @ledgerlib/core ${JSON.stringify(range)}, and this ledgerlib is ${coreVersion}, outside that range. Install a version of the package made for ${coreVersion}, or a ledgerlib its range includes.`,
      ),
    );
    expect(run.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses the package the config file sits in, imported by its own name, when its range excludes the tool's version", () => {
    const root = makeProject("none");
    const range = `>${coreVersion}`;
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        name: "payees",
        type: "module",
        exports: "./index.js",
        peerDependencies: { "@ledgerlib/core": range },
        peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
      }),
    );
    const marker = join(root, "ran.txt");
    writeFileSync(join(root, "index.js"), markingPlugin(marker));
    importing(root, "payees");
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        `The package "payees" is made for @ledgerlib/core ${JSON.stringify(range)}, and this ledgerlib is ${coreVersion}, outside that range. Install a version of the package made for ${coreVersion}, or a ledgerlib its range includes.`,
      ),
    );
    expect(run.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });

  it.each([
    [
      "starts with a byte order mark and names a range that excludes the tool's version",
      (manifest: string) => `\uFEFF${manifest}`,
      (range: string) =>
        `The package "payees" is made for @ledgerlib/core ${JSON.stringify(range)}, and this ledgerlib is ${coreVersion}, outside that range. Install a version of the package made for ${coreVersion}, or a ledgerlib its range includes.`,
    ],
    [
      "is not JSON",
      () => "{ not json",
      () =>
        'The package "payees" has a package.json that is not valid JSON, so it is not loaded. Install a version of the package whose package.json can be read.',
    ],
  ])("refuses a package whose package.json %s, before its code runs", (_name, write, refusal) => {
    const root = makeProject("none");
    const range = `>${coreVersion}`;
    const installed = join(root, "node_modules/payees");
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, "package.json"),
      write(
        JSON.stringify({
          name: "payees",
          type: "module",
          exports: "./index.js",
          peerDependencies: { "@ledgerlib/core": range },
          peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
        }),
      ),
    );
    const marker = join(root, "ran.txt");
    writeFileSync(join(installed, "index.js"), markingPlugin(marker));
    importing(root, "payees");
    const run = runBalance(root);
    expect(run.stderr).toBe(configError(root, refusal(range)));
    expect(run.status).toBe(1);
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses a default export that is not a function, showing the factory form", () => {
    const root = makeProject("none");
    writeFileSync(join(root, "plain.mjs"), 'export default { name: "plain" };\n');
    importing(root, "./plain.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        'The import "./plain.mjs" does not export a plugin factory as its default. Its default export must be a function that takes the ledgerlib API and returns the plugin, as in: export default (ledgerlib) => ledgerlib.definePlugin({ name: "my-plugin" }).',
      ),
    );
    expect(run.status).toBe(1);
  });

  it("refuses an async factory that rejects, and the rejection reaches nothing else", () => {
    const root = makeProject("none");
    writeFileSync(
      join(root, "async.mjs"),
      'export default async () => {\n  throw new Error("engine detail");\n};\n',
    );
    importing(root, "./async.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        'The plugin factory that the import "./async.mjs" exports returned a promise. A factory returns the plugin itself, at once, so it cannot be async.',
      ),
    );
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
  });

  it.each([
    [
      "an async then that rejects",
      'export default () => ({\n  async then() {\n    throw new Error("engine detail");\n  },\n});\n',
      "returned a promise. A factory returns the plugin itself, at once, so it cannot be async.",
    ],
    [
      "thenables 2 deep before a then that rejects",
      'const t = (n) => ({\n  then() {\n    return n === 0 ? Promise.reject(new Error("engine detail")) : t(n - 1);\n  },\n});\nexport default () => t(2);\n',
      "returned a promise. A factory returns the plugin itself, at once, so it cannot be async.",
    ],
    [
      "a then and a prototype that throws when it is asked for",
      'export default () =>\n  new Proxy(\n    {},\n    {\n      get(target, key) {\n        return key === "then" ? function () {} : undefined;\n      },\n      getPrototypeOf() {\n        throw new Error("engine detail");\n      },\n    },\n  );\n',
      "returned a promise. A factory returns the plugin itself, at once, so it cannot be async.",
    ],
    [
      "a promise whose species throws when it is made",
      'class P extends Promise {\n  static get [Symbol.species]() {\n    return function (executor) {\n      executor(() => {}, () => {});\n      throw new Error("engine detail");\n    };\n  }\n}\nexport default () => P.resolve(1);\n',
      "returned a promise. A factory returns the plugin itself, at once, so it cannot be async.",
    ],
    [
      "a rejected promise whose then is not a function",
      'export default () =>\n  Object.defineProperty(Promise.reject(new Error("plugin failed")), "then", { value: null });\n',
      "returned a promise. A factory returns the plugin itself, at once, so it cannot be async.",
    ],
    [
      "a then that throws when it is read",
      'export default () => ({\n  get then() {\n    throw new Error("engine detail");\n  },\n});\n',
      "returned a value that fails when it is read. It must return what ledgerlib.definePlugin gives.",
    ],
    [
      "a name that throws when it is read",
      'export default () => ({\n  get name() {\n    throw new Error("engine detail");\n  },\n});\n',
      "returned a value that fails when it is read. It must return what ledgerlib.definePlugin gives.",
    ],
  ])(
    "refuses a factory whose value has %s, and prints only the import line's error",
    (_name, source, refusal) => {
      const root = makeProject("none");
      writeFileSync(join(root, "odd.mjs"), source);
      importing(root, "./odd.mjs");
      const run = runBalance(root);
      expect(run.stderr).toBe(
        configError(root, `The plugin factory that the import "./odd.mjs" exports ${refusal}`),
      );
      expect(run.status).toBe(1);
      expect(run.stdout).toBe("");
    },
  );

  it("keeps a plugin's own members, so its hooks see them through this", () => {
    const root = makeProject("none");
    writeFileSync(
      join(root, "extra.mjs"),
      [
        "export default (ledgerlib) =>",
        "  ledgerlib.definePlugin({",
        '    name: "extra",',
        '    extra: "seen through this",',
        '    rules: { result: { description: "What the hook saw.", severity: "warning" } },',
        "    validate(context) {",
        "      const [first] = context.tables.transactions;",
        '      context.diagnose("result", first, String(this.extra));',
        "    },",
        "  });",
        "",
      ].join("\n"),
    );
    importing(root, "./extra.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe("books.journal:1:1: warning: seen through this [extra/result]\n");
    expect(run.status).toBe(0);
  });

  it("loads a plugin with an own __proto__ key without taking it as the plugin's prototype", () => {
    const root = makeProject("none");
    writeFileSync(
      join(root, "protoish.mjs"),
      [
        "export default (ledgerlib) => {",
        '  const plugin = { ...ledgerlib.definePlugin({ name: "protoish" }) };',
        "  let reads = 0;",
        "  const inherited = {",
        "    get load() {",
        "      reads += 1;",
        "      if (reads > 1) {",
        '        throw new Error("engine detail");',
        "      }",
        "      return undefined;",
        "    },",
        "  };",
        '  Object.defineProperty(plugin, "__proto__", {',
        "    value: inherited,",
        "    enumerable: true,",
        "    writable: true,",
        "    configurable: true,",
        "  });",
        "  return plugin;",
        "};",
        "",
      ].join("\n"),
    );
    importing(root, "./protoish.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Expenses:Food");
  });

  it("loads a plugin whose name getter fails after its first read, reading it once", () => {
    const root = makeProject("none");
    writeFileSync(
      join(root, "flaky.mjs"),
      [
        "let reads = 0;",
        "export default () => ({",
        "  requires: [],",
        "  directives: {},",
        "  rules: {},",
        "  reports: {},",
        "  get name() {",
        "    reads += 1;",
        "    if (reads > 1) {",
        '      throw new Error("engine detail");',
        "    }",
        '    return "flaky";',
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    importing(root, "./flaky.mjs");
    const run = runBalance(root);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Expenses:Food");
  });

  it("refuses the plugin a factory made with its own copy of the core, naming the version", () => {
    const root = makeProject("own copies");
    const installed = join(root, "node_modules", probePackage);
    mkdirSync(installed, { recursive: true });
    cpSync(join(fixture, "package.json"), join(installed, "package.json"));
    writeFileSync(
      join(installed, "index.js"),
      [
        'import { definePlugin } from "@ledgerlib/core";',
        "",
        'export default () => definePlugin({ name: "copy-probe" });',
        "",
      ].join("\n"),
    );
    importing(root, probePackage);
    const run = runBalance(root);
    expect(run.stderr).toBe(
      configError(
        root,
        `Two copies of @ledgerlib/core ${coreVersion} are loaded, and the plugin "copy-probe" made by one reached the other. A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.`,
      ),
    );
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
  });
});

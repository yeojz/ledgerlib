import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkImports,
  dataPackages,
  dependencyFindingsOf,
  importFindingsOf,
  tsconfigChainOf,
  tsconfigFindingsOf,
} from "./import-checks.ts";

const refusedSpecifiers = (text: string): readonly string[] =>
  importFindingsOf(text).map(({ specifier }) => specifier);

// Each form is its own case, so a check that stops reading one of them fails by name.
describe("the import check", () => {
  it.each([
    ["a named import of a node: module", 'import { readFileSync } from "node:fs";', "node:fs"],
    ["a default import of a bare built-in", 'import fs from "fs";', "fs"],
    ["a built-in's subpath", 'import { readFile } from "fs/promises";', "fs/promises"],
    [
      "a node: built-in's subpath",
      'import { readFile } from "node:fs/promises";',
      "node:fs/promises",
    ],
    ["a type-only import", 'import type { Stats } from "node:fs";', "node:fs"],
    ["an import for its side effects", 'import "node:process";', "node:process"],
    ["a named re-export", 'export { join } from "node:path";', "node:path"],
    ["a re-export of everything", 'export * from "path";', "path"],
    ["a dynamic import", 'export const fs = await import("node:fs");', "node:fs"],
    ["a require", 'const fs = require("fs");\nexport { fs };', "fs"],
    [
      "an import of fs-node",
      'import { loadConfig } from "@ledgerlib/fs-node";',
      "@ledgerlib/fs-node",
    ],
    [
      "an import of an fs-node subpath",
      'import x from "@ledgerlib/fs-node/config";',
      "@ledgerlib/fs-node/config",
    ],
    [
      "an import split over lines",
      'import {\n  readFileSync,\n  writeFileSync,\n} from\n  "node:fs";',
      "node:fs",
    ],
  ])("refuses %s", (_form, text, specifier) => {
    expect(refusedSpecifiers(text)).toEqual([specifier]);
  });

  it("gives the line of each refused import", () => {
    const text = 'import { parse } from "@ledgerlib/core";\n\nimport fs from "node:fs";\n';
    expect(importFindingsOf(text)).toEqual([
      { line: 3, specifier: "node:fs", rule: "node-built-in" },
    ]);
  });

  it("names fs-node's rule apart from a built-in's", () => {
    expect(importFindingsOf('import { loadConfig } from "@ledgerlib/fs-node";')).toEqual([
      { line: 1, specifier: "@ledgerlib/fs-node", rule: "fs-node" },
    ]);
  });

  it("accepts workspace packages, relative files and names that only look like a built-in", () => {
    const text = [
      'import { parse } from "@ledgerlib/core";',
      'import { balanceQuery } from "@ledgerlib/plugins";',
      'import { helper } from "./helper.js";',
      'import { other } from "@ledgerlib/fs-node-example";',
      'import { pathOf } from "path-example";',
      'import { fsLike } from "@example.com/fs";',
    ].join("\n");
    expect(refusedSpecifiers(text)).toEqual([]);
  });

  it("reads no specifier out of a comment or a string that is not an import", () => {
    const text = [
      '// import { readFileSync } from "node:fs";',
      '/* const fs = require("fs"); */',
      'export const one = 1 /* require("fs") */;',
      // Two strings on two lines are two statements, so the first one's words precede the second.
      'export const two = "taken from"',
      '"node:fs";',
      'export const advice = "Read it with node:fs, or import from @ledgerlib/fs-node.";',
    ].join("\n");
    expect(refusedSpecifiers(text)).toEqual([]);
  });
});

describe("the import check's reference directives and relative specifiers", () => {
  // A file of the core at packages/core/src/a/b.ts, so a specifier can be judged against its package.
  const location = { file: "/repo/packages/core/src/a/b.ts", packageRoot: "/repo/packages/core" };

  it("refuses a triple-slash reference to ambient types, which a comment would otherwise hide", () => {
    const text = '/// <reference types="node" />\nexport const home = process.env;\n';
    expect(importFindingsOf(text)).toEqual([
      { line: 1, specifier: "node", rule: "reference-types" },
    ]);
  });

  it.each([
    ["after another attribute", '/// <reference resolution-mode="import" types="node" />'],
    ["after preserve", '/// <reference preserve="true" types="node" />'],
    ["after a comment on the same line", '/* x */ /// <reference types="node" />'],
  ])("refuses a types reference %s", (_form, directive) => {
    expect(importFindingsOf(`${directive}\nexport const home = process.env;\n`)).toEqual([
      { line: 1, specifier: "node", rule: "reference-types" },
    ]);
  });

  it("refuses a triple-slash reference to a host library, and accepts a language one", () => {
    expect(importFindingsOf('/// <reference lib="dom" />\n')).toEqual([
      { line: 1, specifier: "dom", rule: "reference-lib" },
    ]);
    expect(importFindingsOf('/// <reference lib="es2024" />\n')).toEqual([]);
  });

  it("refuses a relative specifier or reference path that leaves its package", () => {
    const text = [
      'export { loadConfig } from "../../../fs-node/dist/index.js";',
      '/// <reference path="../../../fs-node/src/types.d.ts" />',
    ].join("\n");
    expect(importFindingsOf(text, location)).toEqual([
      { line: 1, specifier: "../../../fs-node/dist/index.js", rule: "outside-package" },
      { line: 2, specifier: "../../../fs-node/src/types.d.ts", rule: "outside-package" },
    ]);
  });

  it("refuses an absolute or file: specifier", () => {
    const text = 'import a from "/etc/journal.js";\nimport b from "file:///etc/journal.js";\n';
    expect(importFindingsOf(text, location).map(({ rule }) => rule)).toEqual([
      "outside-package",
      "outside-package",
    ]);
  });

  it("accepts a relative specifier that stays inside its package", () => {
    const text = 'import { a } from "../c.js";\nimport { b } from "../../package.json";\n';
    expect(importFindingsOf(text, location)).toEqual([]);
  });
});

describe("the dependency check", () => {
  it.each(["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"])(
    "refuses fs-node in %s",
    (field) => {
      expect(dependencyFindingsOf({ [field]: { "@ledgerlib/fs-node": "workspace:*" } })).toEqual([
        { field, dependency: "@ledgerlib/fs-node" },
      ]);
    },
  );

  it("refuses fs-node bundled, under either spelling of the field", () => {
    expect(dependencyFindingsOf({ bundledDependencies: ["@ledgerlib/fs-node"] })).toEqual([
      { field: "bundledDependencies", dependency: "@ledgerlib/fs-node" },
    ]);
    expect(dependencyFindingsOf({ bundleDependencies: ["@ledgerlib/fs-node"] })).toEqual([
      { field: "bundleDependencies", dependency: "@ledgerlib/fs-node" },
    ]);
  });

  it("refuses fs-node under another name, through an npm: alias", () => {
    expect(
      dependencyFindingsOf({ dependencies: { "example-store": "npm:@ledgerlib/fs-node@0.0.0" } }),
    ).toEqual([
      { field: "dependencies", dependency: "example-store (npm:@ledgerlib/fs-node@0.0.0)" },
    ]);
  });

  it.each([
    ["a workspace: alias", "workspace:@ledgerlib/fs-node@*"],
    ["a link: path", "link:../fs-node"],
    ["a file: path", "file:../fs-node"],
    ["a portal: path", "portal:../../packages/fs-node"],
  ])("refuses a version given as %s", (_form, version) => {
    expect(dependencyFindingsOf({ dependencies: { "example-store": version } })).toEqual([
      { field: "dependencies", dependency: `example-store (${version})` },
    ]);
  });

  it("accepts a file: path that stays inside the package", () => {
    expect(
      dependencyFindingsOf({ dependencies: { "example-vendor": "file:./vendor/example" } }),
    ).toEqual([]);
  });

  it("refuses every workspace package other than the data packages", () => {
    expect(
      dependencyFindingsOf({
        dependencies: { "@ledgerlib/cli": "workspace:*" },
        devDependencies: { "@ledgerlib/mcp": "workspace:*" },
      }),
    ).toEqual([
      { field: "dependencies", dependency: "@ledgerlib/cli" },
      { field: "devDependencies", dependency: "@ledgerlib/mcp" },
    ]);
  });

  it("accepts the core and the plugins", () => {
    expect(
      dependencyFindingsOf({
        dependencies: { "@ledgerlib/core": "workspace:*", "@ledgerlib/plugins": "workspace:*" },
      }),
    ).toEqual([]);
  });
});

describe("the build types check", () => {
  const base = { compilerOptions: { lib: ["ES2024"] } };

  it("accepts a build with no ambient types and the base's language-only lib", () => {
    expect(tsconfigFindingsOf({ compilerOptions: { types: [] } }, base)).toEqual([]);
  });

  it("refuses Node.js types", () => {
    expect(tsconfigFindingsOf({ compilerOptions: { types: ["node"] } }, base)).toEqual([
      'types must be [], so no host global compiles; it is ["node"]',
    ]);
  });

  it("refuses a build that leaves types unset, which loads every @types package", () => {
    expect(tsconfigFindingsOf({ compilerOptions: {} }, base)).toEqual([
      "types must be [], so no host global compiles; it is unset",
    ]);
  });

  it("refuses a lib left unset, because the compiler's default holds DOM", () => {
    expect(tsconfigFindingsOf({ compilerOptions: { types: [] } }, {})).toEqual([
      "lib must be set to a language-only list, because the compiler's default holds DOM; it is unset",
    ]);
  });

  it("reads lib from the nearest config of the whole extends chain", () => {
    const middle = { compilerOptions: {} };
    const top = { compilerOptions: { lib: ["ES2024", "DOM"] } };
    expect(tsconfigFindingsOf({ compilerOptions: { types: [] } }, middle, top)).toEqual([
      'lib must hold no host library; it holds "DOM"',
    ]);
  });

  it("refuses ambient types named in files or include, and type roots", () => {
    expect(
      tsconfigFindingsOf(
        {
          compilerOptions: { types: [], typeRoots: ["./types"] },
          files: ["src/index.ts", "../../node_modules/@types/node/index.d.ts"],
          include: ["src", "../../node_modules/@types/node"],
        },
        base,
      ),
    ).toEqual([
      'files must name no ambient types; it names "../../node_modules/@types/node/index.d.ts"',
      'include must name no ambient types; it names "../../node_modules/@types/node"',
      'typeRoots must be unset, so no ambient types load; it is ["./types"]',
    ]);
  });

  it("refuses a DOM lib, in the build or in the base it extends", () => {
    expect(
      tsconfigFindingsOf({ compilerOptions: { types: [], lib: ["ES2024", "DOM"] } }, base),
    ).toEqual(['lib must hold no host library; it holds "DOM"']);
    expect(
      tsconfigFindingsOf(
        { compilerOptions: { types: [] } },
        { compilerOptions: { lib: ["ES2024", "dom.iterable"] } },
      ),
    ).toEqual(['lib must hold no host library; it holds "dom.iterable"']);
  });
});

// Planted packages, so the walk is shown to find what it should and never passes vacuously.
describe("the check over packages", () => {
  const root = join(import.meta.dirname, "fixtures/imports");

  it("reports each planted mistake by package and file, and skips tests", async () => {
    const report = await checkImports({ root, packages: ["core", "plugins", "orchestrator"] });
    expect(report).toEqual([
      "packages/core/src/nested/reads-a-file.ts:1: node-built-in: node:fs",
      'packages/core/tsconfig.build.json: lib must hold no host library; it holds "DOM"',
      "packages/plugins/src/ambient.d.ts:1: reference-types: node",
      "packages/plugins/src/loads-config.ts:1: fs-node: @ledgerlib/fs-node",
      "packages/orchestrator/src/escapes.ts:1: outside-package: ../../../fs-node/dist/index.js",
      "packages/orchestrator/package.json: dependencies: @ledgerlib/fs-node",
      'packages/orchestrator/tsconfig.build.json: types must be [], so no host global compiles; it is ["node"]',
    ]);
  });

  it("checks exactly the core, the plugins, the orchestrator and the store", () => {
    expect(dataPackages).toEqual(["core", "plugins", "orchestrator", "store"]);
  });

  it("finds nothing in the core, the plugins, the orchestrator and the store", async () => {
    const report = await checkImports({
      root: join(import.meta.dirname, ".."),
      packages: dataPackages,
    });
    expect(report).toEqual([]);
  });

  it("refuses an extends it cannot follow to a file in the repository", () => {
    const { findings } = tsconfigChainOf(join(root, "extends-a-package.json"));
    expect(findings).toEqual([
      'extends must name a file in this repository, so its whole chain is read; it names "@example.com/tsconfig"',
    ]);
  });

  it("refuses a package that has no source folder rather than passing it", async () => {
    await expect(checkImports({ root, packages: ["missing"] })).rejects.toThrow(
      "packages/missing/src does not exist, so it cannot be checked",
    );
  });
});

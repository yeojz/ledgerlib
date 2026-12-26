import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { declaredCoreRange, packageNameOf } from "./declared-core-range.js";

let sandbox: string;
let project: string;
let configPath: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-core-range-"));
  project = join(sandbox, "books");
  mkdirSync(project);
  configPath = join(project, "config.ledgerlib");
  writeFileSync(configPath, "");
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

/** A package at `folder`, its entry point `dist/index.js`, with `manifest` as its package.json. */
function installed(folder: string, manifest: Record<string, unknown>): void {
  mkdirSync(join(folder, "dist"), { recursive: true });
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({ main: "dist/index.js", ...manifest }),
  );
  writeFileSync(join(folder, "dist/index.js"), "export default () => undefined;\n");
}

/**
 * The range read for `name` beside the entry Node.js resolves it to from the config file, as the
 * import check reads it: the range, undefined for none, or "unreadable" for a manifest it cannot read.
 */
function rangeOf(name: string): string | undefined {
  const read = declaredCoreRange(name, configPath, createRequire(configPath).resolve(name));
  switch (read.kind) {
    case "range":
      return read.range;
    case "unreadable":
      return "unreadable";
    case "none":
      return undefined;
  }
}

const payees = (peerDependencies: unknown): Record<string, unknown> => ({
  name: "@example.com/payees",
  peerDependencies,
  peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
});

describe("packageNameOf", () => {
  it.each([
    ["@example.com/payees", "@example.com/payees"],
    ["@example.com/payees/plugin", "@example.com/payees"],
    ["payees", "payees"],
    ["payees/plugin", "payees"],
  ])("names %s's package %s", (specifier, name) => {
    expect(packageNameOf(specifier)).toBe(name);
  });
});

describe("declaredCoreRange", () => {
  it("reads the range the package names for the core among its peer dependencies", () => {
    installed(
      join(project, "node_modules/@example.com/payees"),
      payees({ "@ledgerlib/core": "^0.1.0" }),
    );
    expect(rangeOf("@example.com/payees")).toBe("^0.1.0");
  });

  it("reads the manifest of a package installed under an alias, whatever name it gives itself", () => {
    installed(join(project, "node_modules/payees"), payees({ "@ledgerlib/core": "^9.0.0" }));
    expect(rangeOf("payees")).toBe("^9.0.0");
  });

  it("reads an aliased package through the link a package manager puts in its place", () => {
    const store = join(sandbox, "store/@example.com/payees");
    installed(store, payees({ "@ledgerlib/core": "^9.0.0" }));
    mkdirSync(join(project, "node_modules"));
    symlinkSync(store, join(project, "node_modules/payees"), "dir");
    expect(rangeOf("payees")).toBe("^9.0.0");
  });

  it("reads the package's own manifest, not one nested in a folder of it", () => {
    const folder = join(project, "node_modules/@example.com/payees");
    installed(folder, payees({ "@ledgerlib/core": "^0.2.0" }));
    writeFileSync(join(folder, "dist/package.json"), JSON.stringify({ type: "module" }));
    expect(rangeOf("@example.com/payees")).toBe("^0.2.0");
  });

  it("reads the package Node.js would load: the nearest node_modules that holds it", () => {
    installed(join(project, "node_modules/payees"), payees({ "@ledgerlib/core": "^0.3.0" }));
    installed(join(sandbox, "node_modules/payees"), payees({ "@ledgerlib/core": "^9.0.0" }));
    expect(rangeOf("payees")).toBe("^0.3.0");
  });

  it.each<[string, Record<string, unknown>]>([
    ["no peer dependencies", { name: "@example.com/payees" }],
    ["peers that leave out the core", payees({ "@example.com/other": "1" })],
    ["a core range that is not text", payees({ "@ledgerlib/core": 1 })],
    ["peer dependencies that are not an object", payees("^0.1.0")],
    [
      "the core only among its dependencies",
      { name: "@example.com/payees", dependencies: { "@ledgerlib/core": "^0.1.0" } },
    ],
  ])("finds no range in a package with %s", (_name, manifest) => {
    installed(join(project, "node_modules/@example.com/payees"), manifest);
    expect(rangeOf("@example.com/payees")).toBeUndefined();
  });

  it("reports a manifest that is not JSON as unreadable, never as naming no range", () => {
    const folder = join(project, "node_modules/@example.com/payees");
    installed(folder, {});
    writeFileSync(join(folder, "package.json"), "{ not json");
    expect(
      declaredCoreRange("@example.com/payees", configPath, join(folder, "dist/index.js")),
    ).toEqual({ kind: "unreadable" });
  });

  it("reads a manifest that starts with a byte order mark, as Node.js does", () => {
    const folder = join(project, "node_modules/payees");
    installed(folder, {});
    writeFileSync(
      join(folder, "package.json"),
      `\uFEFF${JSON.stringify({ main: "dist/index.js", ...payees({ "@ledgerlib/core": "^99.0.0" }) })}`,
    );
    expect(rangeOf("payees")).toBe("^99.0.0");
  });

  // Node.js resolves a package's own name from inside it, before any node_modules, when its
  // manifest names it and has exports.
  it("reads the range of the package the config file sits in when it imports that package by name", () => {
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({
        name: "payees",
        exports: "./index.js",
        peerDependencies: { "@ledgerlib/core": "^99.0.0" },
      }),
    );
    writeFileSync(join(project, "index.js"), "module.exports = 1;\n");
    installed(join(project, "node_modules/payees"), payees({ "@ledgerlib/core": "^0.3.0" }));
    expect(rangeOf("payees")).toBe("^99.0.0");
  });

  it.each<[string, Record<string, unknown>]>([
    ["no exports", {}],
    ["exports that are null", { exports: null }],
  ])(
    "reads node_modules when the package the config file sits in has its name but %s, as Node.js does",
    (_name, exports) => {
      writeFileSync(
        join(project, "package.json"),
        JSON.stringify({
          name: "payees",
          ...exports,
          peerDependencies: { "@ledgerlib/core": "^99.0.0" },
        }),
      );
      writeFileSync(join(project, "index.js"), "module.exports = 1;\n");
      installed(join(project, "node_modules/payees"), payees({ "@ledgerlib/core": "^0.3.0" }));
      expect(rangeOf("payees")).toBe("^0.3.0");
    },
  );

  it("reads node_modules when the package the config file sits in has another name", () => {
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({
        name: "books",
        exports: "./index.js",
        peerDependencies: { "@ledgerlib/core": "^99.0.0" },
      }),
    );
    installed(join(project, "node_modules/payees"), payees({ "@ledgerlib/core": "^0.3.0" }));
    expect(rangeOf("payees")).toBe("^0.3.0");
  });

  // Node.js passes over a nearer node_modules entry it cannot load, so the range is read from the
  // package whose file it does load, never from the folder that merely comes first.
  it("reads the parent's package past an empty folder of that name in a nearer node_modules", () => {
    mkdirSync(join(project, "node_modules/payees"), { recursive: true });
    installed(join(sandbox, "node_modules/payees"), payees({ "@ledgerlib/core": "^9.0.0" }));
    expect(rangeOf("payees")).toBe("^9.0.0");
  });

  it("reads no range when Node.js loads a file of that name from a nearer node_modules", () => {
    mkdirSync(join(project, "node_modules"), { recursive: true });
    writeFileSync(join(project, "node_modules/payees.js"), "module.exports = 1;\n");
    installed(join(sandbox, "node_modules/payees"), payees({ "@ledgerlib/core": "^9.0.0" }));
    expect(rangeOf("payees")).toBeUndefined();
  });

  it("reads the parent's package past a nearer folder with a manifest but no file to load", () => {
    const near = join(project, "node_modules/payees");
    mkdirSync(near, { recursive: true });
    writeFileSync(
      join(near, "package.json"),
      JSON.stringify(payees({ "@ledgerlib/core": "^0.3.0" })),
    );
    installed(join(sandbox, "node_modules/payees"), payees({ "@ledgerlib/core": "^9.0.0" }));
    expect(rangeOf("payees")).toBe("^9.0.0");
  });
});

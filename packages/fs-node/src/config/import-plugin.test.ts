import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importRefusedCode } from "@ledgerlib/orchestrator/internal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importIssue, importPlugin } from "./import-plugin.js";

let sandbox: string;
let project: string;
let configPath: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-import-plugin-"));
  project = join(sandbox, "books");
  mkdirSync(project);
  configPath = join(project, "config.ledgerlib");
  writeFileSync(configPath, "");
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

function plugin(path: string, name: string): void {
  writeFileSync(path, `export default { name: ${JSON.stringify(name)} };\n`);
}

async function refusal(specifier: string): Promise<{ code: unknown; message: unknown }> {
  try {
    await importPlugin(specifier, configPath);
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return { code, message };
  }
  throw new Error("expected a refusal");
}

describe("importPlugin", () => {
  it("imports a file inside the config file's folder", async () => {
    plugin(join(project, "payees.js"), "payees");
    expect(await importPlugin("./payees.js", configPath)).toMatchObject({
      default: { name: "payees" },
    });
  });

  it("imports a file in a folder below it, and a .mjs or .cjs file", async () => {
    mkdirSync(join(project, "plugins"));
    plugin(join(project, "plugins", "tax.mjs"), "tax");
    writeFileSync(join(project, "rates.cjs"), 'module.exports = { name: "rates" };\n');
    expect(await importPlugin("./plugins/tax.mjs", configPath)).toMatchObject({
      default: { name: "tax" },
    });
    expect(await importPlugin("./rates.cjs", configPath)).toMatchObject({
      default: { name: "rates" },
    });
  });

  it("follows a symlink that stays inside the folder", async () => {
    mkdirSync(join(project, "plugins"));
    plugin(join(project, "plugins", "tax.js"), "tax");
    symlinkSync(join(project, "plugins", "tax.js"), join(project, "tax.js"));
    expect(await importPlugin("./tax.js", configPath)).toMatchObject({ default: { name: "tax" } });
  });

  it("refuses a symlink to a file outside the folder", async () => {
    plugin(join(sandbox, "outside.js"), "outside");
    symlinkSync(join(sandbox, "outside.js"), join(project, "tax.js"));
    expect(await refusal("./tax.js")).toEqual({
      code: importRefusedCode,
      message: `The import "./tax.js" leads outside the folder that holds ${configPath}, so it is not loaded. Keep the plugin's file inside that folder, or install it as a package.`,
    });
  });

  it("refuses a path through a symlinked folder that leads outside", async () => {
    mkdirSync(join(sandbox, "elsewhere"));
    plugin(join(sandbox, "elsewhere", "tax.js"), "tax");
    symlinkSync(join(sandbox, "elsewhere"), join(project, "plugins"));
    expect((await refusal("./plugins/tax.js")).message).toContain("leads outside the folder");
  });

  it("refuses a misspelled path that leads outside as outside, naming no file there", async () => {
    mkdirSync(join(sandbox, "elsewhere"));
    plugin(join(sandbox, "elsewhere", "tax.js"), "tax");
    symlinkSync(join(sandbox, "elsewhere"), join(project, "plugins"));
    for (const specifier of ["./plugins/Tax.js", "./Plugins/tax.js", "./Plugins/Tax.js"]) {
      expect(await refusal(specifier)).toEqual({
        code: importRefusedCode,
        message: `The import "${specifier}" leads outside the folder that holds ${configPath}, so it is not loaded. Keep the plugin's file inside that folder, or install it as a package.`,
      });
    }
  });

  it("refuses a misspelled link to a file outside as outside", async () => {
    plugin(join(sandbox, "outside.js"), "outside");
    symlinkSync(join(sandbox, "outside.js"), join(project, "tax.js"));
    expect((await refusal("./Tax.js")).message).toContain("leads outside the folder");
  });

  it("refuses a misspelled folder by its spelling when the file in it is missing", async () => {
    mkdirSync(join(project, "plugins"));
    expect((await refusal("./Plugins/tax.js")).message).toContain(
      "names Plugins, which the folder spells plugins",
    );
  });

  it("refuses a symlink to a file inside the folder that is not JavaScript", async () => {
    writeFileSync(join(project, "notes.txt"), "export default {};\n");
    symlinkSync(join(project, "notes.txt"), join(project, "tax.js"));
    expect(await refusal("./tax.js")).toEqual({
      code: importRefusedCode,
      message:
        'The import "./tax.js" is not a .js, .mjs or .cjs file once its links are followed, so it is not loaded.',
    });
  });

  it("refuses a folder, even one named like a file", async () => {
    mkdirSync(join(project, "tax.js"));
    expect(await refusal("./tax.js")).toEqual({
      code: importRefusedCode,
      message: 'The import "./tax.js" is a folder, not a file. Name the plugin\'s file itself.',
    });
  });

  it("refuses a named pipe, which is not a regular file", async () => {
    execFileSync("mkfifo", [join(project, "pipe.js")]);
    expect(await refusal("./pipe.js")).toEqual({
      code: importRefusedCode,
      message:
        'The import "./pipe.js" is not a regular file, so it is not loaded. Name the plugin\'s file itself.',
    });
  });

  it("refuses a file name that differs only in letter case, on every file system", async () => {
    plugin(join(project, "tax.js"), "tax");
    expect(await refusal("./Tax.js")).toEqual({
      code: importRefusedCode,
      message:
        'The import "./Tax.js" names Tax.js, which the folder spells tax.js, so it is not loaded on any system. Write the name as the folder spells it.',
    });
  });

  it("refuses a folder name that differs only in letter case, on every file system", async () => {
    mkdirSync(join(project, "plugins"));
    plugin(join(project, "plugins", "tax.js"), "tax");
    expect(await refusal("./Plugins/tax.js")).toEqual({
      code: importRefusedCode,
      message:
        'The import "./Plugins/tax.js" names Plugins, which the folder spells plugins, so it is not loaded on any system. Write the name as the folder spells it.',
    });
  });

  it("refuses a file name that differs only by a full case fold, as \u00df and SS do", async () => {
    plugin(join(project, "STRASSE.js"), "street");
    expect(await refusal("./stra\u00dfe.js")).toEqual({
      code: importRefusedCode,
      message:
        'The import "./stra\u00dfe.js" names stra\u00dfe.js, which the folder spells STRASSE.js, so it is not loaded on any system. Write the name as the folder spells it.',
    });
  });

  it("refuses a file name that differs only in Unicode form, on every file system", async () => {
    const composed = "caf\u00e9.js";
    const decomposed = "cafe\u0301.js";
    plugin(join(project, composed), "coffee");
    expect(await refusal(`./${decomposed}`)).toEqual({
      code: importRefusedCode,
      message: `The import "./${decomposed}" names ${decomposed}, which the folder spells ${composed}, so it is not loaded on any system. Write the name as the folder spells it.`,
    });
  });

  it("does not find a file no spelling of whose name is in the folder", async () => {
    plugin(join(project, "tax.js"), "tax");
    expect(await refusal("./rates.js")).toEqual({
      code: importRefusedCode,
      message: `Cannot find the file "./rates.js" in the folder that holds ${configPath}. Check its name, or remove this import line.`,
    });
  });

  it("refuses a specifier the reader would refuse, before touching the file system", async () => {
    plugin(join(sandbox, "outside.js"), "outside");
    for (const specifier of ["./../outside.js", "../outside.js", join(sandbox, "outside.js")]) {
      expect((await refusal(specifier)).code).toBe(importRefusedCode);
    }
    expect((await refusal("./../outside.js")).message).toBe(
      'The import "./../outside.js" is not a file this config may load.',
    );
  });

  it("resolves any other specifier as an installed package from the config file's folder", async () => {
    const packageDirectory = join(project, "node_modules", "@example.com", "ledgerlib-tax");
    mkdirSync(packageDirectory, { recursive: true });
    writeFileSync(
      join(packageDirectory, "package.json"),
      JSON.stringify({
        name: "@example.com/ledgerlib-tax",
        version: "1.0.0",
        type: "module",
        exports: { default: "./index.js" },
      }),
    );
    plugin(join(packageDirectory, "index.js"), "tax");
    expect(await importPlugin("@example.com/ledgerlib-tax", configPath)).toMatchObject({
      default: { name: "tax" },
    });
  });
});

function installTax(peerDependencies: Readonly<Record<string, string>>): void {
  const packageDirectory = join(project, "node_modules", "@example.com", "ledgerlib-tax");
  mkdirSync(packageDirectory, { recursive: true });
  writeFileSync(
    join(packageDirectory, "package.json"),
    JSON.stringify({
      name: "@example.com/ledgerlib-tax",
      version: "1.0.0",
      type: "module",
      exports: { ".": "./index.js", "./plugin": "./index.js" },
      peerDependencies,
      peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
    }),
  );
  // Running this file would throw, so a refusal shows the check read the manifest and ran no code.
  writeFileSync(join(packageDirectory, "index.js"), 'throw new Error("ran");\n');
}

describe("importIssue on an installed package's range for the core", () => {
  it("finds nothing against a package whose range includes the host's version", () => {
    installTax({ "@ledgerlib/core": "^0.3.0" });
    expect(importIssue("@example.com/ledgerlib-tax", configPath, "0.3.2")).toBeUndefined();
  });

  it("refuses a package whose range excludes the host's version, naming both, without running it", () => {
    installTax({ "@ledgerlib/core": "^0.2.0" });
    expect(importIssue("@example.com/ledgerlib-tax/plugin", configPath, "0.3.2")).toBe(
      'The package "@example.com/ledgerlib-tax" is made for @ledgerlib/core "^0.2.0", and this ledgerlib is 0.3.2, outside that range. Install a version of the package made for 0.3.2, or a ledgerlib its range includes.',
    );
  });

  it("refuses a package installed under an alias, whose manifest keeps its own name, without running it", () => {
    const packageDirectory = join(project, "node_modules", "tax");
    mkdirSync(packageDirectory, { recursive: true });
    writeFileSync(
      join(packageDirectory, "package.json"),
      JSON.stringify({
        name: "@example.com/ledgerlib-tax",
        version: "1.0.0",
        type: "module",
        exports: "./index.js",
        peerDependencies: { "@ledgerlib/core": "^0.2.0" },
        peerDependenciesMeta: { "@ledgerlib/core": { optional: true } },
      }),
    );
    writeFileSync(join(packageDirectory, "index.js"), 'throw new Error("ran");\n');
    expect(importIssue("tax", configPath, "0.3.2")).toBe(
      'The package "tax" is made for @ledgerlib/core "^0.2.0", and this ledgerlib is 0.3.2, outside that range. Install a version of the package made for 0.3.2, or a ledgerlib its range includes.',
    );
  });

  it("refuses a package whose package.json is not JSON, without running it", () => {
    installTax({ "@ledgerlib/core": "^0.3.0" });
    writeFileSync(
      join(project, "node_modules", "@example.com", "ledgerlib-tax", "package.json"),
      "{ not json",
    );
    expect(importIssue("@example.com/ledgerlib-tax", configPath, "0.3.2")).toBe(
      'The package "@example.com/ledgerlib-tax" has a package.json that is not valid JSON, so it is not loaded. Install a version of the package whose package.json can be read.',
    );
  });

  it("reads the range of a package.json that starts with a byte order mark", () => {
    installTax({ "@ledgerlib/core": "^0.2.0" });
    const manifestPath = join(
      project,
      "node_modules",
      "@example.com",
      "ledgerlib-tax",
      "package.json",
    );
    writeFileSync(manifestPath, `\uFEFF${readFileSync(manifestPath, "utf8")}`);
    expect(importIssue("@example.com/ledgerlib-tax", configPath, "0.3.2")).toBe(
      'The package "@example.com/ledgerlib-tax" is made for @ledgerlib/core "^0.2.0", and this ledgerlib is 0.3.2, outside that range. Install a version of the package made for 0.3.2, or a ledgerlib its range includes.',
    );
  });

  it("finds nothing against a package that names no range for the core", () => {
    installTax({});
    expect(importIssue("@example.com/ledgerlib-tax", configPath, "0.3.2")).toBeUndefined();
  });

  it("checks no range of a ./ file, which has no manifest of its own", () => {
    plugin(join(project, "payees.mjs"), "payees");
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name: "books", peerDependencies: { "@ledgerlib/core": "^9.0.0" } }),
    );
    expect(importIssue("./payees.mjs", configPath, "0.3.2")).toBeUndefined();
  });
});

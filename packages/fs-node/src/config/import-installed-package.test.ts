import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importInstalledPackage } from "./import-installed-package.js";

let projectDirectory: string;

beforeEach(() => {
  projectDirectory = mkdtempSync(join(tmpdir(), "ledgerlib-import-"));
});

afterEach(() => {
  rmSync(projectDirectory, { recursive: true, force: true });
});

describe("importInstalledPackage", () => {
  it("imports a package installed beside the configuration file", async () => {
    const packageDirectory = join(
      projectDirectory,
      "node_modules",
      "@example.com",
      "ledgerlib-tax",
    );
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
    writeFileSync(join(packageDirectory, "index.js"), 'export default { name: "tax" };\n');

    const namespace = await importInstalledPackage(
      "@example.com/ledgerlib-tax",
      join(projectDirectory, "config.ledgerlib"),
    );

    expect(namespace).toMatchObject({ default: { name: "tax" } });
  });

  it("rejects a package that is not installed", async () => {
    await expect(
      importInstalledPackage(
        "@example.com/ledgerlib-missing",
        join(projectDirectory, "config.ledgerlib"),
      ),
    ).rejects.toThrow();
  });
});

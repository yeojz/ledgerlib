import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeConfigIo } from "./create-node-config-io.js";
import { importPlugin } from "./config/import-plugin.js";

let sandbox: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-node-io-"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe("createNodeConfigIo", () => {
  it("answers true for a file and false for a folder or a missing path", () => {
    const io = createNodeConfigIo();
    writeFileSync(join(sandbox, "config.ledgerlib"), "");
    mkdirSync(join(sandbox, "folder"));
    expect(io.isFile(join(sandbox, "config.ledgerlib"))).toBe(true);
    expect(io.isFile(join(sandbox, "folder"))).toBe(false);
    expect(io.isFile(join(sandbox, "missing.json"))).toBe(false);
  });

  it("reads a file as UTF-8 text", () => {
    writeFileSync(join(sandbox, "note.txt"), "café €");
    expect(createNodeConfigIo().readFile(join(sandbox, "note.txt"))).toBe("café €");
  });

  it("imports plugins with the shared importer of files and packages", () => {
    expect(createNodeConfigIo()).toMatchObject({ builtinsOnly: false, importPlugin });
  });

  it("runs only the built-in plugins in a build that sets the constant for it", async () => {
    vi.stubGlobal("LEDGERLIB_BUILD_BUILTINS_ONLY", true);
    vi.resetModules();
    try {
      const built = await import("./create-node-config-io.js");
      expect(built.createNodeConfigIo().builtinsOnly).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

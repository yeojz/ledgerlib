import { readFileSync, statSync } from "node:fs";
import { coreVersion } from "@ledgerlib/core";
import { builtinsOnly } from "./config/builtins-only.js";
import { importPlugin, importIssue } from "./config/import-plugin.js";
import type { ConfigIo } from "./config/load-config.js";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function createNodeConfigIo(): ConfigIo {
  return {
    builtinsOnly,
    isFile,
    readFile: (path) => readFileSync(path, "utf8"),
    importPlugin,
    checkImport: (specifier, configPath) => importIssue(specifier, configPath, coreVersion),
  };
}

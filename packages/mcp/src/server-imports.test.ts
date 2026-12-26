import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const importSpecifier = /(?:from|import)\s+["']([^"']+)["']/g;

function specifiersOf(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(importSpecifier)].map((match) => match[1] ?? "");
}

function reachableFiles(entry: string): Map<string, string[]> {
  const reached = new Map<string, string[]>();
  const queue = [entry];
  for (const file of queue) {
    if (reached.has(file)) {
      continue;
    }
    const specifiers = specifiersOf(file);
    reached.set(file, specifiers);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) {
        queue.push(resolve(dirname(file), specifier.replace(/\.js$/, ".ts")));
      }
    }
  }
  return reached;
}

describe("server.ts", () => {
  it("imports no node: module, directly or through this package's files, so it runs without Node.js", () => {
    const entry = fileURLToPath(new URL("./server.ts", import.meta.url));
    const reached = reachableFiles(entry);
    expect([...reached.keys()].length).toBeGreaterThan(0);
    const nodeImports = [...reached].flatMap(([file, specifiers]) =>
      specifiers.filter((specifier) => specifier.startsWith("node:")).map((s) => `${file}: ${s}`),
    );
    expect(nodeImports).toEqual([]);
  });
});

describe("bin.ts", () => {
  it("imports neither the MCP SDK nor zod statically, so the worker starts while they load", () => {
    const entry = fileURLToPath(new URL("./bin.ts", import.meta.url));
    const reached = reachableFiles(entry);
    expect(reached.has(fileURLToPath(new URL("./start-server.ts", import.meta.url)))).toBe(true);
    const lateImports = [...reached].flatMap(([file, specifiers]) =>
      specifiers
        .filter(
          (specifier) => specifier.startsWith("@modelcontextprotocol/") || specifier === "zod",
        )
        .map((specifier) => `${file}: ${specifier}`),
    );
    expect(lateImports).toEqual([]);
  });
});

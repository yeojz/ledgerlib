import * as core from "@ledgerlib/core";
import * as columns from "@ledgerlib/core/columns";
import { describe, expect, it } from "vitest";
import * as builtins from "./index.js";
import { ledgerlib } from "./ledgerlib.js";

// What only a program embedding the host needs, which a plugin factory is not handed.
const hostOnly = new Set([
  "ConfigOptionsError",
  "HostConfigError",
  "coreVersion",
  "createHost",
  "defineConfig",
  "readJournalOptions",
]);

/** Whether `value` has the shape `definePlugin` gives, whatever it is named. */
function isPluginObject(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "name") === "string" &&
    Array.isArray(Reflect.get(value, "requires")) &&
    typeof Reflect.get(value, "directives") === "object" &&
    typeof Reflect.get(value, "rules") === "object" &&
    typeof Reflect.get(value, "reports") === "object"
  );
}

function sorted(names: Iterable<string>): string[] {
  return [...names].toSorted();
}

describe("the ledgerlib API a plugin factory takes", () => {
  it("holds every runtime export of @ledgerlib/core but those only a host needs, each the core's own", () => {
    const { plugins: _plugins, version: _version, ...fromCore } = ledgerlib;
    Reflect.deleteProperty(fromCore, "columns");
    expect(sorted(Object.keys(fromCore))).toEqual(
      sorted(Object.keys(core).filter((name) => !hostOnly.has(name))),
    );
    for (const [name, value] of Object.entries(fromCore)) {
      expect(value).toBe(Reflect.get(core, name));
    }
  });

  it("holds the core's version", () => {
    expect(ledgerlib.version).toBe(core.coreVersion);
  });

  it("holds as columns exactly what @ledgerlib/core/columns exports, which its Columns type names", () => {
    const group: unknown = Reflect.get(ledgerlib, "columns");
    expect(group).toEqual({ ...columns });
    expect(Object.isFrozen(group)).toBe(true);
  });

  it("holds every runtime export of @ledgerlib/plugins as plugins, but the built-in plugins and the API", () => {
    // Fourteen built-in plugins are left out, chosen by what they are rather than by their names.
    expect(Object.values(builtins).filter(isPluginObject)).toHaveLength(14);
    const expected = Object.entries(builtins)
      .filter(([, value]) => !isPluginObject(value) && value !== ledgerlib)
      .map(([name]) => name);
    expect(sorted(Object.keys(ledgerlib.plugins))).toEqual(sorted(expected));
    for (const [name, value] of Object.entries(ledgerlib.plugins)) {
      expect(value).toBe(Reflect.get(builtins, name));
    }
  });

  it("cannot be changed by one plugin under another", () => {
    for (const part of [ledgerlib, ledgerlib.plugins]) {
      expect(Object.isFrozen(part)).toBe(true);
    }
  });
});

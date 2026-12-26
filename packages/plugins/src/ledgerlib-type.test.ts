import type * as core from "@ledgerlib/core";
import type { Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import type * as builtins from "./index.js";
import type { api, Ledgerlib } from "./ledgerlib.js";

/** Whether two types are the same, compared as the compiler compares them. */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** What only a program embedding the host needs, which a plugin factory is not handed. */
type HostOnly =
  | "ConfigOptionsError"
  | "HostConfigError"
  | "coreVersion"
  | "createHost"
  | "defineConfig"
  | "readJournalOptions";

/** The names under which @ledgerlib/plugins exports a built-in plugin. */
type BuiltinPluginName = {
  [Name in keyof typeof builtins]: (typeof builtins)[Name] extends Plugin ? Name : never;
}[keyof typeof builtins];

// Each check fails to compile when the type and what it names drift apart, and holds at run time
// only so the test reports.
describe("the Ledgerlib type", () => {
  it("is the API object without its columns, member for member", () => {
    const same: Same<Ledgerlib, Omit<typeof api, "columns">> = true;
    expect(same).toBe(true);
  });

  it("names every runtime export of @ledgerlib/core but those only a host needs", () => {
    const same: Same<
      Exclude<keyof Ledgerlib, "plugins" | "version">,
      Exclude<keyof typeof core, HostOnly>
    > = true;
    expect(same).toBe(true);
  });

  it("names as plugins every runtime export of @ledgerlib/plugins but the built-in plugins and the API", () => {
    const same: Same<
      keyof Ledgerlib["plugins"],
      Exclude<keyof typeof builtins, BuiltinPluginName | "ledgerlib">
    > = true;
    expect(same).toBe(true);
  });
});

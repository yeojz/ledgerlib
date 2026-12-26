import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { builtinConfig, builtinPlugins } from "./builtin-plugins.js";

describe("builtinPlugins", () => {
  it("keys each plugin by the name it declares", () => {
    for (const [name, plugin] of builtinPlugins) {
      expect(plugin.name).toBe(name);
    }
  });

  it("lists the plugins the command-line tool runs, in its order", () => {
    expect([...builtinPlugins.keys()]).toEqual([
      "commodities",
      "accounts",
      "balancing",
      "budget",
      "journal-references",
      "tags",
      "prices",
      "uuid",
      "balance",
      "register",
      "lots",
      "instruments",
      "format",
      "print",
    ]);
  });

  it("composes into a host with every requirement met", () => {
    expect(() => createHost({ plugins: [...builtinPlugins.values()] })).not.toThrow();
  });
});

describe("builtinConfig", () => {
  it("runs every built-in plugin with its defaults when there is no file", () => {
    expect(builtinConfig).toEqual({
      source: { kind: "built-in" },
      config: { plugins: [...builtinPlugins.values()] },
    });
  });
});

const frontmatterCodes = async (name: string): Promise<readonly string[]> => {
  const set = journalSetOf(parse(`#ledgerlib plugin uses ${name}\n`));
  const result = await createHost({ plugins: [...builtinPlugins.values()] }).run(set);
  return result.diagnostics
    .map((diagnostic) => diagnostic.code)
    .filter((code) => code.startsWith("core/frontmatter"));
};

describe("a journal's plugin uses line", () => {
  it.each(["balance", "register", "journal-references"])(
    "loads a journal that uses %s",
    async (name) => {
      expect(await frontmatterCodes(name)).toEqual([]);
    },
  );

  it.each(["balance-report", "register-report", "journal-postings"])(
    "refuses a journal that uses %s, a name no built-in plugin has",
    async (name) => {
      expect(await frontmatterCodes(name)).toEqual(["core/frontmatter-missing-plugin"]);
    },
  );
});

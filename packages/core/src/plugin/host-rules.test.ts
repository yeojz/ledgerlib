import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { journalSetOf } from "../../test-support/journal-set.js";
import { definePlugin } from "./define-plugin.js";
import { createHost, HostConfigError } from "./host.js";
import type { Config, HostRules, JournalSet, RaisedSpanIssue } from "./types.js";

// An embedder, such as the orchestrator, declares rules under a reserved owner and raises them itself;
// the host applies the config's and the frontmatter's settings to them as to any rule. The owner
// and codes here are invented for the test.
const hostRules: HostRules = {
  include: {
    missing: { description: "An include line names nothing.", severity: "error" },
    repeated: { description: "A part is read twice.", severity: "warning" },
  },
};

const alpha = definePlugin({
  name: "alpha",
  rules: { noisy: { description: "Never raised here.", severity: "warning" } },
});

function setOf(sources: Readonly<Record<string, string>>, raised: readonly RaisedSpanIssue[]) {
  const set = journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
  );
  return { ...set, raised } satisfies JournalSet;
}

const raisedMissing = (journal = "main"): RaisedSpanIssue => ({
  journal,
  code: "include/missing",
  span: { start: 0, end: 7 },
  message: "Nothing at parts/2024.journal.",
});

const repeated = (journal: string): RaisedSpanIssue => ({
  journal,
  code: "include/repeated",
  span: { start: 0, end: 0 },
  message: "Read again.",
});

const declare = (owner: string) => () =>
  createHost(
    { plugins: [] },
    { hostRules: { [owner]: { thing: { description: "x", severity: "error" } } } },
  );

const config = (rules: Config["rules"]): Config => ({
  plugins: [alpha],
  ...(rules && { rules }),
});

function summary(result: Awaited<ReturnType<ReturnType<typeof createHost>["run"]>>) {
  return result.diagnostics.map(({ journal, code, severity, span, message }) => ({
    journal,
    code,
    severity,
    span,
    message,
  }));
}

describe("rules an embedder declares beside the config", () => {
  it("reports a raised diagnostic at its declared severity, in its journal and span", async () => {
    const host = createHost({ plugins: [alpha] }, { hostRules });
    const result = await host.run(setOf({ main: "" }, [raisedMissing()]));
    expect(summary(result)).toEqual([
      {
        journal: "main",
        code: "include/missing",
        severity: "error",
        span: { start: 0, end: 7 },
        message: "Nothing at parts/2024.journal.",
      },
    ]);
  });

  it("applies the config's setting, off included", async () => {
    const warned = await createHost(config({ "include/missing": "warning" }), { hostRules }).run(
      setOf({ main: "" }, [raisedMissing()]),
    );
    expect(warned.diagnostics.map(({ severity }) => severity)).toEqual(["warning"]);
    const silenced = await createHost(config({ "include/missing": "off" }), { hostRules }).run(
      setOf({ main: "" }, [raisedMissing()]),
    );
    expect(silenced.diagnostics).toEqual([]);
  });

  it("applies a journal's frontmatter tightening to that journal only", async () => {
    const host = createHost({ plugins: [alpha] }, { hostRules });
    const tightened = "#ledgerlib rule include/repeated error\n";
    const result = await host.run(
      setOf({ main: tightened, other: "" }, [repeated("main"), repeated("other")]),
    );
    expect(result.diagnostics.map(({ journal, severity }) => `${journal}:${severity}`)).toEqual([
      "main:error",
      "other:warning",
    ]);
  });

  it("refuses a config or frontmatter setting for an owner's rule it was not given", async () => {
    expect(() => createHost({ plugins: [alpha], rules: { "include/missing": "off" } })).toThrow(
      HostConfigError,
    );
    const result = await createHost({ plugins: [alpha] }).run(
      setOf({ main: "#ledgerlib rule include/missing error\n" }, []),
    );
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["core/frontmatter-unknown-rule"]);
  });

  it("refuses a setting for an undeclared rule of a declared owner", () => {
    expect(() =>
      createHost({ plugins: [alpha], rules: { "include/nope": "off" } }, { hostRules }),
    ).toThrow(HostConfigError);
  });

  it("throws when a raised diagnostic names an undeclared rule or a journal not in the set", async () => {
    const host = createHost({ plugins: [alpha] }, { hostRules });
    await expect(
      host.run(setOf({ main: "" }, [{ ...raisedMissing(), code: "include/nope" }])),
    ).rejects.toThrow('The undeclared rule "include/nope" was raised');
    await expect(
      host.run(setOf({ main: "" }, [{ ...raisedMissing(), code: "alpha/noisy" }])),
    ).rejects.toThrow('The undeclared rule "alpha/noisy" was raised');
    await expect(host.run(setOf({ main: "" }, [raisedMissing("elsewhere")]))).rejects.toThrow(
      'A diagnostic was raised in "elsewhere", which is not in the journal set',
    );
  });

  it("takes an owner only when it is a reserved name the core does not use itself", () => {
    expect(declare("include")).not.toThrow();
    expect(declare("alpha")).toThrow('cannot declare rules under "alpha"');
    expect(declare("core")).toThrow('cannot declare rules under "core"');
    expect(declare("syntax")).toThrow('cannot declare rules under "syntax"');
  });

  it("takes rule ids in kebab case only", () => {
    expect(() =>
      createHost(
        { plugins: [] },
        { hostRules: { include: { Bad_Rule: { description: "x", severity: "error" } } } },
      ),
    ).toThrow('rule id "Bad_Rule" of "include"');
  });

  it("lists every declared rule with its description and default, plugins first in run order, core rules left out", () => {
    const beta = definePlugin({
      name: "beta",
      requires: [],
      rules: { quiet: { description: "Quiet.", severity: "off" } },
    });
    const host = createHost({ plugins: [beta, alpha] }, { hostRules });
    expect(host.rules).toEqual([
      { code: "beta/quiet", owner: "beta", description: "Quiet.", severity: "off" },
      {
        code: "alpha/noisy",
        owner: "alpha",
        description: "Never raised here.",
        severity: "warning",
      },
      {
        code: "include/missing",
        owner: "include",
        description: "An include line names nothing.",
        severity: "error",
      },
      {
        code: "include/repeated",
        owner: "include",
        description: "A part is read twice.",
        severity: "warning",
      },
    ]);
  });

  it("reads a journal set with no raised diagnostics as before", async () => {
    const host = createHost({ plugins: [alpha] });
    const result = await host.run(journalSetOf(parse("")));
    expect(result.diagnostics).toEqual([]);
    expect(host.rules.map(({ code }) => code)).toEqual(["alpha/noisy"]);
  });
});

// A rule whose loosening would let ledgerlib read a journal otherwise than ledger declares a floor:
// no config may set it below. The plugin and its rules here are invented for the test.
describe("a rule's floor", () => {
  const guarded = definePlugin({
    name: "guarded",
    rules: {
      strict: {
        description: "Ledger reads these postings otherwise.",
        severity: "error",
        floor: "error",
      },
      kept: { description: "Ledger values these otherwise.", severity: "error", floor: "warning" },
      loose: { description: "Ledgerlib's own check.", severity: "error" },
    },
  });
  const flooredHostRules: HostRules = {
    include: {
      outside: {
        description: "Ledger reads a part ledgerlib does not.",
        severity: "error",
        floor: "error",
      },
    },
  };
  const hostWith = (rules: Config["rules"]) =>
    createHost({ plugins: [guarded], ...(rules && { rules }) }, { hostRules: flooredHostRules });
  const issuesOf = (rules: Config["rules"]): readonly string[] => {
    try {
      hostWith(rules);
    } catch (error) {
      if (error instanceof HostConfigError) {
        return error.issues;
      }
      throw error;
    }
    return [];
  };

  it.each([
    ["guarded/strict", "warning", "error"],
    ["guarded/strict", "off", "error"],
    ["guarded/kept", "off", "warning"],
    ["include/outside", "warning", "error"],
  ] as const)("refuses a config that sets %s to %s, below its floor %s", (code, setting, floor) => {
    expect(issuesOf({ [code]: setting })).toEqual([
      `rule setting "${code}" is "${setting}", below the floor "${floor}" its owner declares, because ledgerlib would then read the journal otherwise than ledger without saying so; set it to "${floor}" or remove it`,
    ]);
  });

  it.each([
    ["guarded/strict", "error"],
    ["guarded/kept", "warning"],
    ["guarded/kept", "error"],
    ["guarded/loose", "off"],
    ["include/outside", "error"],
  ] as const)("accepts %s set to %s, at or above its floor", (code, setting) => {
    expect(issuesOf({ [code]: setting })).toEqual([]);
  });

  it("names every rule set below its floor in one error", () => {
    expect(issuesOf({ "guarded/strict": "off", "guarded/kept": "off" })).toHaveLength(2);
  });

  it("lists the issues that set a rule below its floor apart, so a caller can code them", () => {
    let lowered: readonly string[] = [];
    let issues: readonly string[] = [];
    try {
      hostWith({ "guarded/strict": "off", "guarded/nope": "off" });
    } catch (error) {
      if (!(error instanceof HostConfigError)) {
        throw error;
      }
      ({ lowered, issues } = error);
    }
    expect(issues).toHaveLength(2);
    expect(lowered).toEqual([issues.find((issue) => issue.includes('"guarded/strict"'))]);
  });

  it("keeps the floor when a journal's frontmatter tries to lower the rule", async () => {
    const plugin = definePlugin({
      name: "guarded",
      rules: guarded.rules,
      validate: (context) => {
        context.diagnose("strict", { start: 0, end: 0 }, "Read otherwise.");
      },
    });
    const result = await createHost({ plugins: [plugin] }).run(
      setOf({ main: "#ledgerlib rule guarded/strict off\n" }, []),
    );
    expect(result.diagnostics.map(({ code, severity }) => `${code}:${severity}`)).toEqual([
      "core/frontmatter-loosened-rule:warning",
      "guarded/strict:error",
    ]);
  });

  it("refuses a rule whose floor is above its own severity, or is not a severity", () => {
    const above = definePlugin({
      name: "above",
      rules: { odd: { description: "x", severity: "warning", floor: "error" } },
    });
    const unknown = definePlugin({
      name: "unknown",
      rules: { odd: { description: "x", severity: "error", floor: "off" as never } },
    });
    expect(() => createHost({ plugins: [above] })).toThrow(
      'rule "above/odd" declares the floor "error" above its severity "warning"',
    );
    expect(() => createHost({ plugins: [unknown] })).toThrow(
      'rule "unknown/odd" declares the floor "off", which is neither "warning" nor "error"',
    );
  });
});

describe("the core's floored rules", () => {
  it.each([
    ["core/unclaimed-directive", "warning", "error"],
    ["core/include-other-spelling", "off", "error"],
    ["core/number-format-from-default", "off", "warning"],
    ["core/number-format-flag-not-applied", "off", "warning"],
  ] as const)("refuses %s set to %s, below its floor %s", (code, setting, floor) => {
    expect(() => createHost({ plugins: [], rules: { [code]: setting } })).toThrow(
      `rule setting "${code}" is "${setting}", below the floor "${floor}"`,
    );
  });

  it.each([
    ["core/unclaimed-directive", "error"],
    ["core/number-format-from-default", "warning"],
    ["core/number-format-flag-not-applied", "error"],
    ["core/include-without-path", "off"],
    // Two copies of the core loaded is about the program, not ledger's reading, so it keeps no floor.
    ["core/copies-loaded", "off"],
  ] as const)("accepts %s set to %s", (code, setting) => {
    expect(() => createHost({ plugins: [], rules: { [code]: setting } })).not.toThrow();
  });
});

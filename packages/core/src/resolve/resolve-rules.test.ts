import { describe, expect, it } from "vitest";
import { resolveRules } from "./resolve-rules.js";
import type { RuleSetting } from "../plugin/types.js";

const span = { start: 4, end: 40 };
const places = (plugins: Record<string, unknown>, rules: Record<string, unknown>) => ({
  plugins: new Map(Object.keys(plugins).map((name) => [name, span])),
  options: new Map(),
  rules: new Map(Object.keys(rules).map((code) => [code, span])),
  rejected: new Map(),
  uses: new Map(),
});
const configured: Readonly<Record<string, RuleSetting>> = {
  "accounts/undeclared-account": "off",
  "accounts/missing-account-name": "error",
};
const configuredSetting = (code: string) => configured[code];
const loaded = new Set(["accounts"]);

function resolve(
  plugins: Record<string, Record<string, unknown>>,
  rules: Record<string, RuleSetting>,
) {
  return resolveRules(
    {
      frontmatter: { plugins, rules },
      places: places(plugins, rules),
      issues: [],
    },
    loaded,
    configuredSetting,
  );
}

describe("resolveRules", () => {
  it("applies a stricter setting and leaves a journal without ledgerlib lines alone", () => {
    expect(
      resolve({}, { "accounts/undeclared-account": "error" }).overrides.get(
        "accounts/undeclared-account",
      ),
    ).toBe("error");
    expect(
      resolveRules(
        {
          frontmatter: { plugins: {}, rules: {} },
          places: places({}, {}),
          issues: [],
        },
        loaded,
        configuredSetting,
      ),
    ).toEqual({ overrides: new Map(), issues: [] });
  });

  it("does nothing for an equal setting", () => {
    expect(resolve({}, { "accounts/missing-account-name": "error" })).toEqual({
      overrides: new Map(),
      issues: [],
    });
  });

  it("keeps the configured severity and warns for a looser setting", () => {
    const result = resolve({}, { "accounts/missing-account-name": "warning" });
    expect(result.overrides.size).toBe(0);
    expect(result.issues).toEqual([
      {
        code: "core/frontmatter-loosened-rule",
        span,
        message: expect.stringContaining('"accounts/missing-account-name"'),
      },
    ]);
    expect(result.issues[0]?.message).toContain('"error"');
  });

  it("reports a rule that no loaded plugin declares", () => {
    const result = resolve({}, { "nope/rule": "error" });
    expect(result.issues.map((issue) => issue.code)).toEqual(["core/frontmatter-unknown-rule"]);
    expect(result.issues[0]?.message).toContain('"nope/rule"');
    expect(result.issues[0]?.span).toEqual(span);
  });

  it("reports a required plugin that the configuration did not load", () => {
    const result = resolve({ accounts: {}, prices: {} }, {});
    expect(result.issues.map((issue) => issue.code)).toEqual(["core/frontmatter-missing-plugin"]);
    expect(result.issues[0]?.message).toBe(
      'This journal uses the plugin "prices", which the config did not load. Load "prices" in the config, or remove the lines that name it from this journal\'s frontmatter.',
    );
    expect(result.issues[0]?.span).toEqual(span);
  });

  it("does not also call a rule unknown when its plugin is required but not loaded", () => {
    const result = resolve({ prices: {} }, { "prices/source": "error" });
    expect(result.issues.map((issue) => issue.code)).toEqual(["core/frontmatter-missing-plugin"]);
  });

  it("still calls a rule unknown when its plugin is not named under plugins", () => {
    const result = resolve({}, { "prices/source": "error" });
    expect(result.issues.map((issue) => issue.code)).toEqual(["core/frontmatter-unknown-rule"]);
  });

  it("says plainly that a journal cannot set the severity of the diagnostics about its ledgerlib lines", () => {
    const result = resolve({}, { "core/frontmatter-loosened-rule": "off" });
    expect(result.overrides.size).toBe(0);
    expect(result.issues.map((issue) => issue.code)).toEqual(["core/frontmatter-unknown-rule"]);
    expect(result.issues[0]?.message).toContain(
      "cannot set the severity of the diagnostics about its own ledgerlib lines",
    );
    expect(result.issues[0]?.span).toEqual(span);
  });

  it("quotes plugin and rule names so a name holding a newline or quote stays on one line", () => {
    const { issues } = resolve({ 'odd\n"plugin': {} }, { 'odd\n"rule/x': "error" });
    expect(issues.map((issue) => issue.message.includes("\n"))).toEqual([false, false]);
    expect(issues[0]?.message).toContain('"odd\\n\\"plugin"');
    expect(issues[1]?.message).toContain('"odd\\n\\"rule/x"');
  });

  it("does not suggest adding a reserved plugin name to the configuration", () => {
    const [issue] = resolve({ core: {} }, {}).issues;
    expect(issue?.code).toBe("core/frontmatter-missing-plugin");
    expect(issue?.message).not.toContain("Load");
    expect(issue?.message).toContain("reserved");
  });
});

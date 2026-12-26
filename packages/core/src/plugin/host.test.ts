import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { frontmatterKey, type Frontmatter } from "../frontmatter/frontmatter.js";
import { frontmatterRules } from "../frontmatter/frontmatter-rules.js";
import { parse } from "../parser/parser.js";
import type { ParseResult } from "../parser/parser.js";
import type { DirectiveView } from "../tables/views.js";
import { definePlugin } from "./define-plugin.js";
import { journalSetOf } from "../../test-support/journal-set.js";
import { createHost, HostConfigError } from "./host.js";
import { defineService, defineColumn } from "./keys.js";
import type {
  AnnotateContext,
  AnnotatedTable,
  ColumnKey,
  Config,
  DirectiveContext,
  JournalSet,
  Plugin,
  Report,
  ServiceKey,
  ValidateContext,
} from "./types.js";

/** What `parse()` reads from these directive lines, and its directives in order. */
function parsedDirectives(...lines: string[]): ParseResult & {
  readonly directives: readonly DirectiveView[];
} {
  const parsed = parse(lines.map((line) => `${line}\n`).join(""));
  const directives = parsed.tables.entries.filter(
    (entry): entry is DirectiveView => entry.kind === "directive",
  );
  return { ...parsed, directives };
}

/** A set of the one journal `parse()` reads from these directive lines. */
const setOf = (...lines: string[]) => journalSetOf(parsedDirectives(...lines));

function only<T>(values: readonly T[], index = 0): T {
  const value = values[index];
  if (value === undefined) {
    throw new Error("expected a value at this index");
  }
  return value;
}

function configRequestIssues(config: Config): readonly string[] {
  try {
    createHost(config);
  } catch (error) {
    if (error instanceof HostConfigError) {
      return error.issues;
    }
    throw error;
  }
  throw new Error("expected createHost to throw");
}

const noop = (): void => {};
const named = (name: string, requires: readonly string[] = []): Plugin =>
  definePlugin({ name, requires });

describe("createHost configuration errors", () => {
  it("rejects a duplicate plugin name", () => {
    expect(configRequestIssues({ plugins: [named("accounts"), named("accounts")] })).toEqual([
      'plugin "accounts" is loaded more than once',
    ]);
  });

  it("rejects the reserved names core, syntax and include", () => {
    const issues = configRequestIssues({
      plugins: [named("core"), named("syntax"), named("include")],
    });
    expect(issues).toHaveLength(3);
    expect(issues[0]).toContain('"core"');
    expect(issues[1]).toContain('"syntax"');
    expect(issues[2]).toContain('"include"');
  });

  it("rejects a directive keyword claimed by two plugins, naming both", () => {
    const first = definePlugin({ name: "accounts", directives: { account: noop } });
    const second = definePlugin({ name: "extras", directives: { account: noop } });
    expect(configRequestIssues({ plugins: [first, second] })).toEqual([
      'directive keyword "account" is claimed by both "accounts" and "extras"',
    ]);
  });

  it("rejects a report name claimed by two plugins", () => {
    const first = definePlugin({
      name: "one",
      reports: { balance: () => ({ text: "", rows: [] }) },
    });
    const second = definePlugin({
      name: "two",
      reports: { balance: () => ({ text: "", rows: [] }) },
    });
    expect(configRequestIssues({ plugins: [first, second] })).toEqual([
      'report "balance" is claimed by both "one" and "two"',
    ]);
  });

  it("rejects a requirement on a plugin that is not loaded", () => {
    expect(configRequestIssues({ plugins: [named("balance", ["accounts"])] })).toEqual([
      'plugin "balance" requires "accounts", which is not loaded',
    ]);
  });

  it("rejects a requirement cycle, naming the plugins in it", () => {
    const issues = configRequestIssues({
      plugins: [named("a", ["b"]), named("b", ["c"]), named("c", ["a"])],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toBe("plugins require each other in a cycle: a -> b -> c -> a");
  });

  it("rejects a plugin that requires itself", () => {
    expect(configRequestIssues({ plugins: [named("a", ["a"])] })).toEqual([
      "plugins require each other in a cycle: a -> a",
    ]);
  });

  it("rejects a rule key naming an unloaded plugin or an undeclared rule", () => {
    const accounts = definePlugin({
      name: "accounts",
      rules: { "unknown-account": { description: "x", severity: "error" } },
    });
    const issues = configRequestIssues({
      plugins: [accounts],
      rules: {
        "accounts/unknown-account": "off",
        "accounts/missing": "warning",
        "ghost/rule": "error",
        "core/other": "error",
        bare: "error",
      },
    });
    expect(issues).toHaveLength(4);
    expect(issues.join("\n")).toContain('"accounts/missing"');
    expect(issues.join("\n")).toContain('"ghost/rule"');
    expect(issues.join("\n")).toContain('"core/other"');
    expect(issues.join("\n")).toContain('"bare"');
  });

  it("accepts core/unclaimed-directive as a rule key", () => {
    expect(() =>
      createHost({ plugins: [], rules: { "core/unclaimed-directive": "error" } }),
    ).not.toThrow();
  });

  it("collects every issue into one error", () => {
    const config: Config = {
      plugins: [named("core"), named("b", ["missing"]), named("b")],
      rules: { "ghost/rule": "off" },
    };
    expect(configRequestIssues(config)).toHaveLength(4);
    expect(() => createHost(config)).toThrow(HostConfigError);
    expect(() => createHost(config)).toThrow(/ghost\/rule/);
  });
});

describe("createHost naming grammar", () => {
  const rule = { description: "x", severity: "error" } as const;

  it("rejects the a/b + c versus a + b/c collision example", () => {
    const slashed = definePlugin({ name: "a/b", rules: { c: rule } });
    const nested = definePlugin({ name: "a", rules: { "b/c": rule } });
    const issues = configRequestIssues({ plugins: [slashed, nested] });
    expect(issues).toEqual([
      'plugin name "a/b" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "accounts"',
      'rule id "b/c" of plugin "a" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "unknown-account"',
    ]);
  });

  it.each(["Accounts", "a/b", "1accounts", "", "account_tree", "-accounts", "accounts-", "a--b"])(
    "rejects the plugin name %j",
    (name) => {
      const issues = configRequestIssues({ plugins: [named(name)] });
      expect(issues).toEqual([
        `plugin name "${name}" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "accounts"`,
      ]);
    },
  );

  it.each(["Bad", "b/c", "9lives", "", "snake_case", "a-"])("rejects the rule id %j", (id) => {
    const plugin = definePlugin({ name: "accounts", rules: { [id]: rule } });
    expect(configRequestIssues({ plugins: [plugin] })).toEqual([
      `rule id "${id}" of plugin "accounts" must start with a lowercase letter and use only lowercase letters, digits and single hyphens, such as "unknown-account"`,
    ]);
  });

  it.each(["a", "accounts", "tree2", "a1-b2-c3", "a-1"])("loads the valid name %j", (name) => {
    const plugin = definePlugin({ name, rules: { "unknown-account": rule } });
    expect(() => createHost({ plugins: [plugin] })).not.toThrow();
  });
});

describe("rule index", () => {
  it("does not treat an inherited property name as a configured rule", () => {
    const plugin = definePlugin({ name: "accounts" });
    expect(
      configRequestIssues({ plugins: [plugin], rules: { "accounts/constructor": "off" } }),
    ).toHaveLength(1);
    expect(
      configRequestIssues({ plugins: [plugin], rules: { "accounts/__proto__": "off" } }),
    ).toHaveLength(1);
  });
});

const resolved = (): Promise<void> => Promise.resolve();

describe("synchronous hooks", () => {
  const span = { start: 0, end: 0 };

  it("rejects a directive parser that returns a promise", async () => {
    const plugin = definePlugin({ name: "x", directives: { account: resolved } });
    const host = createHost({ plugins: [plugin] });
    await expect(host.run(setOf("account"))).rejects.toThrow(
      'plugin "x" returned a promise from the account directive parser; plugin hooks must be synchronous',
    );
  });

  it("rejects an annotate hook that returns a promise", async () => {
    const plugin = definePlugin({ name: "x", annotate: resolved });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(
      'plugin "x" returned a promise from annotate; plugin hooks must be synchronous',
    );
  });

  it("rejects a validate hook that returns a promise", async () => {
    const plugin = definePlugin({ name: "x", validate: resolved });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(
      'plugin "x" returned a promise from validate; plugin hooks must be synchronous',
    );
  });

  it("rejects a report that returns a promise", async () => {
    // Stands in for an untyped JavaScript plugin, which TypeScript would otherwise reject.
    const asyncReport = (() => Promise.resolve("text")) as unknown as Report;
    const plugin = definePlugin({ name: "x", reports: { total: asyncReport } });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(() => result.report("total", [])).toThrow(
      'plugin "x" returned a promise from the total report; plugin hooks must be synchronous',
    );
  });

  it("rejects a promise from another realm", async () => {
    const plugin = definePlugin({
      name: "x",
      validate: () => runInNewContext("Promise.resolve()"),
    });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(/synchronous/);
  });

  it("rejects a promise behind a Proxy that hides then from the in operator", async () => {
    const hidden = new Proxy(Promise.resolve(), {
      has: (target, key) => key !== "then" && Reflect.has(target, key),
    });
    const plugin = definePlugin({ name: "x", validate: () => hidden });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(/synchronous/);
  });

  it("still allows a hook that diagnoses and returns nothing", async () => {
    const plugin = definePlugin({
      name: "x",
      rules: { odd: { description: "x", severity: "warning" } },
      validate: (context) => context.diagnose("odd", span, "Odd"),
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(result.diagnostics).toHaveLength(1);
  });
});

const names = (config: Config): readonly string[] =>
  createHost(config).plugins.map((plugin) => plugin.name);

describe("createHost ordering", () => {
  it("keeps config order when nothing is required", () => {
    expect(names({ plugins: [named("c"), named("a"), named("b")] })).toEqual(["c", "a", "b"]);
  });

  it("places a required plugin before its dependant", () => {
    expect(names({ plugins: [named("balance", ["accounts"]), named("accounts")] })).toEqual([
      "accounts",
      "balance",
    ]);
  });

  it("orders a diamond", () => {
    const plugins = [named("d", ["b", "c"]), named("c", ["a"]), named("b", ["a"]), named("a")];
    expect(names({ plugins })).toEqual(["a", "c", "b", "d"]);
  });

  it("reports exactly one issue for a cycle among other plugins", () => {
    const plugins = [named("x"), named("a", ["b"]), named("b", ["a"]), named("y", ["x"])];
    expect(configRequestIssues({ plugins })).toEqual([
      "plugins require each other in a cycle: a -> b -> a",
    ]);
  });

  it("breaks ties by config order", () => {
    const plugins = [named("d", ["a"]), named("b"), named("a"), named("c")];
    expect(names({ plugins })).toEqual(["b", "a", "d", "c"]);
  });

  it("orders a chain", () => {
    expect(names({ plugins: [named("c", ["b"]), named("b", ["a"]), named("a")] })).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("host.run", () => {
  it("runs a host with no plugins cleanly on a journal with no directives", async () => {
    const result = await createHost({ plugins: [] }).run(setOf());
    expect(result.diagnostics).toEqual([]);
  });

  it("reports an unclaimed directive as an error at its span", async () => {
    const parsed = parsedDirectives("", "", "commodity USD");
    const entry = only(parsed.directives);
    const result = await createHost({ plugins: [] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "core/unclaimed-directive",
        message: 'No plugin claims the directive "commodity"',
        span: { start: entry.start, end: entry.end },
        journal: "main",
      },
    ]);
  });

  // Ledger applies a directive no plugin claims, so no config may lower its error.
  it("refuses a config that lowers the unclaimed-directive severity, and keeps it an error", async () => {
    for (const setting of ["warning", "off"] as const) {
      expect(() =>
        createHost({ plugins: [], rules: { "core/unclaimed-directive": setting } }),
      ).toThrow(HostConfigError);
    }
    const restated = createHost({ plugins: [], rules: { "core/unclaimed-directive": "error" } });
    expect((await restated.run(setOf("commodity USD"))).diagnostics[0]?.severity).toBe("error");
  });

  it("calls the claiming plugin's parser for each directive, in order", async () => {
    const seen: string[] = [];
    const plugin = definePlugin({
      name: "accounts",
      directives: {
        account: (found) => seen.push(`account:${found.argument}`),
        alias: (found) => seen.push(`alias:${found.argument}`),
      },
    });
    await createHost({ plugins: [plugin] }).run(
      setOf("alias a", "account Assets:Bank:Checking", "alias b"),
    );
    expect(seen).toEqual(["alias:a", "account:Assets:Bank:Checking", "alias:b"]);
  });

  it("runs the phases parse, load, annotate, validate in order", async () => {
    const calls: string[] = [];
    const plugin = definePlugin({
      name: "accounts",
      directives: { account: () => calls.push("parse") },
      load: () => {
        calls.push("load");
      },
      annotate: () => calls.push("annotate"),
      validate: () => calls.push("validate"),
    });
    const second = definePlugin({
      name: "other",
      load: () => {
        calls.push("load-other");
      },
      annotate: () => calls.push("annotate-other"),
      validate: () => calls.push("validate-other"),
    });
    await createHost({ plugins: [plugin, second] }).run(setOf("account A"));
    expect(calls).toEqual([
      "parse",
      "load",
      "load-other",
      "annotate",
      "annotate-other",
      "validate",
      "validate-other",
    ]);
  });

  it("prefixes diagnostics with the plugin name and uses the declared severity", async () => {
    const plugin = definePlugin({
      name: "accounts",
      rules: { "unknown-account": { description: "x", severity: "warning" } },
      validate: (context) =>
        context.diagnose("unknown-account", { start: 1, end: 2 }, "Unknown account"),
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "accounts/unknown-account",
        message: "Unknown account",
        span: { start: 1, end: 2 },
        journal: "main",
      },
    ]);
  });

  it("applies a configured severity override and drops off rules", async () => {
    const plugin = definePlugin({
      name: "accounts",
      rules: {
        loud: { description: "x", severity: "warning" },
        quiet: { description: "x", severity: "error" },
      },
      validate: (context) => {
        context.diagnose("loud", { start: 0, end: 1 }, "loud");
        context.diagnose("quiet", { start: 0, end: 1 }, "quiet");
      },
    });
    const host = createHost({
      plugins: [plugin],
      rules: { "accounts/loud": "error", "accounts/quiet": "off" },
    });
    const result = await host.run(setOf());
    expect(result.diagnostics.map((found) => [found.code, found.severity])).toEqual([
      ["accounts/loud", "error"],
    ]);
  });

  describe("rules that are off by default", () => {
    const optIn = definePlugin({
      name: "accounts",
      rules: { strict: { description: "x", severity: "off" } },
      validate: (context) => context.diagnose("strict", { start: 0, end: 1 }, "strict"),
    });

    it("emits nothing when configuration is silent", async () => {
      const result = await createHost({ plugins: [optIn] }).run(setOf());
      expect(result.diagnostics).toEqual([]);
    });

    it.each(["warning", "error"] as const)(
      "emits at %s when configuration enables it",
      async (setting) => {
        const host = createHost({ plugins: [optIn], rules: { "accounts/strict": setting } });
        const result = await host.run(setOf());
        expect(result.diagnostics.map((found) => found.severity)).toEqual([setting]);
      },
    );

    it("stays silent when configuration sets it off explicitly", async () => {
      const host = createHost({ plugins: [optIn], rules: { "accounts/strict": "off" } });
      const result = await host.run(setOf());
      expect(result.diagnostics).toEqual([]);
    });
  });

  it.each(["constructor", "toString"])("throws when diagnosing inherited name %s", async (rule) => {
    const plugin = definePlugin({
      name: "accounts",
      validate: (context) => context.diagnose(rule, { start: 0, end: 0 }, "x"),
    });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(/undeclared/);
  });

  it.each(["constructor", "toString"])("rejects inherited name %s as a rule setting", (rule) => {
    expect(
      configRequestIssues({ plugins: [named("accounts")], rules: { [`accounts/${rule}`]: "off" } }),
    ).toHaveLength(1);
    expect(configRequestIssues({ plugins: [], rules: { [rule]: "off" } })).toHaveLength(1);
  });

  it.each(["constructor", "toString"])(
    "treats %s as an unclaimed directive and unknown report",
    async (word) => {
      const host = createHost({ plugins: [] });
      const result = await host.run(setOf(`${word} x`));
      expect(result.diagnostics[0]?.code).toBe("core/unclaimed-directive");
      expect(() => result.report(word, [])).toThrow(/No plugin provides/);
    },
  );

  it("throws when a plugin diagnoses a rule it did not declare", async () => {
    const plugin = definePlugin({
      name: "accounts",
      validate: (context) => context.diagnose("nope", { start: 0, end: 0 }, "x"),
    });
    await expect(createHost({ plugins: [plugin] }).run(setOf())).rejects.toThrow(/accounts.*nope/);
  });

  it("allows diagnosing from a directive parser", async () => {
    const plugin = definePlugin({
      name: "accounts",
      rules: { malformed: { description: "x", severity: "error" } },
      directives: {
        account: (found, context: DirectiveContext) =>
          context.diagnose("malformed", found, "Bad account"),
      },
    });
    const parsed = parsedDirectives("", "", "", "", "account");
    const entry = only(parsed.directives);
    const result = await createHost({ plugins: [plugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics[0]?.code).toBe("accounts/malformed");
    expect(result.diagnostics[0]?.span).toEqual({ start: entry.start, end: entry.end });
  });

  it("copies only the offsets when retaining a plugin diagnostic", async () => {
    const location = { kind: "date", text: "2024", start: 2, end: 6 };
    const plugin = definePlugin({
      name: "accounts",
      rules: { malformed: { description: "x", severity: "error" } },
      validate: (context) => context.diagnose("malformed", location, "Bad date"),
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());

    location.start = 9;
    expect(result.diagnostics[0]?.span).toEqual({ start: 2, end: 6 });
    expect(result.diagnostics[0]?.span).not.toBe(location);
    expect(Object.keys(result.diagnostics[0]?.span ?? {}).toSorted()).toEqual(["end", "start"]);
  });

  it("copies offsets from a whole view into a plugin diagnostic", async () => {
    const parsed = parse("2024-01-05 Shop\n  Assets:Bank  $5\n");
    const view = parsed.tables.entries[0];
    if (view === undefined) {
      throw new Error("expected the parser to produce an entry");
    }
    const plugin = definePlugin({
      name: "accounts",
      rules: { malformed: { description: "x", severity: "error" } },
      validate: (context) => context.diagnose("malformed", view, "Bad entry"),
    });
    const result = await createHost({ plugins: [plugin] }).run(journalSetOf(parsed));
    const span = result.diagnostics.find((diagnostic) => diagnostic.message === "Bad entry")?.span;

    expect(span).toEqual({ start: view.start, end: view.end });
    expect(span).not.toBe(view);
    expect(Reflect.ownKeys(span ?? {}).toSorted()).toEqual(["end", "start"]);
    expect(JSON.stringify(span)).toBe(JSON.stringify({ start: view.start, end: view.end }));
  });

  it("keeps diagnostics in emission order across phases", async () => {
    const plugin = definePlugin({
      name: "p",
      rules: { r: { description: "x", severity: "error" } },
      directives: { d: (_found, context) => context.diagnose("r", { start: 0, end: 0 }, "parse") },
      load: (context) => context.diagnose("r", { start: 0, end: 0 }, "load"),
      annotate: (context) => context.diagnose("r", { start: 0, end: 0 }, "annotate"),
      validate: (context) => context.diagnose("r", { start: 0, end: 0 }, "validate"),
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf("d x", "zzz y"));
    expect(result.diagnostics.map((found) => found.message)).toEqual([
      "parse",
      'No plugin claims the directive "zzz"',
      "load",
      "annotate",
      "validate",
    ]);
  });
});

const nextTimer = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("load phase", () => {
  const prices = defineService<string>("prices");
  const commodity = defineColumn("directive")<string>("test/commodity");

  it("awaits an asynchronous load hook before annotate runs", async () => {
    let seen = "";
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        await nextTimer();
        context.provide(prices, "fetched");
      },
    });
    const consumer = definePlugin({
      name: "consumer",
      requires: ["fetcher"],
      annotate: (context) => {
        seen = context.use(prices);
      },
    });
    const result = await createHost({ plugins: [consumer, fetcher] }).run(setOf());
    expect(seen).toBe("fetched");
    expect(result.use(prices)).toBe("fetched");
  });

  it("accepts a synchronous load hook", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      load: (context) => context.provide(prices, "cached"),
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    expect(result.use(prices)).toBe("cached");
  });

  it("runs load hooks one at a time in plugin order", async () => {
    const calls: string[] = [];
    let seen = "";
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        calls.push("fetcher:start");
        await nextTimer();
        context.provide(prices, "fetched");
        calls.push("fetcher:end");
      },
    });
    const converter = definePlugin({
      name: "converter",
      requires: ["fetcher"],
      load: async (context) => {
        calls.push("converter:start");
        await nextTimer();
        seen = context.use(prices);
        calls.push("converter:end");
      },
    });
    await createHost({ plugins: [converter, fetcher] }).run(setOf());
    expect(seen).toBe("fetched");
    expect(calls).toEqual(["fetcher:start", "fetcher:end", "converter:start", "converter:end"]);
  });

  it("lets a load hook read an annotation a directive parser wrote", async () => {
    const parsed = parsedDirectives("commodity EUR");
    const entry = only(parsed.directives);
    let seen: string | undefined;
    const declarer = definePlugin({
      name: "declarer",
      directives: {
        commodity: (found, context) => context.annotate(found, commodity, found.argument),
      },
    });
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        await nextTimer();
        seen = context.annotation(entry, commodity);
      },
    });
    // The fetcher is listed first: parse finishes for every plugin before any load hook runs.
    await createHost({ plugins: [fetcher, declarer] }).run(journalSetOf(parsed));
    expect(seen).toBe("EUR");
  });

  it("lets a load hook diagnose through a declared rule", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      rules: { "fetch-skipped": { description: "x", severity: "warning" } },
      load: async (context) => {
        await nextTimer();
        context.diagnose("fetch-skipped", { start: 3, end: 4 }, "Skipped");
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "fetcher/fetch-skipped",
        message: "Skipped",
        span: { start: 3, end: 4 },
        journal: "main",
      },
    ]);
  });

  it("rejects run with the error of a rejected load promise", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      load: async () => {
        await nextTimer();
        throw new Error("fetch failed");
      },
    });
    const host = createHost({ plugins: [fetcher] });
    await expect(host.run(setOf())).rejects.toThrow("fetch failed");
  });

  it("rejects run with the error of a load hook that throws synchronously", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      load: () => {
        throw new Error("fetch failed");
      },
    });
    const host = createHost({ plugins: [fetcher] });
    await expect(host.run(setOf())).rejects.toThrow("fetch failed");
  });

  it("does not run later load hooks or later phases after a load hook fails", async () => {
    const calls: string[] = [];
    const fetcher = definePlugin({
      name: "fetcher",
      load: () => Promise.reject(new Error("fetch failed")),
      annotate: () => {
        calls.push("annotate");
      },
    });
    const second = definePlugin({
      name: "second",
      load: () => {
        calls.push("load-second");
      },
    });
    await expect(createHost({ plugins: [fetcher, second] }).run(setOf())).rejects.toThrow(
      "fetch failed",
    );
    expect(calls).toEqual([]);
  });

  it("keeps the state of interleaved runs of one host apart", async () => {
    const releases = new Map<string, () => void>();
    const held = (name: string): Promise<void> =>
      new Promise((resolve) => {
        releases.set(name, resolve);
      });
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        // Each journal is one comment line naming its run.
        const name = context.tables.source.slice("; ".length).trim();
        await held(name);
        context.provide(prices, `prices-for-${name}`);
      },
    });
    const host = createHost({ plugins: [fetcher] });
    const first = host.run(journalSetOf(parse("; first\n")));
    const second = host.run(journalSetOf(parse("; second\n")));
    await nextTimer();
    releases.get("second")?.();
    releases.get("first")?.();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.use(prices)).toBe("prices-for-first");
    expect(secondResult.use(prices)).toBe("prices-for-second");
  });

  it("returns a promise even when no plugin has a load hook", async () => {
    const pending = createHost({ plugins: [] }).run(setOf());
    expect(pending).toBeInstanceOf(Promise);
    await pending;
  });

  it("gives a load hook no way to annotate", async () => {
    let write: unknown = "unset";
    const fetcher = definePlugin({
      name: "fetcher",
      load: (context) => {
        // @ts-expect-error LoadContext omits annotate; a load hook cannot write annotations
        write = context.annotate;
      },
    });
    await createHost({ plugins: [fetcher] }).run(setOf());
    expect(write).toBeUndefined();
  });
});

// Collects what a late write throws, since a timer callback has no caller to receive it.
function lateWriter() {
  const thrown: unknown[] = [];
  return {
    later: (write: () => void): void => {
      setTimeout(() => {
        try {
          write();
        } catch (error) {
          thrown.push(error);
        }
      }, 0);
    },
    messages: (): readonly unknown[] =>
      thrown.map((error) => (error instanceof Error ? error.message : error)),
  };
}

describe("sealed contexts", () => {
  const prices = defineService<string>("prices");
  const label = defineColumn("directive")<string>("test/label");
  const span = { start: 0, end: 0 };
  const rules = { late: { description: "x", severity: "warning" } } as const;

  it("throws on a provide that a settled load hook did not await", async () => {
    const { later, messages } = lateWriter();
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        later(() => context.provide(prices, "late"));
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "fetcher" called provide after its load hook settled; await every asynchronous step inside the hook',
    ]);
    expect(() => result.use(prices)).toThrow(
      'In journal "main": service "prices" has not been provided for this journal',
    );
    expect(result.diagnostics).toEqual([]);
  });

  it("throws on a diagnose that a settled load hook did not await", async () => {
    const { later, messages } = lateWriter();
    const fetcher = definePlugin({
      name: "fetcher",
      rules,
      load: async (context) => {
        later(() => context.diagnose("late", span, "Late"));
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "fetcher" called diagnose after its load hook settled; await every asynchronous step inside the hook',
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("throws on an annotate from an annotate hook that has returned", async () => {
    const { later, messages } = lateWriter();
    const parsed = parsedDirectives("tag a");
    const entry = only(parsed.directives);
    const tagger = definePlugin({
      name: "tagger",
      directives: { tag: noop },
      annotate: (context) => {
        later(() => context.annotate(entry, label, "late"));
      },
    });
    const result = await createHost({ plugins: [tagger] }).run(journalSetOf(parsed));
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "tagger" called annotate after its annotate hook returned; a hook may write to its context only while it runs',
    ]);
    expect(result.annotation(entry, label)).toBeUndefined();
  });

  it("throws on a provide from an annotate hook that has returned", async () => {
    const { later, messages } = lateWriter();
    const fetcher = definePlugin({
      name: "fetcher",
      annotate: (context) => {
        later(() => context.provide(prices, "late"));
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "fetcher" called provide after its annotate hook returned; a hook may write to its context only while it runs',
    ]);
    expect(() => result.use(prices)).toThrow(
      'In journal "main": service "prices" has not been provided for this journal',
    );
  });

  it("throws on a diagnose from a validate hook that has returned", async () => {
    const { later, messages } = lateWriter();
    const checker = definePlugin({
      name: "checker",
      rules,
      validate: (context) => {
        later(() => context.diagnose("late", span, "Late"));
      },
    });
    const result = await createHost({ plugins: [checker] }).run(setOf());
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "checker" called diagnose after its validate hook returned; a hook may write to its context only while it runs',
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("throws on an annotate from a directive parser that has returned", async () => {
    const { later, messages } = lateWriter();
    const parsed = parsedDirectives("account Assets:Bank");
    const entry = only(parsed.directives);
    const declarer = definePlugin({
      name: "declarer",
      directives: {
        account: (found, context) => {
          later(() => context.annotate(found, label, "late"));
        },
      },
    });
    const result = await createHost({ plugins: [declarer] }).run(journalSetOf(parsed));
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "declarer" called annotate after the account directive parser returned; a hook may write to its context only while it runs',
    ]);
    expect(result.annotation(entry, label)).toBeUndefined();
  });

  it("throws on a diagnose from a directive parser that has returned", async () => {
    const { later, messages } = lateWriter();
    const declarer = definePlugin({
      name: "declarer",
      rules,
      directives: {
        account: (_found, context) => {
          later(() => context.diagnose("late", span, "Late"));
        },
      },
    });
    const result = await createHost({ plugins: [declarer] }).run(setOf("account Assets:Bank"));
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "declarer" called diagnose after the account directive parser returned; a hook may write to its context only while it runs',
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps writes open while a load hook still awaits its work", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      rules,
      load: async (context) => {
        await nextTimer();
        context.provide(prices, "fetched");
        await nextTimer();
        context.diagnose("late", span, "Awaited");
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(setOf());
    expect(result.use(prices)).toBe("fetched");
    expect(result.diagnostics).toHaveLength(1);
  });

  it("seals a load hook that rejects without hiding its own error", async () => {
    const { later, messages } = lateWriter();
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        later(() => context.provide(prices, "late"));
        throw new Error("fetch failed");
      },
    });
    await expect(createHost({ plugins: [fetcher] }).run(setOf())).rejects.toThrow("fetch failed");
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "fetcher" called provide after its load hook settled; await every asynchronous step inside the hook',
    ]);
  });

  it("seals a synchronous hook that throws without hiding its own error", async () => {
    const { later, messages } = lateWriter();
    const checker = definePlugin({
      name: "checker",
      rules,
      validate: (context) => {
        later(() => context.diagnose("late", span, "Late"));
        throw new Error("check failed");
      },
    });
    await expect(createHost({ plugins: [checker] }).run(setOf())).rejects.toThrow("check failed");
    await nextTimer();
    expect(messages()).toEqual([
      'plugin "checker" called diagnose after its validate hook returned; a hook may write to its context only while it runs',
    ]);
  });

  it("seals each directive parser call on its own", async () => {
    let kept: DirectiveContext | undefined;
    const declarer = definePlugin({
      name: "declarer",
      directives: {
        account: (found, context) => {
          if (kept === undefined) {
            kept = context;
            return;
          }
          kept.annotate(found, label, "from the first context");
        },
      },
    });
    const host = createHost({ plugins: [declarer] });
    await expect(
      host.run(journalSetOf(parsedDirectives("account Assets:Bank", "account Assets:Cash"))),
    ).rejects.toThrow(
      'plugin "declarer" called annotate after the account directive parser returned; a hook may write to its context only while it runs',
    );
  });

  it("seals each load hook on its own while a later one is still pending", async () => {
    const { later, messages } = lateWriter();
    let release: () => void = noop;
    const first = definePlugin({
      name: "first",
      load: (context) => {
        later(() => {
          try {
            context.provide(prices, "late");
          } finally {
            release();
          }
        });
      },
    });
    const second = definePlugin({
      name: "second",
      load: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    const result = await createHost({ plugins: [first, second] }).run(setOf());
    expect(messages()).toEqual([
      'plugin "first" called provide after its load hook settled; await every asynchronous step inside the hook',
    ]);
    expect(() => result.use(prices)).toThrow(
      'In journal "main": service "prices" has not been provided for this journal',
    );
  });
});

describe("annotations", () => {
  const label = defineColumn("directive")<string>("test/label");

  it("stores annotations by row and key identity and shares them across plugins", async () => {
    const parsed = parsedDirectives("tag a", "tag b");
    const first = only(parsed.directives, 0);
    const second = only(parsed.directives, 1);
    const unwritten = defineColumn("directive")<string>("test/unwritten");
    const writer = definePlugin({
      name: "writer",
      directives: {
        tag: (found, context) => context.annotate(found, label, `label-${found.argument}`),
      },
    });
    let seenInValidate: string | undefined;
    const reader = definePlugin({
      name: "reader",
      requires: ["writer"],
      validate: (context) => {
        seenInValidate = context.annotation(first, label);
      },
    });
    const result = await createHost({ plugins: [reader, writer] }).run(journalSetOf(parsed));
    expect(seenInValidate).toBe("label-a");
    expect(result.annotation(first, label)).toBe("label-a");
    expect(result.annotation(second, label)).toBe("label-b");
    expect(result.annotation(first, unwritten)).toBeUndefined();
  });

  it("keeps no state between runs of the same host", async () => {
    const parsed = parsedDirectives("tag a");
    const entry = only(parsed.directives);
    const total = defineService<number>("total");
    const writer = definePlugin({
      name: "writer",
      directives: { tag: (found, context) => context.annotate(found, label, "set") },
      annotate: (context) => context.provide(total, 1),
    });
    const host = createHost({ plugins: [writer] });
    expect((await host.run(journalSetOf(parsed))).annotation(entry, label)).toBe("set");
    const other = parsedDirectives("tag b");
    const second = await host.run(journalSetOf(other));
    expect(second.annotation(only(other.directives), label)).toBe("set");
    expect(() => second.annotation(entry, label)).toThrow(/not a journal of this run/);
    expect(second.use(total)).toBe(1);
  });
});

describe("services", () => {
  const total = defineService<number>("total");

  it("lets a later plugin use what an earlier one provides, and exposes it on the result", async () => {
    let seen = 0;
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, 42),
    });
    const consumer = definePlugin({
      name: "consumer",
      requires: ["provider"],
      validate: (context) => {
        seen = context.use(total);
      },
    });
    const result = await createHost({ plugins: [consumer, provider] }).run(setOf());
    expect(seen).toBe(42);
    expect(result.use(total)).toBe(42);
  });

  it("throws when a key is provided twice, naming the key", async () => {
    const one = definePlugin({ name: "one", annotate: (context) => context.provide(total, 1) });
    const two = definePlugin({ name: "two", annotate: (context) => context.provide(total, 2) });
    await expect(createHost({ plugins: [one, two] }).run(setOf())).rejects.toThrow(
      'In journal "main": service "total" is already provided',
    );
  });

  it("throws when a key is used before it is provided, suggesting requires", async () => {
    const consumer = definePlugin({ name: "consumer", annotate: (context) => context.use(total) });
    await expect(createHost({ plugins: [consumer] }).run(setOf())).rejects.toThrow(
      'In journal "main": service "total" has not been provided for this journal; list the plugin that provides it in requires, before this one',
    );
  });

  it("throws from result.use for a key nobody provided", async () => {
    const result = await createHost({ plugins: [] }).run(setOf());
    expect(() => result.use(total)).toThrow(/"total"/);
  });

  it("tells keys apart by identity, not name", async () => {
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, 1),
    });
    const result = await createHost({ plugins: [provider] }).run(setOf());
    expect(() => result.use(defineService<number>("total"))).toThrow();
  });
});

/** A table typed as any annotated table, as a variable or a function result holds it. */
const tableOf = (name: AnnotatedTable): AnnotatedTable => name;

describe("key typing", () => {
  it("does not let a narrower key stand in for a wider one", () => {
    const narrow = defineService<"a">("narrow");
    // @ts-expect-error ServiceKey is invariant in its value type
    const wide: ServiceKey<string> = narrow;
    expect(wide).toBe(narrow);
  });

  it("does not let a column key stand in for one of a narrower or a wider value type", () => {
    const narrow = defineColumn("posting")<"a">("test/narrow");
    // @ts-expect-error ColumnKey is invariant in its value type, so a narrower key does not widen
    const wide: ColumnKey<string, "posting"> = narrow;
    const general = defineColumn("posting")<string>("test/general");
    // @ts-expect-error nor does a wider key narrow, which a contravariant-only phantom would allow
    const specific: ColumnKey<"a", "posting"> = general;
    expect(wide).toBe(narrow);
    expect(specific).toBe(general);
  });

  it("does not let a column key stand in for one of more tables or of fewer", () => {
    const postingKey = defineColumn("posting")<string>("test/posting");
    // The key's table is the literal, so code can narrow on it.
    const table: "posting" = postingKey.table;
    // @ts-expect-error ColumnKey is invariant in its table, so a posting key does not widen to every table
    const everyTable: ColumnKey<string, AnnotatedTable> = postingKey;
    // A table that is not a literal, such as one a function returns, gives a key of every table,
    // with no cast: such a key leaves the table to the run-time check.
    const anyTableKey = defineColumn(tableOf("posting"))<string>("test/any-table");
    // @ts-expect-error nor does a key of every table narrow to a posting key
    const postingOnly: ColumnKey<string, "posting"> = anyTableKey;
    expect(table).toBe("posting");
    expect(everyTable).toBe(postingKey);
    expect(postingOnly).toBe(anyTableKey);
  });
});

describe("reports", () => {
  it("runs the claiming plugin's report lazily with services and annotations", async () => {
    const total = defineService<number>("total");
    let calls = 0;
    const plugin = definePlugin({
      name: "totals",
      annotate: (context) => context.provide(total, 7),
      reports: {
        total: (context) => {
          calls += 1;
          return { text: `total=${context.use(total)}`, rows: [] };
        },
      },
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(calls).toBe(0);
    expect(result.report("total", []).text).toBe("total=7");
    expect(calls).toBe(1);
  });

  it("hands a report the arguments passed to it, in order", async () => {
    const plugin = definePlugin({
      name: "echo",
      reports: { echo: (context) => ({ text: context.args.join(","), rows: [] }) },
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(result.report("echo", ["checking", "food"]).text).toBe("checking,food");
  });

  it("gives each report call its own arguments", async () => {
    const plugin = definePlugin({
      name: "echo",
      reports: { echo: (context) => ({ text: context.args.join(","), rows: [] }) },
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(result.report("echo", ["checking"]).text).toBe("checking");
    expect(result.report("echo", ["food", "rent"]).text).toBe("food,rent");
    expect(result.report("echo", ["checking"]).text).toBe("checking");
  });

  it("returns the rows a report gives beside its text", async () => {
    const plugin = definePlugin({
      name: "rows",
      reports: {
        accounts: () => ({
          text: "Assets:Bank:Checking\n",
          rows: [{ kind: "account", account: "Assets:Bank:Checking", depth: 0 }],
        }),
      },
    });
    const result = await createHost({ plugins: [plugin] }).run(setOf());
    expect(result.report("accounts", [])).toEqual({
      text: "Assets:Bank:Checking\n",
      rows: [{ kind: "account", account: "Assets:Bank:Checking", depth: 0 }],
    });
  });

  it("throws for an unknown report name", async () => {
    const result = await createHost({ plugins: [] }).run(setOf());
    expect(() => result.report("balance", [])).toThrow(/"balance"/);
  });
});

describe("multi-journal runs", () => {
  const total = defineService<number>("total");
  const label = defineColumn("directive")<string>("test/label");
  const personalRead = parsedDirectives("account Assets:Bank:Checking");
  const householdRead = parsedDirectives("account Assets:Bank:Savings");
  const checking = only(personalRead.directives);
  const savings = only(householdRead.directives);
  const twoJournals = journalSetOf(
    new Map([
      ["personal", personalRead],
      ["household", householdRead],
    ]),
  );
  const accounts = definePlugin({ name: "accounts", directives: { account: noop } });

  it("throws when the focus is not a journal of the set", async () => {
    const set: JournalSet = { focus: "shared", journals: twoJournals.journals };
    await expect(createHost({ plugins: [] }).run(set)).rejects.toThrow(/"shared"/);
  });

  it("checks the set's values before its focus, so a bad value is reported first", async () => {
    const set: JournalSet = {
      focus: "shared",
      journals: new Map([...twoJournals.journals, ["broken", {} as never]]),
    };
    const run = createHost({ plugins: [] }).run(set);
    await expect(run).rejects.toThrow(TypeError);
    await expect(run).rejects.toThrow(/value for "broken" is not the tables of a parsed journal/);
  });

  it("lets a plugin provide once per journal without an already-provided error", async () => {
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, context.journalName.length),
    });
    const result = await createHost({ plugins: [provider] }).run(twoJournals);
    expect(result.use(total)).toBe("personal".length);
    expect(result.useIn("household", total)).toBe("household".length);
  });

  it("still rejects a second provide within one journal", async () => {
    const twice = definePlugin({
      name: "twice",
      annotate: (context) => {
        context.provide(total, 1);
        context.provide(total, 2);
      },
    });
    await expect(createHost({ plugins: [twice] }).run(twoJournals)).rejects.toThrow(
      'In journal "personal": service "total" is already provided',
    );
  });

  it("resolves use in a hook against the visited journal's services", async () => {
    const seen: string[] = [];
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, context.journalName.length),
    });
    const reader = definePlugin({
      name: "reader",
      requires: ["provider"],
      validate: (context) => {
        seen.push(`${context.journalName}=${context.use(total)}`);
      },
    });
    await createHost({ plugins: [reader, provider] }).run(twoJournals);
    expect(seen).toEqual(["personal=8", "household=9"]);
  });

  it("reads another journal's service through useIn", async () => {
    let seen = 0;
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, context.journalName.length),
    });
    const reader = definePlugin({
      name: "reader",
      requires: ["provider"],
      validate: (context) => {
        if (context.journalName === "personal") {
          seen = context.useIn("household", total);
        }
      },
    });
    await createHost({ plugins: [reader, provider] }).run(twoJournals);
    expect(seen).toBe(9);
  });

  it("throws from useIn for a journal that is not in the set, naming it", async () => {
    const reader = definePlugin({
      name: "reader",
      validate: (context) => context.useIn("archive", total),
    });
    await expect(createHost({ plugins: [reader] }).run(twoJournals)).rejects.toThrow(
      /journal "archive".*"total"/,
    );
  });

  it("throws from useIn when the service was not provided for that journal, naming both", async () => {
    const onlyPersonal = definePlugin({
      name: "only-personal",
      annotate: (context) => {
        if (context.journalName === "personal") {
          context.provide(total, 1);
        }
      },
    });
    const result = await createHost({ plugins: [onlyPersonal] }).run(twoJournals);
    expect(result.useIn("personal", total)).toBe(1);
    expect(() => result.useIn("household", total)).toThrow(/journal "household".*"total"/);
    expect(() => result.useIn("archive", total)).toThrow(/journal "archive".*"total"/);
  });

  it("runs each phase plugin-major so a later plugin sees every journal's earlier work", async () => {
    const seen: string[] = [];
    const provider = definePlugin({
      name: "provider",
      annotate: (context) => context.provide(total, context.journalName.length),
    });
    const consumer = definePlugin({
      name: "consumer",
      requires: ["provider"],
      annotate: (context) => {
        seen.push(
          `${context.journalName}:${context.use(total)}:${context.useIn("household", total)}`,
        );
      },
    });
    await createHost({ plugins: [consumer, provider] }).run(twoJournals);
    expect(seen).toEqual(["personal:8:9", "household:9:9"]);
  });

  it("visits plugins in order and journals in map order within each plugin, in every phase", async () => {
    const calls: string[] = [];
    const record = (plugin: string, phase: string) => (context: { journalName: string }) => {
      calls.push(`${plugin}:${phase}:${context.journalName}`);
    };
    const first = definePlugin({
      name: "first",
      load: record("first", "load"),
      annotate: record("first", "annotate"),
      validate: record("first", "validate"),
    });
    const second = definePlugin({
      name: "second",
      load: record("second", "load"),
      annotate: record("second", "annotate"),
      validate: record("second", "validate"),
    });
    await createHost({ plugins: [first, second] }).run(twoJournals);
    expect(calls).toEqual([
      "first:load:personal",
      "first:load:household",
      "second:load:personal",
      "second:load:household",
      "first:annotate:personal",
      "first:annotate:household",
      "second:annotate:personal",
      "second:annotate:household",
      "first:validate:personal",
      "first:validate:household",
      "second:validate:personal",
      "second:validate:household",
    ]);
  });

  it("parses the directives of every journal in map order", async () => {
    const seen: string[] = [];
    const plugin = definePlugin({
      name: "accounts",
      directives: { account: (found) => void seen.push(found.argument) },
    });
    await createHost({ plugins: [plugin] }).run(twoJournals);
    expect(seen).toEqual(["Assets:Bank:Checking", "Assets:Bank:Savings"]);
  });

  it("labels each diagnostic with the journal it was found in", async () => {
    const checker = definePlugin({
      name: "checker",
      rules: { odd: { description: "x", severity: "warning" } },
      validate: (context) => context.diagnose("odd", { start: 0, end: 1 }, "Odd"),
    });
    const result = await createHost({ plugins: [checker] }).run(twoJournals);
    expect(result.diagnostics.map((found) => [found.code, found.journal])).toEqual([
      ["core/unclaimed-directive", "personal"],
      ["core/unclaimed-directive", "household"],
      ["checker/odd", "personal"],
      ["checker/odd", "household"],
    ]);
  });

  it("labels a diagnostic from an asynchronous load hook with its journal", async () => {
    const fetcher = definePlugin({
      name: "fetcher",
      rules: { skipped: { description: "x", severity: "warning" } },
      load: async (context) => {
        await nextTimer();
        context.diagnose("skipped", { start: 0, end: 1 }, "Skipped");
      },
    });
    const result = await createHost({ plugins: [accounts, fetcher] }).run(twoJournals);
    expect(result.diagnostics.map((found) => found.journal)).toEqual(["personal", "household"]);
  });

  it("exposes the journal name, its tables and the set's names to every hook context", async () => {
    const seen: string[] = [];
    const inspect =
      (phase: string) =>
      (context: { journalName: string; journalNames: ReadonlySet<string>; tables: unknown }) => {
        seen.push(
          `${phase}:${context.journalName}:${context.tables === twoJournals.journals.get(context.journalName)}:${[...context.journalNames].join("+")}`,
        );
      };
    const plugin = definePlugin({
      name: "inspector",
      load: inspect("load"),
      annotate: inspect("annotate"),
      validate: inspect("validate"),
      reports: {
        inspect: (context) => ({ text: inspect("report")(context) ?? "", rows: [] }),
      },
    });
    const result = await createHost({ plugins: [plugin] }).run(twoJournals);
    result.report("inspect", []);
    expect(seen).toEqual([
      "load:personal:true:personal+household",
      "load:household:true:personal+household",
      "annotate:personal:true:personal+household",
      "annotate:household:true:personal+household",
      "validate:personal:true:personal+household",
      "validate:household:true:personal+household",
      "report:personal:true:personal+household",
    ]);
  });

  it("runs a report against the focus journal and its services", async () => {
    const plugin = definePlugin({
      name: "totals",
      annotate: (context) => context.provide(total, context.journalName.length),
      reports: {
        total: (context) => ({
          text: `${context.journalName}:${context.tables === householdRead.tables}:${context.use(total)}`,
          rows: [],
        }),
      },
    });
    const focusedOnHousehold: JournalSet = { ...twoJournals, focus: "household" };
    const result = await createHost({ plugins: [plugin] }).run(focusedOnHousehold);
    expect(result.report("total", []).text).toBe("household:true:9");
    expect(result.use(total)).toBe(9);
  });

  it("keeps annotations apart across journals", async () => {
    const writer = definePlugin({
      name: "writer",
      directives: { account: (found, context) => context.annotate(found, label, found.argument) },
    });
    const result = await createHost({ plugins: [writer] }).run(twoJournals);
    expect(result.annotation(checking, label)).toBe("Assets:Bank:Checking");
    expect(result.annotation(savings, label)).toBe("Assets:Bank:Savings");
  });

  it("seals the annotate context of the first journal's visit during the second journal's visit", async () => {
    const rules = { late: { description: "x", severity: "warning" } } as const;
    const messages: unknown[] = [];
    const captured: AnnotateContext[] = [];
    const recordFailure = (write: () => void): void => {
      try {
        write();
      } catch (error) {
        messages.push(error instanceof Error ? error.message : error);
      }
    };
    const annotator = definePlugin({
      name: "annotator",
      rules,
      annotate: (context) => {
        if (context.journalName === "personal") {
          captured.push(context);
          return;
        }
        const [first] = captured;
        if (first === undefined) {
          throw new Error("the first journal's context was not captured");
        }
        recordFailure(() => first.diagnose("late", { start: 0, end: 0 }, "Late"));
        recordFailure(() => first.provide(total, 1));
      },
    });
    await createHost({ plugins: [annotator] }).run(twoJournals);
    expect(messages).toEqual([
      'plugin "annotator" called diagnose after its annotate hook returned; a hook may write to its context only while it runs',
      'plugin "annotator" called provide after its annotate hook returned; a hook may write to its context only while it runs',
    ]);
  });

  it("seals the validate context of the first journal's visit during the second journal's visit", async () => {
    const rules = { late: { description: "x", severity: "warning" } } as const;
    const captured: ValidateContext[] = [];
    let thrown: unknown;
    const checker = definePlugin({
      name: "checker",
      rules,
      validate: (context) => {
        if (context.journalName === "personal") {
          captured.push(context);
          return;
        }
        try {
          captured[0]?.diagnose("late", { start: 0, end: 0 }, "Late");
        } catch (error) {
          thrown = error;
        }
      },
    });
    const result = await createHost({ plugins: [checker] }).run(twoJournals);
    expect(thrown).toEqual(
      new Error(
        'plugin "checker" called diagnose after its validate hook returned; a hook may write to its context only while it runs',
      ),
    );
    expect(result.diagnostics.map((found) => found.code)).not.toContain("checker/late");
  });

  it("seals the load context of the first journal's visit while the second journal's load is pending", async () => {
    const { later, messages } = lateWriter();
    const fetcher = definePlugin({
      name: "fetcher",
      load: async (context) => {
        if (context.journalName === "personal") {
          later(() => context.provide(total, 1));
          return;
        }
        await nextTimer();
        await nextTimer();
      },
    });
    const result = await createHost({ plugins: [fetcher] }).run(twoJournals);
    expect(messages()).toEqual([
      'plugin "fetcher" called provide after its load hook settled; await every asynchronous step inside the hook',
    ]);
    expect(() => result.use(total)).toThrow(
      'service "total" has not been provided for this journal',
    );
  });

  it("rejects a set that holds one journal under two names", async () => {
    const aliased = journalSetOf(
      new Map([
        ["personal", personalRead],
        ["copy", personalRead],
      ]),
    );
    await expect(createHost({ plugins: [accounts] }).run(aliased)).rejects.toThrow(
      'The journal set holds one journal under two names, "personal" and "copy"; give each name its own journal',
    );
  });

  it("stops the run when a load hook rejects, before the next journal or plugin", async () => {
    const calls: string[] = [];
    const failing = definePlugin({
      name: "failing",
      load: (context) => {
        calls.push(`failing:load:${context.journalName}`);
        throw new Error("The price source is unreachable");
      },
    });
    const later = definePlugin({
      name: "later",
      requires: ["failing"],
      load: (context) => void calls.push(`later:load:${context.journalName}`),
      annotate: (context) => void calls.push(`later:annotate:${context.journalName}`),
      validate: (context) => void calls.push(`later:validate:${context.journalName}`),
    });
    await expect(createHost({ plugins: [failing, later] }).run(twoJournals)).rejects.toThrow(
      "The price source is unreachable",
    );
    expect(calls).toEqual(["failing:load:personal"]);
  });
});

const createWithDuplicate = () => createHost({ plugins: [named("a"), named("a")] });

describe("HostConfigError", () => {
  it("is named HostConfigError and prefixes its message with the host", () => {
    expect(createWithDuplicate).toThrow(HostConfigError);
    expect(createWithDuplicate).toThrow(
      expect.objectContaining({
        name: "HostConfigError",
        message: 'Cannot create the host:\n  - plugin "a" is loaded more than once',
      }),
    );
  });
});

const setFor = (sources: Readonly<Record<string, string>>, focus: string): JournalSet =>
  journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
const codes = (result: Awaited<ReturnType<ReturnType<typeof createHost>["run"]>>, name: string) =>
  result.diagnostics
    .filter(({ journal: owner }) => owner === name)
    .map(({ code, severity }) => `${code}:${severity}`);

const coreCodes = (
  result: Awaited<ReturnType<ReturnType<typeof createHost>["run"]>>,
  name: string,
) => codes(result, name).filter((code) => code.startsWith("core/"));

describe("frontmatter", () => {
  const seen: { readonly load: Frontmatter[] } = { load: [] };
  const alpha = definePlugin({
    name: "alpha",
    directives: {
      alpha: (entry, context) => context.diagnose("parse-rule", entry, "parse issue"),
    },
    rules: {
      "parse-rule": { description: "Raised while parsing.", severity: "off" },
      "validate-rule": { description: "Raised while validating.", severity: "warning" },
    },
    load: (context) => {
      seen.load.push(context.use(frontmatterKey));
    },
    validate: (context) =>
      context.diagnose(
        "validate-rule",
        { start: 0, end: context.tables.source.length },
        "validate issue",
      ),
    reports: {
      seen: (context) => ({ text: JSON.stringify(context.use(frontmatterKey)), rows: [] }),
    },
  });
  const body = "alpha thing\n";
  const run = (sources: Readonly<Record<string, string>>, config: Partial<Config> = {}) =>
    createHost({ plugins: [alpha], ...config }).run(setFor(sources, Object.keys(sources)[0] ?? ""));

  it("registers every frontmatter code in the rule index so configuration can address it", async () => {
    const rules = Object.fromEntries(
      Object.keys(frontmatterRules).map((code) => [code, "off"]),
    ) as Readonly<Record<string, "off">>;
    const source = "#ledgerlib option alpha depth deep\n#ledgerlib rule alpha/nope error\n";
    expect(
      configRequestIssues({ plugins: [], rules: { "core/frontmatter-nope": "off" } }),
    ).toHaveLength(1);
    expect(coreCodes(await run({ main: source }, { rules }), "main")).toEqual([]);
  });

  it("provides an empty frontmatter for a journal without ledgerlib lines, before the first load hook", async () => {
    seen.load.length = 0;
    const result = await run({ main: body });
    expect(seen.load).toEqual([{ plugins: {}, rules: {} }]);
    expect(result.use(frontmatterKey)).toEqual({ plugins: {}, rules: {} });
    expect(result.report("seen", []).text).toBe('{"plugins":{},"rules":{}}');
  });

  it("provides the validated frontmatter to the load hook and the focus and other journals", async () => {
    seen.load.length = 0;
    const source = "#ledgerlib option alpha depth 2\n#ledgerlib rule alpha/validate-rule error\n";
    const result = await run({ main: source, other: body });
    expect(seen.load[0]).toEqual({
      plugins: { alpha: { depth: 2 } },
      rules: { "alpha/validate-rule": "error" },
    });
    expect(result.useIn("other", frontmatterKey)).toEqual({ plugins: {}, rules: {} });
  });

  it("reports a line it cannot read as an error on that line and applies the others", async () => {
    const source = `#ledgerlib rule alpha/validate-rule loud\n#ledgerlib option alpha depth 2\n${body}`;
    const result = await run({ main: source });
    expect(codes(result, "main")).toEqual([
      "core/frontmatter-invalid-value:error",
      "alpha/validate-rule:warning",
    ]);
    expect(result.use(frontmatterKey)).toEqual({ plugins: { alpha: { depth: 2 } }, rules: {} });
    expect(result.diagnostics[0]?.span).toEqual({ start: 0, end: source.indexOf("\n") });
  });

  it("reports an unknown keyword, a late line and an indented line", async () => {
    const unknown = await run({ main: "#ledgerlib set mcp timeout 60\n" });
    expect(coreCodes(unknown, "main")).toEqual(["core/frontmatter-unknown-keyword:error"]);
    const late = await run({ main: `${body}#ledgerlib rule alpha/validate-rule error\n` });
    expect(coreCodes(late, "main")).toEqual(["core/frontmatter-late-line:error"]);
    expect(codes(late, "main")).toContain("alpha/validate-rule:warning");
    const indented = await run({ main: `${body}    #ledgerlib plugin uses alpha\n` });
    expect(coreCodes(indented, "main")).toEqual(["core/frontmatter-indented-line:error"]);
  });

  it("reports a required plugin the configuration did not load", async () => {
    const result = await run({ main: "#ledgerlib plugin uses beta\n" });
    expect(coreCodes(result, "main")).toEqual(["core/frontmatter-missing-plugin:error"]);
    expect(result.diagnostics[0]?.message).toContain('"beta"');
  });

  it("reports a rule code that no loaded plugin declares", async () => {
    const result = await run({ main: "#ledgerlib rule alpha/nope error\n" });
    expect(coreCodes(result, "main")).toEqual(["core/frontmatter-unknown-rule:error"]);
  });

  it("tightens a rule from the declared default for its own journal only", async () => {
    const tight = "#ledgerlib rule alpha/validate-rule error\n";
    const result = await run({ tight: `${tight}${body}`, plain: body });
    expect(codes(result, "tight")).toContain("alpha/validate-rule:error");
    expect(codes(result, "plain")).toEqual(["alpha/validate-rule:warning"]);
  });

  it("tightens a rule that is off by default so it fires, including during the parse phase", async () => {
    const source = `#ledgerlib rule alpha/parse-rule warning\n${body}`;
    const result = await run({ tight: source, plain: body });
    expect(codes(result, "tight")).toContain("alpha/parse-rule:warning");
    expect(codes(result, "plain")).toEqual(["alpha/validate-rule:warning"]);
  });

  it("tightens relative to the configured severity, not the declared default", async () => {
    const source = "#ledgerlib rule alpha/validate-rule warning\n";
    const result = await run({ main: source }, { rules: { "alpha/validate-rule": "off" } });
    expect(codes(result, "main")).toEqual(["alpha/validate-rule:warning"]);
  });

  it("keeps the configured severity when the frontmatter loosens a stricter configuration", async () => {
    const source = "#ledgerlib rule alpha/validate-rule warning\n";
    const result = await run({ main: source }, { rules: { "alpha/validate-rule": "error" } });
    expect(codes(result, "main")).toEqual([
      "core/frontmatter-loosened-rule:warning",
      "alpha/validate-rule:error",
    ]);
  });

  it("warns for a looser setting and keeps the configured severity", async () => {
    const source = "#ledgerlib rule alpha/validate-rule off\n";
    const result = await run({ main: source });
    expect(codes(result, "main")).toEqual([
      "core/frontmatter-loosened-rule:warning",
      "alpha/validate-rule:warning",
    ]);
    expect(result.diagnostics[0]?.message).toContain('"warning"');
  });

  it("stays silent for a setting equal to the configured severity", async () => {
    const source = "#ledgerlib rule alpha/validate-rule warning\n";
    expect(codes(await run({ main: source }), "main")).toEqual(["alpha/validate-rule:warning"]);
  });

  it("does not reject the run for a very long list of repeated rule lines", async () => {
    const repeats = 20_000;
    const source = "#ledgerlib rule alpha/validate-rule error\n".repeat(repeats);
    expect(parse(source).diagnostics).toEqual([]);
    const result = await createHost({ plugins: [] }).run(setFor({ main: source }, "main"));
    expect(codes(result, "main")).toEqual([
      ...Array.from({ length: repeats - 1 }, () => "core/frontmatter-repeated:warning"),
      "core/frontmatter-unknown-rule:error",
    ]);
  });

  it("keeps the first value of a rule set twice to different severities", async () => {
    const source =
      "#ledgerlib rule alpha/validate-rule error\n#ledgerlib rule alpha/validate-rule off\n";
    expect(codes(await run({ main: source }), "main")).toEqual([
      "core/frontmatter-conflict:error",
      "alpha/validate-rule:error",
    ]);
  });

  it("holds the tighten-only policy on a line that loosens", async () => {
    const source = "#ledgerlib rule alpha/validate-rule off\n";
    const result = await run({ main: source }, { rules: { "alpha/validate-rule": "error" } });
    expect(codes(result, "main")).toEqual([
      "core/frontmatter-loosened-rule:warning",
      "alpha/validate-rule:error",
    ]);
  });

  it("tightens a core rule for its journal only", async () => {
    const grocer =
      "2024-01-02 Grocer\n    Expenses:Food    1.000,50 EUR\n    Assets:Bank:Checking\n";
    const tight = parse(`#ledgerlib rule core/number-format-from-default error\n${grocer}`, {
      decimalMark: ",",
    });
    const plain = parse(grocer, { decimalMark: "," });
    const result = await createHost({ plugins: [] }).run({
      focus: "tight",
      journals: new Map([
        ["tight", tight.tables],
        ["plain", plain.tables],
      ]),
    });
    expect(codes(result, "tight")).toEqual(["core/number-format-from-default:error"]);
    expect(codes(result, "plain")).toEqual(["core/number-format-from-default:warning"]);
  });

  it("applies each journal of a set its own ledgerlib lines, whichever is the focus", async () => {
    const sources = {
      strict: `#ledgerlib rule alpha/validate-rule error\n${body}`,
      lenient: body,
    };
    const strictFirst = await run(sources);
    const lenientFirst = await createHost({ plugins: [alpha] }).run(setFor(sources, "lenient"));
    for (const result of [strictFirst, lenientFirst]) {
      expect(codes(result, "strict")).toEqual(["alpha/validate-rule:error"]);
      expect(codes(result, "lenient")).toEqual(["alpha/validate-rule:warning"]);
    }
  });

  it("silences each frontmatter diagnostic that configuration turns off", async () => {
    const cases: readonly (readonly [string, string])[] = [
      ["core/frontmatter-unknown-keyword", "#ledgerlib set mcp timeout 60\n"],
      ["core/frontmatter-invalid-line", "#ledgerlib plugin alpha\n"],
      ["core/frontmatter-invalid-value", "#ledgerlib option alpha depth deep\n"],
      ["core/frontmatter-late-line", `${body}#ledgerlib plugin uses alpha\n`],
      ["core/frontmatter-indented-line", `${body}  #ledgerlib plugin uses alpha\n`],
      [
        "core/frontmatter-conflict",
        "#ledgerlib option alpha depth 1\n#ledgerlib option alpha depth 2\n",
      ],
      ["core/frontmatter-repeated", "#ledgerlib plugin uses alpha\n#ledgerlib plugin uses alpha\n"],
      ["core/frontmatter-near-miss", "# ledgerlib plugin uses alpha\n"],
      ["core/frontmatter-missing-plugin", "#ledgerlib plugin uses beta\n"],
      ["core/frontmatter-unknown-rule", "#ledgerlib rule alpha/nope error\n"],
      ["core/frontmatter-loosened-rule", "#ledgerlib rule alpha/validate-rule off\n"],
    ];
    for (const [code, source] of cases) {
      const loud = await run({ main: source });
      expect(coreCodes(loud, "main").map((entry) => entry.split(":")[0])).toContain(code);
      expect(coreCodes(await run({ main: source }, { rules: { [code]: "off" } }), "main")).toEqual(
        [],
      );
    }
  });
});

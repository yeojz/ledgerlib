import { builtinPlugins } from "./builtin-plugins.js";
import { createHost, definePlugin, parse, type Plugin } from "@ledgerlib/core";
import { ledgerlib } from "@ledgerlib/plugins";
import { describe, expect, it } from "vitest";
import { buildConfig as buildCoded, importRefusedCode } from "./build-config.js";
import type { ConfigDisable, ConfigImport, JournalsLines } from "./read-config-file.js";

/** The build, with its issues as their messages, which most of these tests compare. */
async function buildConfig(
  ...args: Parameters<typeof buildCoded>
): Promise<
  | Extract<Awaited<ReturnType<typeof buildCoded>>, { ok: true }>
  | { readonly ok: false; readonly issues: readonly string[] }
> {
  const built = await buildCoded(...args);
  return built.ok ? built : { ok: false, issues: built.issues.map(({ message }) => message) };
}

const configPath = "/home/example/books/config.ledgerlib";
const validShape = { name: "x", requires: [], directives: {}, rules: {}, reports: {} };
const taxPlugin: Plugin = definePlugin({ name: "tax" });
const taxPluginWithOptions: Plugin = definePlugin({
  name: "tax",
  options: { names: ["year-end"], apply: () => ({ value: 1, store: () => undefined }) },
});

type Given = Omit<Partial<JournalsLines>, "imports" | "disables"> & {
  readonly imports?: readonly string[];
  readonly disables?: readonly string[];
};

/** The lines of a config: imports from line 1, then disables, then option lines at line 100 and on. */
function journalsWith(given: Given): JournalsLines {
  const imports: ConfigImport[] = (given.imports ?? []).map((specifier, index) => ({
    specifier,
    line: index + 1,
  }));
  const disables: ConfigDisable[] = (given.disables ?? []).map((name, index) => ({
    name,
    line: imports.length + index + 1,
  }));
  const plugins = given.plugins ?? {};
  return {
    plugins,
    rules: given.rules ?? {},
    imports,
    disables,
    optionLines:
      given.optionLines ??
      new Map(
        Object.entries(plugins).map(([name, options], index) => [
          name,
          new Map(Object.keys(options).map((key, at) => [key, 100 + 10 * index + at])),
        ]),
      ),
    ruleLines:
      given.ruleLines ??
      new Map(Object.keys(given.rules ?? {}).map((code, index) => [code, 200 + index])),
    ...(given.decimalsMax === undefined ? {} : { decimalsMax: given.decimalsMax }),
  };
}

function failure(code: string): Error {
  return Object.assign(new Error(`engine detail for ${code}`), { code });
}

function importFrom(
  packages: Readonly<Record<string, unknown>>,
): (specifier: string) => Promise<unknown> {
  return (specifier) => {
    if (!(specifier in packages)) {
      return Promise.reject(failure("MODULE_NOT_FOUND"));
    }
    return Promise.resolve(packages[specifier]);
  };
}

const importAlwaysFailing =
  (error: unknown): ((specifier: string) => Promise<unknown>) =>
  () =>
    Promise.reject(error);

const namesOf = (built: Awaited<ReturnType<typeof buildConfig>>) =>
  built.ok ? built.config.plugins.map((plugin) => plugin.name) : built.issues;

const allBuiltins = [...builtinPlugins.keys()];

/** A thenable whose `then` returns another, `depth` times, and then a rejected promise. */
function thenablesDeep(depth: number): unknown {
  return {
    // oxlint-disable-next-line unicorn/no-thenable
    then: () =>
      depth === 0 ? Promise.reject(new Error("engine detail")) : thenablesDeep(depth - 1),
  };
}

describe("buildConfig", () => {
  it("uses every built-in in their listed order when nothing is disabled", async () => {
    const built = await buildConfig(journalsWith({}), importFrom({}), configPath);
    expect(built).toEqual({
      ok: true,
      config: { plugins: [...builtinPlugins.values()], rules: {}, options: {} },
    });
  });

  it("leaves out each built-in a disable line names, and nothing else", async () => {
    const built = await buildConfig(
      journalsWith({ disables: ["format", "instruments"] }),
      importFrom({}),
      configPath,
    );
    expect(namesOf(built)).toEqual(
      allBuiltins.filter((name) => name !== "format" && name !== "instruments"),
    );
  });

  it("disables journal-references beside the balance and register, which alone require it", async () => {
    const disables = ["balance", "register", "journal-references"];
    const built = await buildConfig(journalsWith({ disables }), importFrom({}), configPath);
    expect(namesOf(built)).toEqual(allBuiltins.filter((name) => !disables.includes(name)));
  });

  it("refuses disabling a built-in that loaded plugins require, an import among them, after the imports", async () => {
    const needsLots = definePlugin({ name: "lot-report", requires: ["lots"] });
    const built = await buildConfig(
      journalsWith({ imports: ["./lot-report.js"], disables: ["lots"] }),
      importFrom({ "./lot-report.js": { default: () => needsLots } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 2: The plugin "lots" cannot be disabled alone, because the loaded plugins "instruments" and "lot-report" require it. Disable them too, or remove this line.',
      ],
    });
  });
  it("refuses disabling the uuid plugin after the imports, unless an import of that name replaces it", async () => {
    const replacement = definePlugin({ name: "uuid", requires: ["tags"] });
    const replaced = await buildCoded(
      journalsWith({ imports: ["./uuid.js"], disables: ["uuid"] }),
      importFrom({ "./uuid.js": { default: () => replacement } }),
      configPath,
    );
    expect(replaced.ok).toBe(true);
    const unreplaced = await buildCoded(
      journalsWith({ imports: ["./tax.js"], disables: ["uuid"] }),
      importFrom({ "./tax.js": { default: () => taxPlugin } }),
      configPath,
    );
    expect(unreplaced.ok ? [] : unreplaced.issues).toEqual([
      {
        code: "config/guarded-rule",
        message:
          'Line 2: The plugin "uuid" cannot be disabled: its rule "uuid/duplicate-uuid" has a floor of "error", because ledger reads two transactions of one uuid as one, and with the plugin off nothing would say so. Import a plugin named "uuid" in its place, or remove this line.',
      },
    ]);
  });

  it("allows disabling a built-in whose dependants are all disabled too", async () => {
    const built = await buildConfig(
      journalsWith({ disables: ["instruments", "lots"] }),
      importFrom({}),
      configPath,
    );
    expect(built.ok).toBe(true);
  });

  it("loads an import in place of a disabled built-in of the same name, which satisfies its dependants, in any order", async () => {
    const replacement = definePlugin({ name: "prices", requires: ["tags"] });
    for (const lines of [
      journalsWith({ imports: ["@example.com/ledgerlib-prices"], disables: ["prices"] }),
      {
        ...journalsWith({}),
        imports: [{ specifier: "@example.com/ledgerlib-prices", line: 2 }],
        disables: [{ name: "prices", line: 1 }],
      },
    ]) {
      const built = await buildConfig(
        lines,
        importFrom({ "@example.com/ledgerlib-prices": { default: () => replacement } }),
        configPath,
      );
      expect(built.ok && built.config.plugins.filter((plugin) => plugin.name === "prices")).toEqual(
        [replacement],
      );
    }
  });

  it("refuses an import that provides a built-in's name without a disable line for it", async () => {
    const clash = definePlugin({ name: "prices" });
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/ledgerlib-prices"] }),
      importFrom({ "@example.com/ledgerlib-prices": { default: () => clash } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The import "@example.com/ledgerlib-prices" provides a plugin named "prices", which is a built-in plugin. To load it in place of the built-in, add #ledgerlib plugin disable prices; otherwise remove this line.',
      ],
    });
  });

  it("refuses two imports that provide the same plugin name", async () => {
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/tax-a", "./tax.js"] }),
      importFrom({
        "@example.com/tax-a": { default: () => taxPlugin },
        "./tax.js": { default: () => taxPlugin },
      }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 2: The import "./tax.js" provides a plugin named "tax", which the import "@example.com/tax-a" on line 1 already provides. Remove one of the two lines.',
      ],
    });
  });

  it("appends imported plugins after the built-ins, a file as a package", async () => {
    const payees = definePlugin({ name: "payees" });
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/ledgerlib-tax", "./payees.js"] }),
      importFrom({
        "@example.com/ledgerlib-tax": { default: () => taxPlugin },
        "./payees.js": { default: () => payees },
      }),
      configPath,
    );
    expect(built.ok && built.config.plugins.slice(-2)).toEqual([taxPlugin, payees]);
    expect(built.ok && built.config.plugins).toHaveLength(builtinPlugins.size + 2);
  });

  it("passes plugin options and rules through", async () => {
    const built = await buildConfig(
      journalsWith({
        imports: ["@example.com/ledgerlib-tax"],
        plugins: { tax: { "year-end": "12-31" } },
        rules: { "accounts/undeclared-account": "off" },
      }),
      importFrom({ "@example.com/ledgerlib-tax": { default: () => taxPluginWithOptions } }),
      configPath,
    );
    expect(built.ok && built.config).toMatchObject({
      options: { tax: { "year-end": "12-31" } },
      rules: { "accounts/undeclared-account": "off" },
    });
  });

  it("passes the decimals cap through, and leaves it out when no line sets it", async () => {
    const capped = await buildConfig(journalsWith({ decimalsMax: 8 }), importFrom({}), configPath);
    expect(capped.ok && capped.config.decimalsMax).toBe(8);
    const unset = await buildConfig(journalsWith({}), importFrom({}), configPath);
    expect(unset.ok && "decimalsMax" in unset.config).toBe(false);
  });

  it("reports a package that is not installed", async () => {
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/missing"] }),
      importFrom({}),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: Cannot find the package "@example.com/missing". Install it in the project that holds /home/example/books/config.ledgerlib, or remove this import line.',
      ],
    });
  });

  it("reports a package whose exports cannot be resolved", async () => {
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/closed"] }),
      importAlwaysFailing(failure("ERR_PACKAGE_PATH_NOT_EXPORTED")),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The package "@example.com/closed" has no entry point that can be loaded. The package must export one under the "default" or "require" condition.',
      ],
    });
  });

  it("reports an import the importer refused in its own words", async () => {
    const refusal = Object.assign(new Error("The file ./x.js is outside the folder."), {
      code: importRefusedCode,
    });
    const built = await buildConfig(
      journalsWith({ imports: ["./x.js"] }),
      importAlwaysFailing(refusal),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: ["Line 1: The file ./x.js is outside the folder."],
    });
  });

  it.each([
    ["an error with another code", failure("ERR_SOMETHING")],
    ["an error without a code", new Error("secret path /srv/x")],
    ["a thrown string", "boom"],
    ["a thrown null", null],
    ["a refusal code without a message", { code: importRefusedCode }],
  ])(
    "reports an import that fails while loading, for %s, without echoing the cause",
    async (_label, error) => {
      const built = await buildConfig(
        journalsWith({ imports: ["@example.com/broken"] }),
        importAlwaysFailing(error),
        configPath,
      );
      expect(built).toEqual({
        ok: false,
        issues: [
          'Line 1: The import "@example.com/broken" failed while loading. Check that it is a ledgerlib plugin built for this version.',
        ],
      });
    },
  );

  it.each([
    ["a value that is not an object", 3],
    ["a value without a name", { requires: [], directives: {}, rules: {}, reports: {} }],
    ["a value without requires", { name: "x", directives: {}, rules: {}, reports: {} }],
    ["a value without directives", { name: "x", requires: [], rules: {}, reports: {} }],
    ["a value without rules", { name: "x", requires: [], directives: {}, reports: {} }],
    ["a value without reports", { name: "x", requires: [], directives: {}, rules: {} }],
    ["a value whose requires holds a number", { ...validShape, requires: [1] }],
    ["a value whose directive is not a function", { ...validShape, directives: { x: 1 } }],
    ["a value whose report is not a function", { ...validShape, reports: { x: "no" } }],
    ["a value whose rule is not an object", { ...validShape, rules: { x: 1 } }],
    ["a value whose rule is empty", { ...validShape, rules: { x: {} } }],
    [
      "a value whose rule has no severity",
      { ...validShape, rules: { x: { description: "Invalid journal" } } },
    ],
    [
      "a value whose rule has an unknown severity",
      { ...validShape, rules: { x: { description: "Invalid journal", severity: "errorr" } } },
    ],
    [
      "a value whose rule has no description",
      { ...validShape, rules: { x: { severity: "error" } } },
    ],
    ["a value whose options lack apply", { ...validShape, options: { names: [] } }],
    ["a value whose options lack names", { ...validShape, options: { apply: () => ({}) } }],
    [
      "a value whose option names are one string",
      { ...validShape, options: { names: "year-end", apply: () => ({}) } },
    ],
    [
      "a value whose option names hold a number",
      { ...validShape, options: { names: [1], apply: () => ({}) } },
    ],
    ["a value whose load is not a function", { ...validShape, load: 1 }],
    ["a value whose annotate is not a function", { ...validShape, annotate: "x" }],
    ["a value whose validate is not a function", { ...validShape, validate: {} }],
    ["a value whose directives is an array", { ...validShape, directives: [] }],
  ])("reports an import whose factory returns %s as not a plugin", async (_label, returned) => {
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/odd"] }),
      importFrom({ "@example.com/odd": { default: () => returned } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The plugin factory that the import "@example.com/odd" exports did not return a plugin. It must return what ledgerlib.definePlugin gives.',
      ],
    });
  });

  it.each([
    ["no default export", {}],
    ["a default that is a number", { default: 3 }],
    ["a plugin object as its default", { default: taxPlugin }],
    ["a module that is not an object", "tax"],
  ])("refuses an import with %s, showing the factory form", async (_label, namespace) => {
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/odd"] }),
      importFrom({ "@example.com/odd": namespace }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The import "@example.com/odd" does not export a plugin factory as its default. Its default export must be a function that takes the ledgerlib API and returns the plugin, as in: export default (ledgerlib) => ledgerlib.definePlugin({ name: "my-plugin" }).',
      ],
    });
  });

  it("calls each factory once, with the ledgerlib API", async () => {
    const calls: unknown[][] = [];
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/ledgerlib-tax"] }),
      importFrom({
        "@example.com/ledgerlib-tax": {
          default: (...args: unknown[]) => {
            calls.push(args);
            return taxPlugin;
          },
        },
      }),
      configPath,
    );
    expect(namesOf(built)).toEqual([...allBuiltins, "tax"]);
    expect(calls).toEqual([[ledgerlib]]);
    expect(calls[0]?.[0]).toBe(ledgerlib);
  });

  it("reports a factory that throws, on its import line, without its message", async () => {
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({
        "./tax.js": {
          default: () => {
            throw new Error("engine detail");
          },
        },
      }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The plugin factory that the import "./tax.js" exports threw while making its plugin. Check that it is a ledgerlib plugin built for this version.',
      ],
    });
  });

  it.each([
    ["an async factory that resolves to a plugin", async () => validShape],
    [
      "an async factory that rejects",
      async () => {
        throw new Error("engine detail");
      },
    ],
    // These stand in for a plugin's factory that returns a thenable of its own making.
    // oxlint-disable-next-line unicorn/no-thenable
    ["a factory that returns a thenable", () => ({ then: () => undefined })],
    [
      "a factory that returns a thenable whose then throws",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        then: () => {
          throw new Error("engine detail");
        },
      }),
    ],
    [
      "a factory that returns a thenable whose async then rejects",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        async then() {
          throw new Error("engine detail");
        },
      }),
    ],
    [
      "a factory that returns a thenable whose async then calls back with a plugin",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        async then(onFulfilled: (value: unknown) => unknown) {
          await onFulfilled(validShape);
        },
      }),
    ],
    [
      "a factory that returns a thenable whose then rejects through what it returns",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        then: () => Promise.reject(new Error("engine detail")),
      }),
    ],
    ...[0, 1, 2, 3].map((depth): [string, () => unknown] => [
      `a factory that returns thenables ${depth} deep before a then that rejects`,
      () => thenablesDeep(depth),
    ]),
    [
      "a rejected promise whose then is not a function",
      () =>
        // oxlint-disable-next-line unicorn/no-thenable
        Object.defineProperty(Promise.reject(new Error("plugin failed")), "then", { value: null }),
    ],
    [
      "a factory that returns a thenable whose then returns a rejected promise whose then is not a function",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        then: () =>
          // oxlint-disable-next-line unicorn/no-thenable
          Object.defineProperty(Promise.reject(new Error("plugin failed")), "then", {
            value: null,
          }),
      }),
    ],
    [
      "a factory that returns a proxy with a then whose prototype throws when it is asked for",
      () =>
        new Proxy(
          {},
          {
            get: (_target, key) => (key === "then" ? () => undefined : undefined),
            getPrototypeOf: () => {
              throw new Error("engine detail");
            },
          },
        ),
    ],
  ])(
    "refuses %s as returning a promise, and leaves no rejection unhandled",
    async (_label, factory) => {
      const unhandled: unknown[] = [];
      const listener = (reason: unknown) => {
        unhandled.push(reason);
      };
      process.on("unhandledRejection", listener);
      try {
        const built = await buildConfig(
          journalsWith({ imports: ["./tax.js"] }),
          importFrom({ "./tax.js": { default: factory } }),
          configPath,
        );
        expect(built).toEqual({
          ok: false,
          issues: [
            'Line 1: The plugin factory that the import "./tax.js" exports returned a promise. A factory returns the plugin itself, at once, so it cannot be async.',
          ],
        });
        // A rejection nobody handles is reported once the microtasks of this turn have run.
        await new Promise((settled) => {
          setImmediate(settled);
        });
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", listener);
      }
    },
  );

  it.each([
    [
      "a then that throws when it is read",
      () => ({
        // oxlint-disable-next-line unicorn/no-thenable
        get then() {
          throw new Error("engine detail");
        },
      }),
    ],
    [
      "a name that throws when it is read",
      () => ({
        ...validShape,
        get name() {
          throw new Error("engine detail");
        },
      }),
    ],
  ])(
    "refuses a factory's value with %s, on its import line, without its message",
    async (_label, factory) => {
      const built = await buildConfig(
        journalsWith({ imports: ["./tax.js"] }),
        importFrom({ "./tax.js": { default: factory } }),
        configPath,
      );
      expect(built).toEqual({
        ok: false,
        issues: [
          'Line 1: The plugin factory that the import "./tax.js" exports returned a value that fails when it is read. It must return what ledgerlib.definePlugin gives.',
        ],
      });
    },
  );

  it("reports a module whose default export fails when it is read as failing while loading", async () => {
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({
        "./tax.js": {
          get default() {
            throw new Error("engine detail");
          },
        },
      }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The import "./tax.js" failed while loading. Check that it is a ledgerlib plugin built for this version.',
      ],
    });
  });

  // A promise whose then fails before it can attach a handler: the factory's own rejection can then
  // be handled by nobody while the failure lasts, so each case fails only while the host settles it,
  // and the test handles the rejection afterwards. The host must still refuse it on its import line.
  it.each([
    [
      "a rejected promise whose constructor throws when it is read",
      (hostile: { active: boolean }) =>
        Object.defineProperty(Promise.reject(new Error("the plugin's own")), "constructor", {
          get: () => {
            if (hostile.active) {
              throw new Error("engine detail");
            }
            return Promise;
          },
        }),
    ],
    [
      "a rejected promise whose species throws when it is made",
      (hostile: { active: boolean }) => {
        class Hostile extends Promise<unknown> {
          static override get [Symbol.species](): PromiseConstructor {
            if (hostile.active) {
              throw new Error("engine detail");
            }
            return Promise;
          }
        }
        return Hostile.reject(new Error("the plugin's own"));
      },
    ],
  ])("refuses %s as returning a promise, on its import line", async (_label, make) => {
    const hostile = { active: true };
    const made = make(hostile);
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({ "./tax.js": { default: () => made } }),
      configPath,
    );
    hostile.active = false;
    await made.then(
      () => undefined,
      () => undefined,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The plugin factory that the import "./tax.js" exports returned a promise. A factory returns the plugin itself, at once, so it cannot be async.',
      ],
    });
  });

  it("reads each field of the plugin once, inside its guard, so a getter cannot fail a later read", async () => {
    let reads = 0;
    const flaky = {
      ...validShape,
      get name() {
        reads += 1;
        if (reads > 1) {
          throw new Error("engine detail");
        }
        return "flaky";
      },
    };
    const built = await buildConfig(
      journalsWith({ imports: ["./flaky.js"] }),
      importFrom({ "./flaky.js": { default: () => flaky } }),
      configPath,
    );
    expect(namesOf(built)).toEqual([...allBuiltins, "flaky"]);
    expect(reads).toBe(1);
  });

  it("keeps a plugin's own members, so a hook the host calls as a method sees them through this", async () => {
    const seen: unknown[] = [];
    const withExtra = {
      ...validShape,
      name: "extra",
      extra: 7,
      validate(this: { readonly extra?: number }) {
        seen.push(this.extra);
      },
    };
    const built = await buildConfig(
      journalsWith({ imports: ["./extra.js"] }),
      importFrom({ "./extra.js": { default: () => withExtra } }),
      configPath,
    );
    if (!built.ok) {
      throw new Error(built.issues.join(" "));
    }
    await createHost(built.config).run({
      focus: "main",
      journals: new Map([["main", parse("").tables]]),
    });
    expect(seen).toEqual([7]);
  });

  it("copies an own __proto__ key as a member, never as the copy's prototype", async () => {
    let reads = 0;
    const inherited = {
      get load() {
        reads += 1;
        if (reads > 1) {
          throw new Error("engine detail");
        }
        return undefined;
      },
    };
    const protoish = { ...validShape, name: "protoish" };
    Object.defineProperty(protoish, "__proto__", {
      value: inherited,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    const built = await buildConfig(
      journalsWith({ imports: ["./protoish.js"] }),
      importFrom({ "./protoish.js": { default: () => protoish } }),
      configPath,
    );
    if (!built.ok) {
      throw new Error(built.issues.join(" "));
    }
    const loaded = built.config.plugins.at(-1);
    expect(loaded?.name).toBe("protoish");
    expect(Object.getPrototypeOf(loaded)).toBe(Object.prototype);
    await createHost(built.config).run({
      focus: "main",
      journals: new Map([["main", parse("").tables]]),
    });
    expect(reads).toBeLessThanOrEqual(1);
  });

  it("copies an own __proto__ key inside options as a member, never as the options' prototype", async () => {
    let reads = 0;
    const inherited = {
      get journalOnly() {
        reads += 1;
        if (reads > 1) {
          throw new Error("engine detail");
        }
        return undefined;
      },
    };
    const options = { names: [], apply: () => ({ value: 1, store: () => undefined }) };
    Object.defineProperty(options, "__proto__", {
      value: inherited,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    const built = await buildConfig(
      journalsWith({ imports: ["./optioned.js"] }),
      importFrom({
        "./optioned.js": { default: () => ({ ...validShape, name: "optioned", options }) },
      }),
      configPath,
    );
    if (!built.ok) {
      throw new Error(built.issues.join(" "));
    }
    const loaded = built.config.plugins.at(-1);
    expect(loaded?.name).toBe("optioned");
    expect(Object.getPrototypeOf(loaded?.options)).toBe(Object.prototype);
    await createHost(built.config).run({
      focus: "main",
      journals: new Map([["main", parse("").tables]]),
    });
    expect(reads).toBeLessThanOrEqual(1);
  });

  it("keeps the core's brand on the plugin it loads, so another copy's plugin is still refused", async () => {
    const own = definePlugin({ name: "tax" });
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({ "./tax.js": { default: () => own } }),
      configPath,
    );
    expect(namesOf(built)).toEqual([...allBuiltins, "tax"]);
  });

  it("hands a refused thenable a callable handler for each outcome, which it may call later", async () => {
    const handlers: string[] = [];
    let called: Promise<void> = Promise.resolve();
    const thenable = {
      // oxlint-disable-next-line unicorn/no-thenable
      then: (
        onFulfilled: (value: unknown) => unknown,
        onRejected: (reason: unknown) => unknown,
      ) => {
        handlers.push(typeof onFulfilled, typeof onRejected);
        called = new Promise((done) => {
          setTimeout(() => {
            try {
              onFulfilled(validShape);
              onRejected(new Error("engine detail"));
            } finally {
              done();
            }
          }, 0);
        });
      },
    };
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({ "./tax.js": { default: () => thenable } }),
      configPath,
    );
    expect(built.ok).toBe(false);
    await called;
    expect(handlers).toEqual(["function", "function"]);
  });

  it("accepts a plugin that has every optional member", async () => {
    const full = {
      name: "full",
      requires: ["accounts"],
      directives: { x: () => undefined },
      rules: { y: { description: "d", severity: "warning" } },
      reports: { z: () => ({ text: "", rows: [] }) },
      options: { names: [], apply: () => ({ value: 1, store: () => undefined }) },
      load: () => undefined,
      annotate: () => undefined,
      validate: () => undefined,
    };
    const built = await buildConfig(
      journalsWith({ imports: ["@example.com/full"] }),
      importFrom({ "@example.com/full": { default: () => full } }),
      configPath,
    );
    // The host loads a copy of the plugin read once, holding every member the factory's value had.
    expect(built.ok && built.config.plugins.at(-1)).toEqual(full);
  });

  it("refuses an imported plugin's options it does not read, each on its own line, when the config is read", async () => {
    const payees = definePlugin({
      name: "payees",
      options: { names: ["top"], apply: () => ({ value: 1, store: () => undefined }) },
    });
    const built = await buildConfig(
      journalsWith({
        imports: ["./payees.js"],
        plugins: { payees: { top: 2, nokey: 2, other: 1 } },
      }),
      importFrom({ "./payees.js": { default: () => payees } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 101: The plugin "payees" has no option "nokey". Remove the line; its options are "top".',
        'Line 102: The plugin "payees" has no option "other". Remove the line; its options are "top".',
      ],
    });
  });

  it("refuses options, after the imports, for a plugin no import provides and for an imported plugin that takes none", async () => {
    const built = await buildConfig(
      journalsWith({
        imports: ["@example.com/ledgerlib-tax"],
        disables: ["format"],
        plugins: { payees: { top: 2 }, tax: { a: 1 } },
      }),
      importFrom({ "@example.com/ledgerlib-tax": { default: () => taxPlugin } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 100: The config sets options for the plugin "payees", which is not loaded. Import a plugin named "payees", or remove its option lines.',
        'Line 110: The plugin "tax" takes no options. Remove its option lines.',
      ],
    });
  });

  it("refuses an imported plugin that requires a plugin nothing loads, on its import line", async () => {
    const needs = definePlugin({ name: "needszzz", requires: ["zzz", "accounts"] });
    const built = await buildConfig(
      journalsWith({ imports: ["./needs.js"] }),
      importFrom({ "./needs.js": { default: () => needs } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The import "./needs.js" provides the plugin "needszzz", which requires the plugin "zzz", and nothing loads it. Import a plugin named "zzz", remove its disable line, or remove this import line.',
      ],
    });
  });

  it("checks the rules an import may declare once it is loaded, accepting its own and refusing others", async () => {
    const tax = definePlugin({
      name: "tax",
      rules: { late: { description: "A late payment.", severity: "warning" } },
    });
    const built = await buildConfig(
      journalsWith({ imports: ["./tax.js"], rules: { "tax/late": "error", "tax/nope": "off" } }),
      importFrom({ "./tax.js": { default: () => tax } }),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 201: There is no rule "tax/nope" for a loaded plugin or the core. Fix the code, or load the plugin that declares it.',
      ],
    });
    const good = await buildConfig(
      journalsWith({ imports: ["./tax.js"], rules: { "tax/late": "error" } }),
      importFrom({ "./tax.js": { default: () => tax } }),
      configPath,
    );
    expect(good.ok).toBe(true);
  });

  it("gives any other refusal of the host, which names no line, after every line issue is gone", async () => {
    const clash = definePlugin({ name: "core-like", directives: { account: () => undefined } });
    const built = await buildConfig(
      journalsWith({ imports: ["./clash.js"] }),
      importFrom({ "./clash.js": { default: () => clash } }),
      configPath,
    );
    expect(built.ok).toBe(false);
    expect(built.ok ? [] : built.issues.every((issue) => !issue.startsWith("Line "))).toBe(true);
  });

  it("lists every issue in line order", async () => {
    const payees = definePlugin({ name: "payees" });
    const built = await buildConfig(
      {
        ...journalsWith({ plugins: { payees: { a: 1 } } }),
        imports: [
          { specifier: "./payees.js", line: 3 },
          { specifier: "@example.com/missing", line: 7 },
        ],
        optionLines: new Map([["payees", new Map([["a", 5]])]]),
      },
      importFrom({ "./payees.js": { default: () => payees } }),
      configPath,
    );
    expect(built.ok ? [] : built.issues.map((issue) => issue.slice(0, 7))).toEqual([
      "Line 5:",
      "Line 7:",
    ]);
  });

  it.each(["core", "include", "__proto__"])(
    "refuses an import whose plugin is named %j, a name the host refuses, on its import line",
    async (name) => {
      const built = await buildConfig(
        journalsWith({ imports: ["./named.js"] }),
        importFrom({ "./named.js": { default: () => ({ ...validShape, name }) } }),
        configPath,
      );
      expect(built).toEqual({
        ok: false,
        issues: [
          `Line 1: The import "./named.js" provides a plugin named ${JSON.stringify(name)}, a name no plugin may have: it is reserved, or not lowercase letters, digits and single hyphens. Rename the plugin, or remove this line.`,
        ],
      });
    },
  );

  it("after a failed import, still checks the options and rules of the imports that loaded, and only those", async () => {
    const ruled = definePlugin({
      name: "ruled",
      rules: { late: { description: "A late payment.", severity: "warning" } },
      options: { names: ["top"], apply: () => ({ value: 1, store: () => undefined }) },
    });
    const built = await buildConfig(
      journalsWith({
        imports: ["./throws.js", "./ruled.js"],
        plugins: { ruled: { nokey: 1 }, other: { a: 1 } },
        rules: { "ruled/nope": "off", "other/x": "off", "ruled/late": "error" },
      }),
      (specifier) =>
        specifier === "./ruled.js"
          ? Promise.resolve({ default: () => ruled })
          : Promise.reject(new Error("boom")),
      configPath,
    );
    expect(built).toEqual({
      ok: false,
      issues: [
        'Line 1: The import "./throws.js" failed while loading. Check that it is a ledgerlib plugin built for this version.',
        'Line 100: The plugin "ruled" has no option "nokey". Remove the line; its options are "top".',
        'Line 200: There is no rule "ruled/nope" for a loaded plugin or the core. Fix the code, or load the plugin that declares it.',
      ],
    });
  });

  it("after a failed import, leaves the rules of a loaded import that needs another plugin unjudged", async () => {
    const needs = definePlugin({
      name: "needs",
      requires: ["missing-one"],
      rules: { late: { description: "A late payment.", severity: "warning" } },
    });
    const built = await buildConfig(
      journalsWith({ imports: ["./throws.js", "./needs.js"], rules: { "needs/late": "off" } }),
      (specifier) =>
        specifier === "./needs.js"
          ? Promise.resolve({ default: () => needs })
          : Promise.reject(new Error("boom")),
      configPath,
    );
    expect(built.ok ? [] : built.issues).toEqual([
      'Line 1: The import "./throws.js" failed while loading. Check that it is a ledgerlib plugin built for this version.',
    ]);
  });
});

describe("a config naming a number format refusal", () => {
  it.each([
    "syntax/number-format-late",
    "syntax/number-format-conflict",
    "syntax/number-format-after-amount",
    "syntax/number-format-in-part",
  ])("is refused, as %s is the parser's, which no config loosens", async (code) => {
    const built = await buildConfig(
      journalsWith({ rules: { [code]: "off" } }),
      importFrom({}),
      configPath,
    );
    expect(built.ok).toBe(false);
    expect(built.ok ? [] : built.issues).toEqual([
      expect.stringContaining(`rule setting ${JSON.stringify(code)} is neither`),
    ]);
  });
});

describe("the code of an issue found after the imports", () => {
  it("is config/guarded-rule for a rule set below its floor, and config/invalid for any other", async () => {
    const built = await buildCoded(
      journalsWith({
        imports: ["./tax.js"],
        rules: { "commodities/commodity-alias": "off", "tax/nope": "off" },
        ruleLines: new Map([
          ["commodities/commodity-alias", 100],
          ["tax/nope", 101],
        ]),
      }),
      importFrom({ "./tax.js": { default: () => taxPlugin } }),
      configPath,
    );
    expect(built.ok ? [] : built.issues.map(({ code }) => code)).toEqual([
      "config/guarded-rule",
      "config/invalid",
    ]);
  });

  it("is config/invalid for an imported plugin that declares a floor no severity names", async () => {
    const bad = definePlugin({
      name: "tax",
      rules: { late: { description: "x", severity: "error", floor: "warn" as never } },
    });
    const built = await buildCoded(
      journalsWith({ imports: ["./tax.js"] }),
      importFrom({ "./tax.js": { default: () => bad } }),
      configPath,
    );
    expect(built.ok ? [] : built.issues).toEqual([
      {
        code: "config/invalid",
        message:
          'rule "tax/late" declares the floor "warn", which is neither "warning" nor "error"',
      },
    ]);
  });

  it("is config/guarded-rule for an imported plugin's rule set below its floor", async () => {
    const lowering = definePlugin({
      name: "tax",
      rules: { late: { description: "x", severity: "error", floor: "error" } },
    });
    const built = await buildCoded(
      journalsWith({ imports: ["./tax.js"], rules: { "tax/late": "warning" } }),
      importFrom({ "./tax.js": { default: () => lowering } }),
      configPath,
    );
    expect(built.ok ? [] : built.issues.map(({ code }) => code)).toEqual(["config/guarded-rule"]);
  });
});

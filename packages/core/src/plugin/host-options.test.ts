import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { definePlugin } from "./define-plugin.js";
import { createHost } from "./host.js";
import { defineService } from "./keys.js";
import { defineOptions } from "./options.js";
import type { Config, JournalSet, OptionsReading, Plugin } from "./types.js";
import { journalSetOf } from "../../test-support/journal-set.js";

type PriceOptions = { readonly currency: string };

const priceOptionsKey = defineService<PriceOptions>("prices/options");
const setFor = (sources: Readonly<Record<string, string>>, focus: string): JournalSet =>
  journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
const codesOf = (diagnostics: readonly { code: string; severity: string; journal: string }[]) =>
  diagnostics.map(({ journal, code, severity }) => `${journal}:${code}:${severity}`);

const rules = {
  "bad-currency": { description: "The currency option is not a string.", severity: "warning" },
} as const;

const pricesPlugin = (overrides: Partial<Plugin> = {}): Plugin =>
  definePlugin({
    name: "prices",
    rules,
    options: defineOptions(priceOptionsKey, ["currency"], (raw, context) => {
      const { currency } = raw;
      if (currency === undefined) {
        return { currency: "USD" };
      }
      if (typeof currency !== "string") {
        context.diagnose("bad-currency", "currency must be text such as USD");
        return { currency: "USD" };
      }
      return { currency };
    }),
    ...overrides,
  });

const run = (
  sources: Readonly<Record<string, string>>,
  plugins: readonly Plugin[],
  config: Partial<Config> = {},
) => createHost({ plugins, ...config }).run(setFor(sources, Object.keys(sources)[0] ?? ""));

describe("plugin options", () => {
  it("hands an options hook only the journal's name, the run's journal names and diagnose", async () => {
    const seen: unknown[] = [];
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, ["currency"], (_raw, context) => {
        seen.push([
          Reflect.ownKeys(context).toSorted(),
          context.journalName,
          [...context.journalNames].toSorted(),
        ]);
        return { currency: "USD" };
      }),
    });
    await run({ main: "", other: "#ledgerlib plugin uses prices\n" }, [plugin]);
    expect(seen).toEqual([
      [["diagnose", "journalName", "journalNames"], "main", ["main", "other"]],
      [["diagnose", "journalName", "journalNames"], "other", ["main", "other"]],
    ]);
  });

  it("stores the typed options per journal, empty when the frontmatter does not list the plugin", async () => {
    const seenInLoad: string[] = [];
    const plugin = pricesPlugin({
      load: (context) => {
        seenInLoad.push(`${context.journalName}=${context.use(priceOptionsKey).currency}`);
      },
    });
    const result = await run(
      {
        main: '#ledgerlib option prices currency "EUR"\n',
        bare: "",
        other: "",
      },
      [plugin],
    );
    expect(seenInLoad).toEqual(["main=EUR", "bare=USD", "other=USD"]);
    expect(result.use(priceOptionsKey)).toEqual({ currency: "EUR" });
    expect(result.useIn("bare", priceOptionsKey)).toEqual({ currency: "USD" });
  });

  it("is readable from the annotate, validate and report hooks and from another journal", async () => {
    const seen: string[] = [];
    const plugin = pricesPlugin({
      annotate: (context) => seen.push(`annotate:${context.use(priceOptionsKey).currency}`),
      validate: (context) =>
        seen.push(`validate:${context.useIn("main", priceOptionsKey).currency}`),
      reports: {
        currency: (context) => ({ text: context.use(priceOptionsKey).currency, rows: [] }),
      },
    });
    const result = await run({ main: '#ledgerlib option prices currency "EUR"\n', other: "" }, [
      plugin,
    ]);
    expect(seen).toEqual(["annotate:EUR", "annotate:USD", "validate:EUR", "validate:EUR"]);
    expect(result.report("currency", []).text).toBe("EUR");
  });

  it("passes the plugin only the declared keys, in a new frozen object per journal", async () => {
    const received: Readonly<Record<string, unknown>>[] = [];
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, ["currency"], (raw) => {
        received.push(raw);
        return { currency: "USD" };
      }),
    });
    await run(
      {
        main: '#ledgerlib option prices currency "EUR"\n#ledgerlib option prices colour 1\n',
        bare: "",
      },
      [plugin],
    );
    expect(received).toEqual([{ currency: "EUR" }, {}]);
    expect(received.every((options) => Object.isFrozen(options))).toBe(true);
    expect(received[0]).not.toBe(received[1]);
  });

  it("freezes an array or object under a declared key one level deep", async () => {
    const received: Readonly<Record<string, unknown>>[] = [];
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, ["currency", "tags"], (raw) => {
        received.push(raw);
        return { currency: "USD" };
      }),
    });
    await run({ main: '#ledgerlib option prices tags {"inner": {"deep": 1}}\n' }, [plugin]);
    const tags = received[0]?.["tags"] as { readonly inner: object };
    expect(Object.isFrozen(tags)).toBe(true);
    expect(Object.isFrozen(tags.inner)).toBe(false);
  });

  it("reports each undeclared key on the line that sets it as core/unknown-option", async () => {
    const source =
      '#ledgerlib option prices currency "EUR"\n#ledgerlib option prices colour 1\n#ledgerlib option prices size 2\n\n';
    const result = await run({ main: source }, [pricesPlugin()]);
    expect(codesOf(result.diagnostics)).toEqual([
      "main:core/unknown-option:error",
      "main:core/unknown-option:error",
    ]);
    expect(result.diagnostics.map(({ span }) => source.slice(span?.start, span?.end))).toEqual([
      "#ledgerlib option prices colour 1",
      "#ledgerlib option prices size 2",
    ]);
    expect(result.diagnostics.map(({ message }) => message)).toEqual([
      'The plugin "prices" has no option "colour". Remove it; its options are: "currency".',
      'The plugin "prices" has no option "size". Remove it; its options are: "currency".',
    ]);
    expect(result.use(priceOptionsKey)).toEqual({ currency: "EUR" });
  });

  it("says a plugin takes no options when it declares none", async () => {
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, [], () => ({ currency: "USD" })),
    });
    const result = await run({ main: "#ledgerlib option prices colour 1\n" }, [plugin]);
    expect(result.diagnostics[0]?.message).toBe(
      'The plugin "prices" has no option "colour". Remove it; it takes no options.',
    );
  });

  it("lists several declared options in the message", async () => {
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, ["currency", "scale"], () => ({ currency: "USD" })),
    });
    const result = await run({ main: "#ledgerlib option prices colour 1\n" }, [plugin]);
    expect(result.diagnostics[0]?.message).toBe(
      'The plugin "prices" has no option "colour". Remove it; its options are: "currency", "scale".',
    );
  });

  it("lets the caller's rules set or silence core/unknown-option, and frontmatter only tighten it", async () => {
    const source = "#ledgerlib option prices colour 1\n";
    const tightened =
      "#ledgerlib option prices colour 1\n#ledgerlib rule core/unknown-option error\n";
    const warned = await run({ main: source }, [pricesPlugin()], {
      rules: { "core/unknown-option": "warning" },
    });
    expect(codesOf(warned.diagnostics)).toEqual(["main:core/unknown-option:warning"]);
    const tight = await run({ main: tightened }, [pricesPlugin()], {
      rules: { "core/unknown-option": "warning" },
    });
    expect(codesOf(tight.diagnostics)).toEqual(["main:core/unknown-option:error"]);
    const silenced = await run({ main: source }, [pricesPlugin()], {
      rules: { "core/unknown-option": "off" },
    });
    expect(silenced.diagnostics).toEqual([]);
  });

  it("reports an issue on the plugin's first option line under the plugin's rule code", async () => {
    const source = "#ledgerlib option prices currency 3\n\n";
    const result = await run({ main: source }, [pricesPlugin()]);
    expect(codesOf(result.diagnostics)).toEqual(["main:prices/bad-currency:warning"]);
    expect(result.diagnostics[0]?.span).toEqual({ start: 0, end: source.indexOf("\n") });
    expect(result.diagnostics[0]?.message).toBe("currency must be text such as USD");
  });

  it("applies the configured severity and the journal's frontmatter override", async () => {
    const tight =
      "#ledgerlib option prices currency 3\n#ledgerlib rule prices/bad-currency error\n";
    const loose = "#ledgerlib option prices currency 3\n";
    const result = await run({ tight, loose }, [pricesPlugin()]);
    expect(codesOf(result.diagnostics)).toEqual([
      "tight:prices/bad-currency:error",
      "loose:prices/bad-currency:warning",
    ]);
    const silenced = await run({ loose }, [pricesPlugin()], {
      rules: { "prices/bad-currency": "off" },
    });
    expect(silenced.diagnostics).toEqual([]);
  });

  it("throws naming the plugin when it diagnoses a journal with no ledgerlib line for it", async () => {
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (_raw, context) => {
        context.diagnose("bad-currency", "no block to blame");
        return { currency: "USD" };
      }),
    });
    await expect(run({ main: "" }, [plugin])).rejects.toThrow(/"prices"/);
  });

  it("throws when the plugin diagnoses a rule it does not declare", async () => {
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (_raw, context) => {
        context.diagnose("nope", "undeclared");
        return { currency: "USD" };
      }),
    });
    await expect(run({ main: "#ledgerlib plugin uses prices\n" }, [plugin])).rejects.toThrow(
      'Plugin "prices" diagnosed the undeclared rule "nope"',
    );
  });

  it("throws naming the plugin when the hook returns a promise", async () => {
    const plugin = definePlugin({
      name: "prices",
      // The types forbid a promise, so a plugin written without them is cast in here.
      options: {
        names: [],
        apply: (async () => ({
          value: undefined,
          store: () => {},
        })) as unknown as () => OptionsReading,
      },
    });
    await expect(run({ main: "" }, [plugin])).rejects.toThrow(/"prices".*options.*synchronous/);
  });

  it("throws naming the plugin when read, passed to defineOptions, is asynchronous", async () => {
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, [], (async () => ({
        currency: "USD",
      })) as unknown as () => PriceOptions),
    });
    await expect(run({ main: "" }, [plugin])).rejects.toThrow(/"prices".*options.*synchronous/);
  });

  it("throws when a hand-written options hook writes after the hook returned", async () => {
    let write: ((key: typeof priceOptionsKey, value: PriceOptions) => void) | undefined;
    const plugin = definePlugin({
      name: "prices",
      options: {
        names: [],
        apply: () => ({
          value: { currency: "USD" },
          store: (writer) => {
            write = writer;
            writer(priceOptionsKey, { currency: "USD" });
          },
        }),
      },
    });
    await run({ main: "" }, [plugin]);
    expect(() => write?.(priceOptionsKey, { currency: "EUR" })).toThrow(
      /"prices" called provide after its options hook returned/,
    );
  });

  it("throws when the options hook stores the same key twice", async () => {
    const plugin = definePlugin({
      name: "prices",
      options: {
        names: [],
        apply: () => ({
          value: undefined,
          store: (writer) => {
            writer(priceOptionsKey, { currency: "USD" });
            writer(priceOptionsKey, { currency: "EUR" });
          },
        }),
      },
    });
    await expect(run({ main: "" }, [plugin])).rejects.toThrow(/already provided/);
  });

  it("freezes the empty options a journal without a listing gets", async () => {
    const received: Readonly<Record<string, unknown>>[] = [];
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, [], (raw) => {
        received.push(raw);
        return { currency: "USD" };
      }),
    });
    await run({ main: "" }, [plugin]);
    expect(Object.isFrozen(received[0])).toBe(true);
  });

  it("reports a plugin's issue on the line that says the journal uses it", async () => {
    const source = "#ledgerlib plugin uses prices\n#ledgerlib option prices currency EUR\n";
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (_raw, context) => {
        context.diagnose("bad-currency", "options were empty");
        return { currency: "USD" };
      }),
    });
    const result = await run({ main: source }, [plugin]);
    expect(codesOf(result.diagnostics)).toEqual([
      "main:core/frontmatter-invalid-value:error",
      "main:prices/bad-currency:warning",
    ]);
    expect(result.diagnostics[1]?.span).toEqual({ start: 0, end: source.indexOf("\n") });
  });

  it("reports on a rejected line that names the plugin, which still counts as written, though it sets nothing", async () => {
    const seen: unknown[] = [];
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (raw, context) => {
        seen.push(raw);
        context.diagnose("bad-currency", "options were empty");
        return { currency: "USD" };
      }),
    });
    for (const line of [
      "#ledgerlib option prices currency EUR",
      "#ledgerlib option prices currency",
      "#ledgerlib plugin prices",
      "#ledgerlib plugin uses prices tags",
    ]) {
      const source = `; household\n${line}\n`;
      const result = await run({ main: source }, [plugin]);
      expect(codesOf(result.diagnostics), line).toEqual([
        expect.stringMatching(/^main:core\/frontmatter-invalid-(?:value|line):error$/u),
        "main:prices/bad-currency:warning",
      ]);
      expect(result.diagnostics[1]?.span, line).toEqual({
        start: source.indexOf("#"),
        end: source.length - 1,
      });
    }
    expect(seen.every((raw) => Object.keys(raw as object).length === 0)).toBe(true);
  });

  it("still throws for a journal whose only rejected line names another plugin", async () => {
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (_raw, context) => {
        context.diagnose("bad-currency", "options were empty");
        return { currency: "USD" };
      }),
    });
    await expect(run({ main: "#ledgerlib option tags colour red\n" }, [plugin])).rejects.toThrow(
      /"prices".*no ledgerlib line for it to report on/su,
    );
  });

  it("seals the context once the hook returns", async () => {
    let kept: (() => void) | undefined;
    const plugin = pricesPlugin({
      options: defineOptions(priceOptionsKey, [], (_raw, context) => {
        kept = () => context.diagnose("bad-currency", "too late");
        return { currency: "USD" };
      }),
    });
    await run({ main: "" }, [plugin]);
    expect(kept).toThrow(/"prices" called diagnose after its options hook returned/);
  });

  it("fails the run when the hook throws", async () => {
    const plugin = definePlugin({
      name: "prices",
      options: defineOptions(priceOptionsKey, [], () => {
        throw new Error("broken reader");
      }),
    });
    await expect(run({ main: "" }, [plugin])).rejects.toThrow("broken reader");
  });

  it("runs before the parse phase, plugin by plugin in requirement order, journal by journal", async () => {
    const order: string[] = [];
    const orderedPlugin = (name: string, requires: readonly string[]): Plugin =>
      definePlugin({
        name,
        requires,
        directives: { [name]: () => void order.push(`parse:${name}`) },
        options: {
          names: [],
          apply: (_options, context) => {
            order.push(`options:${name}:${context.journalName}`);
            return { value: undefined, store: () => {} };
          },
        },
      });
    await run({ first: "earlier x\n", second: "" }, [
      orderedPlugin("later", ["earlier"]),
      orderedPlugin("earlier", []),
    ]);
    expect(order).toEqual([
      "options:earlier:first",
      "options:earlier:second",
      "options:later:first",
      "options:later:second",
      "parse:earlier",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { definePlugin } from "./define-plugin.js";
import { ConfigOptionsError, createHost, HostConfigError } from "./host.js";
import { defineService } from "./keys.js";
import { defineOptions } from "./options.js";
import type { Config, JournalSet, Plugin } from "./types.js";
import { journalSetOf } from "../../test-support/journal-set.js";

const rateOptionsKey = defineService<{ readonly rate: unknown }>("rates/options");
const frontmatterRate = (rate: string) => `#ledgerlib option rates rate "${rate}"\n`;
const setFor = (sources: Readonly<Record<string, string>>): JournalSet =>
  journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    Object.keys(sources)[0] ?? "",
  );

const rules = {
  "bad-rate": { description: "The rate option is a number.", severity: "warning" },
} as const;

// Reads `rate` as given; a number is reported.
const ratesPlugin = (seen: string[] = []): Plugin =>
  definePlugin({
    name: "rates",
    rules,
    options: defineOptions(rateOptionsKey, ["rate"], (raw, context) => {
      if (typeof raw.rate === "number") {
        context.diagnose("bad-rate", "rate must be text");
      }
      return { rate: raw.rate };
    }),
    load: (context) => {
      seen.push(`${context.journalName}=${String(context.use(rateOptionsKey).rate)}`);
    },
  });

const plainPlugin = definePlugin({ name: "plain" });

const run = (
  sources: Readonly<Record<string, string>>,
  plugins: readonly Plugin[],
  config: Partial<Config>,
) => createHost({ plugins, ...config }).run(setFor(sources));

describe("plugin options from the configuration", () => {
  it("prefers run-wide options over frontmatter, per plugin", async () => {
    const seen: string[] = [];
    await run({ personal: frontmatterRate("front"), market: "" }, [ratesPlugin(seen)], {
      options: { rates: { rate: "run-wide" } },
    });
    expect(seen).toEqual(["personal=run-wide", "market=run-wide"]);
  });

  it("uses the frontmatter when the configuration sets nothing for the plugin", async () => {
    const seen: string[] = [];
    await run({ personal: frontmatterRate("front"), market: "" }, [ratesPlugin(seen)], {
      options: { other: {} },
    });
    expect(seen).toEqual(["personal=front", "market=undefined"]);
  });

  it("replaces the whole options object without merging", async () => {
    const received: unknown[] = [];
    const plugin = definePlugin({
      name: "rates",
      options: defineOptions(rateOptionsKey, ["rate"], (raw) => {
        received.push(raw);
        return { rate: undefined };
      }),
    });
    await run({ personal: '#ledgerlib option rates rate "front"\n' }, [plugin], {
      options: { rates: { rate: "run-wide" } },
    });
    expect(received).toEqual([{ rate: "run-wide" }]);
  });

  it("collects every issue from configuration options and throws after all hooks ran", async () => {
    const seen: string[] = [];
    const failure = await run(
      { personal: "", household: frontmatterRate("front"), market: "" },
      [ratesPlugin(seen)],
      {
        options: { rates: { rate: 1 } },
      },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConfigOptionsError);
    expect(seen).toEqual([]);
    const error = failure as ConfigOptionsError;
    expect(error.name).toBe("ConfigOptionsError");
    expect(error.issues).toEqual([
      { journal: "personal", code: "rates/bad-rate", message: "rate must be text" },
      { journal: "household", code: "rates/bad-rate", message: "rate must be text" },
      { journal: "market", code: "rates/bad-rate", message: "rate must be text" },
    ]);
    expect(error.message).toBe(
      [
        "Cannot run with the config's plugin options:",
        '  - journal "personal": rates/bad-rate: rate must be text',
        '  - journal "household": rates/bad-rate: rate must be text',
        '  - journal "market": rates/bad-rate: rate must be text',
      ].join("\n"),
    );
  });

  it("collects an undeclared key of the configuration's options as core/unknown-option", async () => {
    const seen: string[] = [];
    const failure = await run({ personal: "", market: "" }, [ratesPlugin(seen)], {
      options: { rates: { rate: "run-wide", colour: 1 } },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConfigOptionsError);
    expect(seen).toEqual([]);
    const message =
      'The plugin "rates" has no option "colour". Remove it; its options are: "rate".';
    expect((failure as ConfigOptionsError).issues).toEqual([
      { journal: "personal", code: "core/unknown-option", message },
      { journal: "market", code: "core/unknown-option", message },
    ]);
  });

  it("collects an issue for a journal with no ledgerlib lines instead of throwing for the missing line", async () => {
    const failure = await run({ personal: "" }, [ratesPlugin()], {
      options: { rates: { rate: 1 } },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConfigOptionsError);
    expect((failure as ConfigOptionsError).issues).toHaveLength(1);
  });

  it("still reports a frontmatter-sourced issue as a diagnostic", async () => {
    const result = await run({ personal: "#ledgerlib option rates rate 1\n" }, [ratesPlugin()], {});
    expect(
      result.diagnostics.map(({ journal, code, severity }) => `${journal}:${code}:${severity}`),
    ).toEqual(["personal:rates/bad-rate:warning"]);
  });

  it("warns on each journal option line the configuration's options replace, at its own line", async () => {
    const source = `${frontmatterRate("front")}#ledgerlib option rates other 1\n#ledgerlib plugin uses rates\n`;
    const result = await run({ personal: source, market: "" }, [ratesPlugin()], {
      options: { rates: { rate: "run-wide" } },
    });
    const message =
      'The config sets the options of the plugin "rates" for every journal, so this line sets nothing. Remove it, or remove the plugin\'s options from the config.';
    expect(
      result.diagnostics.map(({ journal, code, severity, message: text, span }) => ({
        journal,
        code,
        severity,
        text,
        line: source.slice(span.start, span.end),
      })),
    ).toEqual([
      {
        journal: "personal",
        code: "core/frontmatter-replaced-option",
        severity: "warning",
        text: message,
        line: '#ledgerlib option rates rate "front"',
      },
      {
        journal: "personal",
        code: "core/frontmatter-replaced-option",
        severity: "warning",
        text: message,
        line: "#ledgerlib option rates other 1",
      },
    ]);
  });

  it("lets the configuration set the replaced-option warning's severity", async () => {
    const result = await run({ personal: frontmatterRate("front") }, [ratesPlugin()], {
      options: { rates: { rate: "run-wide" } },
      rules: { "core/frontmatter-replaced-option": "off" },
    });
    expect(result.diagnostics).toEqual([]);
  });

  it("does not warn when the configuration sets options for another plugin", async () => {
    const result = await run({ personal: frontmatterRate("front") }, [ratesPlugin()], {
      options: { other: {} },
    });
    expect(result.diagnostics).toEqual([]);
  });

  it("ignores configured severities for configuration-sourced issues", async () => {
    const failure = await run({ personal: "" }, [ratesPlugin()], {
      rules: { "rates/bad-rate": "off" },
      options: { rates: { rate: 1 } },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConfigOptionsError);
  });

  it("still throws for a rule the plugin did not declare", async () => {
    const plugin = definePlugin({
      name: "rates",
      options: defineOptions(rateOptionsKey, [], (_raw, context) => {
        context.diagnose("made-up", "nope");
        return { rate: undefined };
      }),
    });
    await expect(run({ personal: "" }, [plugin], { options: { rates: {} } })).rejects.toThrow(
      'Plugin "rates" diagnosed the undeclared rule "made-up"',
    );
  });
});

// Reads `rate` only from each journal's own frontmatter.
const journalRates = (seen: string[] = []): Plugin =>
  definePlugin({
    name: "rates",
    rules,
    options: defineOptions(
      rateOptionsKey,
      ["rate"],
      (raw) => {
        seen.push(`read=${String(raw.rate)}`);
        return { rate: raw.rate };
      },
      { journalOnly: true },
    ),
  });

describe("journal-only plugin options", () => {
  const refusal =
    'The config sets options for the plugin "rates", which reads them only from each journal\'s frontmatter. Remove "rates" from the config\'s options and set them with option lines at the top of each journal.';

  it("reads them from the frontmatter when the configuration sets none", async () => {
    const seen: string[] = [];
    await run({ personal: frontmatterRate("front"), market: "" }, [journalRates(seen)], {});
    expect(seen).toEqual(["read=front", "read=undefined"]);
  });

  it("refuses the configuration's options for the plugin, once for each journal, without reading them", async () => {
    const seen: string[] = [];
    const failure = await run(
      { personal: frontmatterRate("front"), market: "" },
      [journalRates(seen)],
      { options: { rates: { rate: "run-wide" } } },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConfigOptionsError);
    expect(seen).toEqual([]);
    expect((failure as ConfigOptionsError).issues).toEqual([
      { journal: "personal", code: "core/journal-only-options", message: refusal },
      { journal: "market", code: "core/journal-only-options", message: refusal },
    ]);
  });

  it("refuses an empty options object, which would otherwise hide the frontmatter's", async () => {
    const failure = await run({ personal: frontmatterRate("front") }, [journalRates()], {
      options: { rates: {} },
    }).catch((error: unknown) => error);
    expect((failure as ConfigOptionsError).issues).toEqual([
      { journal: "personal", code: "core/journal-only-options", message: refusal },
    ]);
  });

  it("refuses them before looking for unknown keys", async () => {
    const failure = await run({ personal: "" }, [journalRates()], {
      options: { rates: { colour: 1 } },
    }).catch((error: unknown) => error);
    expect((failure as ConfigOptionsError).issues.map(({ code }) => code)).toEqual([
      "core/journal-only-options",
    ]);
  });
});

// Reads `rate` only from the configuration, so a journal cannot loosen what it sets.
const configRates = (seen: string[] = []): Plugin =>
  definePlugin({
    name: "rates",
    rules,
    options: defineOptions(
      rateOptionsKey,
      ["rate"],
      (raw) => {
        seen.push(`read=${String(raw.rate)}`);
        return { rate: raw.rate };
      },
      { configOnly: true },
    ),
  });

/** Each diagnostic as its journal, code, severity, message and the source text it spans. */
const placed = (
  diagnostics: readonly {
    readonly journal: string;
    readonly code: string;
    readonly severity: string;
    readonly message: string;
    readonly span: { readonly start: number; readonly end: number };
  }[],
  source: string,
) =>
  diagnostics.map(({ journal, code, severity, message, span }) => ({
    journal,
    code,
    severity,
    message,
    line: source.slice(span.start, span.end),
  }));

describe("config-only plugin options", () => {
  const refusal =
    'The plugin "rates" reads its options only from the config, so a journal cannot set them and this line sets nothing. Move the option to the config file.';

  it("reads them from the configuration", async () => {
    const seen: string[] = [];
    const result = await run({ personal: "", market: "" }, [configRates(seen)], {
      options: { rates: { rate: "run-wide" } },
    });
    expect(seen).toEqual(["read=run-wide", "read=run-wide"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("refuses each of a journal's option lines for the plugin, at its own line, and reads none of them", async () => {
    const seen: string[] = [];
    const source = `${frontmatterRate("front")}#ledgerlib option rates other 1\n`;
    const result = await run({ personal: source, market: "" }, [configRates(seen)], {});
    expect(seen).toEqual(["read=undefined", "read=undefined"]);
    expect(placed(result.diagnostics, source)).toEqual([
      {
        journal: "personal",
        code: "core/frontmatter-config-only-option",
        severity: "warning",
        message: refusal,
        line: '#ledgerlib option rates rate "front"',
      },
      {
        journal: "personal",
        code: "core/frontmatter-config-only-option",
        severity: "warning",
        message: refusal,
        line: "#ledgerlib option rates other 1",
      },
    ]);
  });

  it("refuses them the same way when the configuration sets the options too, and reads the configuration's", async () => {
    const seen: string[] = [];
    const source = frontmatterRate("front");
    const result = await run({ personal: source }, [configRates(seen)], {
      options: { rates: { rate: "run-wide" } },
    });
    expect(seen).toEqual(["read=run-wide"]);
    expect(placed(result.diagnostics, source).map(({ code, line }) => [code, line])).toEqual([
      ["core/frontmatter-config-only-option", '#ledgerlib option rates rate "front"'],
    ]);
  });

  it("lets the configuration set the refusal's severity", async () => {
    const result = await run({ personal: frontmatterRate("front") }, [configRates()], {
      rules: { "core/frontmatter-config-only-option": "error" },
    });
    expect(result.diagnostics.map(({ code, severity }) => [code, severity])).toEqual([
      ["core/frontmatter-config-only-option", "error"],
    ]);
  });

  it("are refused by the host when a plugin's options are also journal-only", () => {
    const both = definePlugin({
      name: "rates",
      options: {
        names: ["rate"],
        journalOnly: true,
        configOnly: true,
        apply: () => ({ value: undefined, store: () => undefined }),
      },
    });
    let failure: unknown;
    try {
      createHost({ plugins: [both] });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(HostConfigError);
    expect((failure as HostConfigError).issues).toEqual([
      'plugin "rates" marks its options both journal-only and config-only',
    ]);
  });

  it("are not also journal-only", () => {
    expect(() =>
      defineOptions(rateOptionsKey, ["rate"], () => ({ rate: undefined }), {
        journalOnly: true,
        configOnly: true,
      }),
    ).toThrow("Options cannot be both journal-only and config-only");
  });
});

describe("createHost with plugin options in the configuration", () => {
  it("ignores options for a plugin that is not loaded or takes none", async () => {
    const seen: string[] = [];
    const plugins = [ratesPlugin(seen), plainPlugin];
    expect(() => createHost({ plugins, options: { stocks: {}, plain: {} } })).not.toThrow();
    await run({ personal: "" }, plugins, { options: { stocks: { a: 1 }, plain: { b: 2 } } });
    expect(seen).toEqual(["personal=undefined"]);
  });
});

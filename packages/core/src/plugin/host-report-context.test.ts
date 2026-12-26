import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../test-support/journal-set.js";
import { defineConfig } from "../config/define-config.js";
import { parse } from "../parser/parser.js";
import { definePlugin } from "./define-plugin.js";
import { createHost, HostConfigError } from "./host.js";
import { defineService } from "./keys.js";
import type { Config, Plugin, ReportContext } from "./types.js";

const greetingKey = defineService<string>("greeting/text");

const greeter: Plugin = definePlugin({
  name: "greeter",
  annotate: ({ provide }) => provide(greetingKey, "hello"),
});

/** A report that answers what its context gives it, as text. */
function probing(read: (context: ReportContext) => unknown): Plugin {
  return definePlugin({
    name: "probe",
    reports: {
      probe: (context) => ({ text: JSON.stringify(read(context)) ?? "undefined", rows: [] }),
    },
  });
}

async function probe(config: Config): Promise<string> {
  const result = await createHost(config).run(journalSetOf(parse("")));
  return result.report("probe", []).text;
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

describe("a report's useIfProvided", () => {
  it("reads a service a plugin it does not require provided", async () => {
    const plugins = [greeter, probing(({ useIfProvided }) => useIfProvided(greetingKey))];
    expect(await probe({ plugins })).toBe('"hello"');
  });

  it("answers undefined when no loaded plugin provided the service", async () => {
    const plugins = [probing(({ useIfProvided }) => useIfProvided(greetingKey))];
    expect(await probe({ plugins })).toBe("undefined");
  });
});

describe("a report's decimalsMax", () => {
  it("is 5 when the config sets none", async () => {
    expect(await probe({ plugins: [probing(({ decimalsMax }) => decimalsMax)] })).toBe("5");
  });

  it("is what the config sets, through defineConfig", async () => {
    const config = defineConfig({
      plugins: [probing(({ decimalsMax }) => decimalsMax)],
      decimalsMax: 8,
    });
    expect(await probe(config)).toBe("8");
  });

  it.each([0, 18])("takes %i, an end of its range", async (decimalsMax) => {
    const plugins = [probing((context) => context.decimalsMax)];
    expect(await probe({ plugins, decimalsMax })).toBe(String(decimalsMax));
  });

  it.each([-1, 19, 2.5, Number.NaN])("refuses %s, outside the integers 0 to 18", (decimalsMax) => {
    expect(configRequestIssues({ plugins: [], decimalsMax })).toEqual([
      `decimalsMax must be a whole number from 0 to 18, but is ${String(decimalsMax)}`,
    ]);
  });
});

describe("useIfProvided outside reports", () => {
  it("is on a report's context and on no hook's", async () => {
    const seen: Record<string, boolean> = {};
    const plugin = definePlugin({
      name: "watcher",
      load: async (context) => {
        seen["load"] = "useIfProvided" in context;
      },
      annotate: (context) => {
        seen["annotate"] = "useIfProvided" in context;
      },
      validate: (context) => {
        seen["validate"] = "useIfProvided" in context;
      },
      reports: {
        watch: (context) => {
          seen["report"] = "useIfProvided" in context;
          return { text: "", rows: [] };
        },
      },
    });
    const result = await createHost({ plugins: [plugin] }).run(journalSetOf(parse("")));
    result.report("watch", []);
    expect(seen).toEqual({ load: false, annotate: false, validate: false, report: true });
  });
});

async function pageSeen(page?: { readonly offset?: number; readonly limit?: number }) {
  const result = await createHost({ plugins: [probing(({ page: seen }) => seen)] }).run(
    journalSetOf(parse("")),
  );
  return result.report("probe", [], page).text;
}

describe("a report's page", () => {
  it("is undefined when the caller asks for the whole report", async () => {
    expect(await pageSeen()).toBe("undefined");
  });

  it("is the page the caller asks for, passed through as given", async () => {
    expect(await pageSeen({ offset: -20, limit: 10 })).toBe('{"offset":-20,"limit":10}');
  });
});

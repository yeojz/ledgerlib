import { builtinPlugins } from "@ledgerlib/orchestrator";
import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  loadConfig,
  loadNamedConfig,
  loadNamedConfigFile,
  type ConfigIo,
} from "./load-config.js";

/** Hooks of the imported plugins, so a test can tell the loaded copy is of this plugin. */
const validateTax = (): undefined => undefined;
const validatePayees = (): undefined => undefined;

/** The messages of a config's issues, which most of these tests compare. */
function messagesOf(issues: readonly { readonly message: string }[]): readonly string[] {
  return issues.map(({ message }) => message);
}

const startDirectory = "/home/example/books";
const allBuiltins = [...builtinPlugins.keys()];

type Recorded = { readonly io: ConfigIo; readonly imports: string[][] };

function createIo(
  files: Readonly<Record<string, string>>,
  packages: Readonly<Record<string, unknown>> = {},
): Recorded {
  const imports: string[][] = [];
  const io: ConfigIo = {
    builtinsOnly: false,
    isFile: (path) => path in files,
    readFile(path) {
      const text = files[path];
      if (text === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return text;
    },
    checkImport: () => undefined,
    importPlugin(specifier, configPath) {
      imports.push([specifier, configPath]);
      if (!(specifier in packages)) {
        return Promise.reject(
          Object.assign(new Error("not installed"), { code: "MODULE_NOT_FOUND" }),
        );
      }
      return Promise.resolve(packages[specifier]);
    },
  };
  return { io, imports };
}

async function failureOf(promise: Promise<unknown>): Promise<ConfigError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a ConfigError");
}

describe("loadConfig", () => {
  it("returns the built-in config when no file is found", async () => {
    const { io } = createIo({});
    expect(await loadConfig(undefined, startDirectory, io)).toEqual({
      source: { kind: "built-in" },
      config: { plugins: [...builtinPlugins.values()] },
    });
  });

  it("uses the nearest file found by walking up, alone", async () => {
    const { io } = createIo({
      "/home/example/config.ledgerlib": "#ledgerlib plugin disable format\n",
      "/config.ledgerlib":
        "#ledgerlib plugin disable lots\n#ledgerlib plugin disable instruments\n",
    });
    const loaded = await loadConfig(undefined, startDirectory, io);
    expect(loaded.source).toEqual({
      kind: "file",
      path: "/home/example/config.ledgerlib",
    });
    expect(loaded.config.plugins.map((plugin) => plugin.name)).toEqual(
      allBuiltins.filter((name) => name !== "format"),
    );
  });

  it("uses an explicit path alone, resolved against the working directory", async () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib":
        "#ledgerlib plugin disable lots\n#ledgerlib plugin disable instruments\n",
      "/home/example/books/other.ledgerlib": "#ledgerlib plugin disable format\n",
    });
    const loaded = await loadConfig("other.ledgerlib", startDirectory, io);
    expect(loaded.source).toEqual({
      kind: "file",
      path: "other.ledgerlib",
    });
    expect(loaded.config.plugins.map((plugin) => plugin.name)).toEqual(
      allBuiltins.filter((name) => name !== "format"),
    );
  });

  it("reports an explicit path that cannot be read, naming it", async () => {
    const { io } = createIo({});
    const error = await failureOf(loadConfig("missing.ledgerlib", startDirectory, io));
    expect(error.name).toBe("ConfigError");
    expect(error.path).toBe("missing.ledgerlib");
    expect(messagesOf(error.issues)).toEqual([
      "The file cannot be read. Check the path given to --config and that you may read it.",
    ]);
  });

  it("reports issues from the file with its path", async () => {
    const { io } = createIo({ "/home/example/books/config.ledgerlib": "#ledgerlib nope\n" });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(error.path).toBe("/home/example/books/config.ledgerlib");
    expect(messagesOf(error.issues)).toEqual([
      'Line 1: A config has no ledgerlib line "nope". A config reads #ledgerlib plugin import <specifier>, #ledgerlib plugin disable <name>, #ledgerlib option <plugin> <name> <value>, #ledgerlib rule <code> <severity>, #ledgerlib set <surface> <name> <value> and #ledgerlib config <name> <value>.',
    ]);
    expect(error.message).toContain("/home/example/books/config.ledgerlib");
  });

  it("imports packages as resolved from the file's location", async () => {
    const tax = definePlugin({ name: "tax", validate: validateTax });
    const { io, imports } = createIo(
      {
        "/home/example/books/config.ledgerlib":
          "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      },
      { "@example.com/ledgerlib-tax": { default: () => tax } },
    );
    const loaded = await loadConfig(undefined, startDirectory, io);
    expect(loaded.config.plugins.at(-1)).toEqual(tax);
    // The host loads a copy read once, so the factory's own hook shows it is this plugin.
    expect(loaded.config.plugins.at(-1)?.validate).toBe(validateTax);
    expect(imports).toEqual([
      ["@example.com/ledgerlib-tax", "/home/example/books/config.ledgerlib"],
    ]);
  });

  it("allows imports in a file found in the working directory itself", async () => {
    const tax = definePlugin({ name: "tax" });
    const { io, imports } = createIo(
      {
        "/home/example/books/config.ledgerlib":
          "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      },
      { "@example.com/ledgerlib-tax": { default: () => tax } },
    );
    await loadConfig(undefined, startDirectory, io);
    expect(imports).toHaveLength(1);
  });

  it("allows imports in a file given with --config, wherever it is", async () => {
    const tax = definePlugin({ name: "tax" });
    const { io, imports } = createIo(
      {
        "/srv/shared/config.ledgerlib": "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      },
      { "@example.com/ledgerlib-tax": { default: () => tax } },
    );
    await loadConfig("/srv/shared/config.ledgerlib", startDirectory, io);
    expect(imports).toEqual([["@example.com/ledgerlib-tax", "/srv/shared/config.ledgerlib"]]);
  });

  it("refuses imports in a file found in a parent directory, before importing anything", async () => {
    const { io, imports } = createIo(
      {
        "/home/example/config.ledgerlib": "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      },
      { "@example.com/ledgerlib-tax": { default: () => definePlugin({ name: "tax" }) } },
    );
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(imports).toEqual([]);
    expect(error.path).toBe("/home/example/config.ledgerlib");
    expect(messagesOf(error.issues)).toEqual([
      "Line 1: This import line is in a config file found in a parent of the working directory, and only a config file in the working directory or one given with --config may load plugins. Run ledgerlib from /home/example, or pass --config /home/example/config.ledgerlib.",
    ]);
  });

  it("refuses traversal and package-import aliases before importing anything", async () => {
    const { io, imports } = createIo(
      {
        "/home/example/books/config.ledgerlib":
          "#ledgerlib plugin import x/../../local.js\n#ledgerlib plugin import #local\n#ledgerlib plugin import ./../local.js\n",
      },
      { "x/../../local.js": { default: () => definePlugin({ name: "local" }) } },
    );
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(imports).toEqual([]);
    expect(messagesOf(error.issues)).toHaveLength(3);
  });

  it("still applies built-ins and rules from a parent directory file", async () => {
    const { io } = createIo({
      "/home/example/config.ledgerlib":
        "#ledgerlib plugin disable format\n#ledgerlib rule prices/self-price off\n",
    });
    const loaded = await loadConfig(undefined, startDirectory, io);
    expect(loaded.config.plugins.map((plugin) => plugin.name)).toEqual(
      allBuiltins.filter((name) => name !== "format"),
    );
    expect(loaded.config.rules).toEqual({ "prices/self-price": "off" });
  });

  it("refuses options for a built-in plugin that reads them only from each journal's frontmatter", async () => {
    const { io } = createIo({
      "/home/example/config.ledgerlib": '#ledgerlib option prices from ["market"]\n',
    });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(messagesOf(error.issues)).toEqual([
      'Line 1: The plugin "prices" reads its options only from each journal\'s frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.',
    ]);
  });

  it("says a found file cannot be read without blaming --config", async () => {
    const { io } = createIo({ "/home/example/books/config.ledgerlib": "" });
    const unreadable: ConfigIo = {
      ...io,
      readFile: () => {
        throw new Error("EACCES");
      },
    };
    const error = await failureOf(loadConfig(undefined, startDirectory, unreadable));
    expect(error.path).toBe("/home/example/books/config.ledgerlib");
    expect(messagesOf(error.issues)).toEqual([
      "The file was found but cannot be read. Check that you may read it, or pass --config <path> to use another file.",
    ]);
  });

  it("names the file path when an import fails", async () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib": "#ledgerlib plugin import @example.com/missing\n",
    });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(messagesOf(error.issues)).toEqual([
      'Line 1: Cannot find the package "@example.com/missing". Install it in the project that holds /home/example/books/config.ledgerlib, or remove this import line.',
    ]);
  });

  it("reports a mistake in an mcp set line, which every surface reads", async () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib": "#ledgerlib set mcp timeout 0\n",
    });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(messagesOf(error.issues)).toEqual([
      'Line 1: The MCP server\'s setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.',
    ]);
  });
});

function lookedUp(specifier: string): never {
  throw new Error(`looked up the import ${specifier}`);
}

/** An io of a built-ins-only build, which fails the test if an import is looked up or loaded. */
function builtinsOnlyIo(files: Readonly<Record<string, string>>): ConfigIo {
  return {
    ...createIo(files).io,
    builtinsOnly: true,
    checkImport: lookedUp,
    importPlugin: lookedUp,
  };
}

function builtinsOnlyRefusal(line: number, specifier: string): string {
  return `Line ${line}: This build of ledgerlib runs only the built-in plugins, so it cannot import "${specifier}". Remove this import line, or use ledgerlib installed from npm, which can import plugins.`;
}

describe("a build that runs only the built-in plugins", () => {
  const path = "/home/example/books/config.ledgerlib";

  const imports =
    "#ledgerlib plugin import ./payees.js\n#ledgerlib plugin disable pricez\n#ledgerlib plugin import @example.com/ledgerlib-tax\n";
  const refused = [
    builtinsOnlyRefusal(1, "./payees.js"),
    expect.stringMatching(/^Line 2: There is no built-in plugin "pricez" to disable\./u),
    builtinsOnlyRefusal(3, "@example.com/ledgerlib-tax"),
  ];

  it("refuses every import line with the file's other issues, in line order, and looks none up", async () => {
    const io = builtinsOnlyIo({ [path]: imports });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(messagesOf(error.issues)).toEqual(refused);
    expect(error.issues.every(({ code }) => code === "config/invalid")).toBe(true);
  });

  it("refuses them when the MCP server reads its settings from the file it was given", () => {
    const io = builtinsOnlyIo({ [path]: imports });
    expect(() => loadNamedConfigFile(path, startDirectory, io)).toThrow(
      expect.objectContaining({
        issues: refused.map((message) => ({ code: "config/invalid", message })),
      }),
    );
  });

  it("gives the same reason in a parent's config file, where another folder would not help", async () => {
    const io = builtinsOnlyIo({
      "/home/example/config.ledgerlib": "#ledgerlib plugin import ./payees.js\n",
    });
    const error = await failureOf(loadConfig(undefined, startDirectory, io));
    expect(messagesOf(error.issues)).toEqual([builtinsOnlyRefusal(1, "./payees.js")]);
  });

  it("loads a config file with no import line as any build does", async () => {
    const io = builtinsOnlyIo({ [path]: "#ledgerlib plugin disable format\n" });
    const { config } = await loadConfig(undefined, startDirectory, io);
    expect(config.plugins.map(({ name }) => name)).toEqual(
      allBuiltins.filter((name) => name !== "format"),
    );
  });
});

describe("loadConfig with a file import", () => {
  it("hands a ./ import to the importer with the file's absolute path, and refuses it from a parent", async () => {
    const payees = definePlugin({ name: "payees", validate: validatePayees });
    const { io, imports } = createIo(
      { "/home/example/books/config.ledgerlib": "#ledgerlib plugin import ./payees.js\n" },
      { "./payees.js": { default: () => payees } },
    );
    const loaded = await loadConfig(undefined, startDirectory, io);
    expect(loaded.config.plugins.at(-1)).toEqual(payees);
    expect(loaded.config.plugins.at(-1)?.validate).toBe(validatePayees);
    expect(imports).toEqual([["./payees.js", "/home/example/books/config.ledgerlib"]]);
    const parent = createIo({
      "/home/example/config.ledgerlib": "#ledgerlib plugin import ./payees.js\n",
    });
    const error = await failureOf(loadConfig(undefined, startDirectory, parent.io));
    expect(parent.imports).toEqual([]);
    expect(messagesOf(error.issues)).toHaveLength(1);
  });
});

describe("loadNamedConfig", () => {
  it("reads the named file and never searches", async () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib": "#ledgerlib plugin disable format\n",
      "/srv/shared/other.ledgerlib":
        "#ledgerlib plugin disable format\n#ledgerlib plugin disable instruments\n",
    });
    const loaded = await loadNamedConfig("/srv/shared/other.ledgerlib", startDirectory, io);
    expect(loaded.source).toEqual({ kind: "file", path: "/srv/shared/other.ledgerlib" });
    expect(loaded.config.plugins.map((plugin) => plugin.name)).toEqual(
      allBuiltins.filter((name) => name !== "format" && name !== "instruments"),
    );
  });

  it("allows imports, because the file was named", async () => {
    const tax = definePlugin({ name: "tax" });
    const { io, imports } = createIo(
      {
        "/srv/shared/config.ledgerlib": "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      },
      { "@example.com/ledgerlib-tax": { default: () => tax } },
    );
    await loadNamedConfig("/srv/shared/config.ledgerlib", startDirectory, io);
    expect(imports).toEqual([["@example.com/ledgerlib-tax", "/srv/shared/config.ledgerlib"]]);
  });
});

describe("loadNamedConfigFile", () => {
  it("reads every line without importing anything", () => {
    const { io, imports } = createIo({
      "/home/example/books/config.ledgerlib": [
        "#ledgerlib plugin import @example.com/ledgerlib-tax",
        "#ledgerlib set mcp timeout 60",
        '#ledgerlib set mcp extensions [".journal"]',
        "",
      ].join("\n"),
    });
    const file = loadNamedConfigFile("config.ledgerlib", startDirectory, io);
    expect(file.mcp).toEqual({ timeout: 60, extensions: [".journal"] });
    expect(imports).toEqual([]);
  });

  it("reports the file's issues with the path as given", () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib": "#ledgerlib set cli colour true\n",
    });
    expect(() => loadNamedConfigFile("config.ledgerlib", startDirectory, io)).toThrow(
      new ConfigError("config.ledgerlib", [
        {
          code: "config/invalid",
          message:
            'Line 1: There is no surface "cli" to set. The only surface with settings is "mcp".',
        },
      ]),
    );
  });

  it("refuses a rule no built-in plugin or the core declares, as the MCP server reads it at its start", () => {
    for (const rule of ["nope/nope error", "__proto__ error"]) {
      const { io } = createIo({
        "/home/example/books/config.ledgerlib": `#ledgerlib rule ${rule}\n`,
      });
      expect(() => loadNamedConfigFile("config.ledgerlib", startDirectory, io)).toThrow(
        /^config\.ledgerlib: Line 1: There is no rule /u,
      );
    }
  });

  it("codes a rule set below its floor config/guarded-rule, and every other issue config/invalid", () => {
    const { io } = createIo({
      "/home/example/books/config.ledgerlib":
        "#ledgerlib rule commodities/commodity-alias off\n#ledgerlib set cli colour true\n",
    });
    let issues: readonly { readonly code: string }[] = [];
    try {
      loadNamedConfigFile("config.ledgerlib", startDirectory, io);
    } catch (error) {
      if (!(error instanceof ConfigError)) {
        throw error;
      }
      issues = error.issues;
    }
    expect(issues.map(({ code }) => code)).toEqual(["config/guarded-rule", "config/invalid"]);
  });

  it("says a named file cannot be read, pointing at --config", () => {
    const { io } = createIo({});
    expect(() => loadNamedConfigFile("missing.ledgerlib", startDirectory, io)).toThrow(
      "The file cannot be read. Check the path given to --config and that you may read it.",
    );
  });
});

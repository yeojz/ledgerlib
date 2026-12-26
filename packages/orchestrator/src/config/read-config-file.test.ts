import { isBuiltin } from "node:module";
import { describe, expect, it } from "vitest";
import { readConfigFile, type ConfigRequestIssue } from "./read-config-file.js";

function readWithNodeBuiltins(text: string): ReturnType<typeof readConfigFile> {
  return readConfigFile(text, isBuiltin);
}

function codedIssuesOf(text: string): readonly ConfigRequestIssue[] {
  const read = readWithNodeBuiltins(text);
  if (read.ok) {
    throw new Error("expected issues");
  }
  return read.issues;
}

function issuesOf(text: string): readonly string[] {
  return codedIssuesOf(text).map(({ message }) => message);
}

function fileOf(text: string) {
  const read = readWithNodeBuiltins(text);
  if (!read.ok) {
    throw new Error(read.issues.join("\n"));
  }
  return read.file;
}

const lines = (...each: string[]): string => `${each.join("\n")}\n`;

const configReads =
  "A config reads #ledgerlib plugin import <specifier>, #ledgerlib plugin disable <name>, #ledgerlib option <plugin> <name> <value>, #ledgerlib rule <code> <severity>, #ledgerlib set <surface> <name> <value> and #ledgerlib config <name> <value>.";

describe("readConfigFile", () => {
  it("reads an empty file as every built-in and no server settings", () => {
    expect(readWithNodeBuiltins("")).toEqual({
      ok: true,
      file: {
        journals: {
          imports: [],
          disables: [],
          plugins: {},
          rules: {},
          optionLines: new Map(),
          ruleLines: new Map(),
        },
        mcp: {},
      },
    });
  });

  it("reads comments, comment blocks and blank lines as nothing", () => {
    expect(
      readWithNodeBuiltins(lines("; a note", "# another", "", "comment", "text", "end comment")),
    ).toEqual(readWithNodeBuiltins(""));
  });

  it("reads every kind of line, each with its line number", () => {
    const text = lines(
      "; the household's config",
      "#ledgerlib plugin import @example.com/ledgerlib-tax",
      "#ledgerlib plugin import ./plugins/payees.js",
      "#ledgerlib plugin disable lots",
      '#ledgerlib option tax year-end "12-31"',
      "#ledgerlib rule accounts/undeclared-account error",
      "#ledgerlib rule prices/self-price off",
      "#ledgerlib set mcp timeout 60",
      '#ledgerlib set mcp extensions [".journal"]',
    );
    expect(fileOf(text)).toEqual({
      journals: {
        imports: [
          { specifier: "@example.com/ledgerlib-tax", line: 2 },
          { specifier: "./plugins/payees.js", line: 3 },
        ],
        disables: [{ name: "lots", line: 4 }],
        plugins: { tax: { "year-end": "12-31" } },
        rules: { "accounts/undeclared-account": "error", "prices/self-price": "off" },
        optionLines: new Map([["tax", new Map([["year-end", 5]])]]),
        ruleLines: new Map([
          ["accounts/undeclared-account", 6],
          ["prices/self-price", 7],
        ]),
      },
      mcp: { timeout: 60, extensions: [".journal"] },
    });
  });

  it("reads the lines alike in any order, with CRLF line endings and after a byte order mark", () => {
    const text = "﻿#ledgerlib set mcp timeout 60\r\n#ledgerlib plugin disable instruments\r\n";
    expect(fileOf(text)).toMatchObject({
      journals: { disables: [{ name: "instruments", line: 2 }] },
      mcp: { timeout: 60 },
    });
  });

  it("names each issue's line and refuses the file for a repeat, even with the same value", () => {
    expect(
      issuesOf(
        lines(
          "#ledgerlib rule tags/undeclared-tag error",
          "#ledgerlib rule tags/undeclared-tag error",
          "#ledgerlib option tax a 1",
          "#ledgerlib option tax a 2",
        ),
      ),
    ).toEqual([
      'Line 2: This config already sets the rule "tags/undeclared-tag" to "error". Remove this line.',
      'Line 3: The config sets options for the plugin "tax", which is not loaded. Import a plugin named "tax", or remove its option lines.',
      'Line 4: This config already sets the option "a" of the plugin "tax" to another value, which stays. Keep one of the two lines.',
    ]);
  });

  it("refuses a near miss, which a journal only warns of", () => {
    expect(issuesOf(lines("# ledgerlib rule tags/undeclared-tag error"))).toEqual([
      "Line 1: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib rule tags/undeclared-tag error.",
    ]);
  });

  it("refuses an indented ledgerlib line", () => {
    expect(issuesOf(lines("    #ledgerlib rule tags/undeclared-tag error"))).toEqual([
      "Line 1: This ledgerlib line is indented, so ledger reads it as part of the entry above it, under a transaction as a posting. Move it to the top of the config and start it at the first column.",
    ]);
  });

  it.each([
    ["2024-01-02 Opening\n    Assets:Bank:Checking  100 USD\n    Equity:Opening", "a transaction"],
    ["~ monthly\n    Expenses:Food  100 USD\n    Assets:Bank:Checking", "a periodic transaction"],
    ["account Assets:Bank:Checking", 'an "account" directive'],
    ["include home.journal", "an include line"],
    ["?what", "a line that is neither a ledgerlib line nor a comment"],
  ])("refuses %j, which a config cannot hold", (entry, what) => {
    expect(issuesOf(lines(entry))).toEqual([
      `Line 1: A config holds only ledgerlib lines, comments, comment blocks and blank lines, so ${what} is refused here. Move it to a journal.`,
    ]);
  });

  it("refuses a ledgerlib line after an entry, as late, beside the entry itself", () => {
    expect(
      issuesOf(lines("account Assets:Bank:Checking", "#ledgerlib rule tags/undeclared-tag error")),
    ).toEqual([
      'Line 1: A config holds only ledgerlib lines, comments, comment blocks and blank lines, so an "account" directive is refused here. Move it to a journal.',
      "Line 2: This ledgerlib line comes after the config's first entry, so it sets nothing. Move it above the first transaction or directive, with the config's other ledgerlib lines.",
    ]);
  });

  it("refuses a plugin uses line, which belongs in a journal", () => {
    expect(issuesOf(lines("#ledgerlib plugin uses accounts"))).toEqual([
      'Line 1: A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses accounts" means nothing here. Write it at the top of a journal that needs "accounts", and remove it from the config.',
    ]);
  });

  it("answers a bare prefix and an unknown keyword with what a config reads", () => {
    expect(issuesOf(lines("#ledgerlib", "#ledgerlib import ./tax.js"))).toEqual([
      `Line 1: This line has no keyword. ${configReads}`,
      `Line 2: A config has no ledgerlib line "import". ${configReads}`,
    ]);
  });

  it("answers a plugin line with another verb, or none, with the plugin lines a config reads", () => {
    const advice =
      "A plugin line in a config is #ledgerlib plugin import <specifier> or #ledgerlib plugin disable <name>.";
    expect(
      issuesOf(
        lines("#ledgerlib plugin", "#ledgerlib plugin lots", "#ledgerlib plugin enable lots"),
      ),
    ).toEqual([`Line 1: ${advice}`, `Line 2: ${advice}`, `Line 3: ${advice}`]);
  });

  it("refuses an import or disable line with a word missing or left over", () => {
    expect(
      issuesOf(
        lines(
          "#ledgerlib plugin import",
          "#ledgerlib plugin import a b",
          "#ledgerlib plugin disable",
          "#ledgerlib plugin disable lots tags",
        ),
      ),
    ).toEqual([
      "Line 1: An import line names one plugin to load. Write it as #ledgerlib plugin import <specifier>, such as #ledgerlib plugin import @example.com/ledgerlib-tax or #ledgerlib plugin import ./tax.js.",
      "Line 2: An import line names one plugin to load. Write it as #ledgerlib plugin import <specifier>, such as #ledgerlib plugin import @example.com/ledgerlib-tax or #ledgerlib plugin import ./tax.js.",
      "Line 3: A disable line names one built-in plugin. Write it as #ledgerlib plugin disable <name>, such as #ledgerlib plugin disable lots.",
      "Line 4: A disable line names one built-in plugin. Write it as #ledgerlib plugin disable <name>, such as #ledgerlib plugin disable lots.",
    ]);
  });

  it("refuses an import or disable repeated", () => {
    expect(
      issuesOf(
        lines(
          "#ledgerlib plugin import @example.com/a",
          "#ledgerlib plugin disable lots",
          "#ledgerlib plugin import @example.com/a",
          "#ledgerlib plugin disable lots",
        ),
      ),
    ).toEqual([
      'Line 3: This config already imports "@example.com/a" on line 1. Remove this line.',
      'Line 4: This config already disables the plugin "lots" on line 2. Remove this line.',
    ]);
  });

  describe("import specifiers", () => {
    it.each([
      "ledgerlib-tax",
      "@example.com/ledgerlib-tax",
      "@example.com/ledgerlib-tax/plugin",
      "./tax.js",
      "./tax.mjs",
      "./tax.cjs",
      "./plugins/tax.js",
      "./.hidden/tax.js",
    ])("accepts %s", (specifier) => {
      expect(fileOf(lines(`#ledgerlib plugin import ${specifier}`)).journals.imports).toEqual([
        { specifier, line: 1 },
      ]);
    });

    it.each([
      "./",
      "./tax",
      "./tax.ts",
      "./tax.json",
      "./plugins/",
      "./plugins//tax.js",
      "./plugins/./tax.js",
      "./plugins/../tax.js",
      "./../tax.js",
      "./a\\b.js",
      "./tax%2e.js",
      "./c:tax.js",
    ])("refuses the path %s", (specifier) => {
      expect(issuesOf(lines(`#ledgerlib plugin import ${specifier}`))).toEqual([
        `Line 1: The import ${JSON.stringify(specifier)} is not a file this config may load. Write ./ and then a path inside the config file's folder, with no empty, "." or ".." part and no backslash, "%" or ":", ending in .js, .mjs or .cjs.`,
      ]);
    });

    it.each([
      "../tax.js",
      "/srv/tax.js",
      ".tax.js",
      "file:///srv/tax.js",
      "https://example.com/x.js",
      "a\\b",
    ])("refuses %s, which is neither a ./ path nor a package name", (specifier) => {
      expect(issuesOf(lines(`#ledgerlib plugin import ${specifier}`))).toEqual([
        `Line 1: The import ${JSON.stringify(specifier)} is neither a path that starts with ./ nor an installed package's name. Write ./ and then a path inside the config file's folder, or name a package such as @example.com/ledgerlib-tax.`,
      ]);
    });

    it.each([
      "x/../../local.js",
      "@example.com/ledgerlib-tax/../local.js",
      "@example.com/ledgerlib-tax/./plugin",
      "x//plugin",
      "x/",
      "#local",
      "#local/plugin",
      "@example.com",
      "@example.com/",
      "Example-Tax",
      "_private",
    ])("refuses %s, which is not an installed package's name", (specifier) => {
      expect(issuesOf(lines(`#ledgerlib plugin import ${specifier}`))).toEqual([
        `Line 1: The import ${JSON.stringify(specifier)} is not an installed package's name. Name a package such as @example.com/ledgerlib-tax, optionally followed by a subpath such as /plugin, with no "#" alias and no empty, "." or ".." segment.`,
      ]);
    });

    it.each(["fs", "node:fs", "path"])("refuses the built-in module %s", (specifier) => {
      expect(issuesOf(lines(`#ledgerlib plugin import ${specifier}`))).toEqual([
        `Line 1: The import ${JSON.stringify(specifier)} is a module that comes with Node.js, not a plugin. Name an installed package, such as @example.com/ledgerlib-tax, or a file such as ./tax.js.`,
      ]);
    });
  });

  describe("set lines", () => {
    it.each([1, 1.5, 2_147_483])("accepts a timeout of %s seconds", (timeout) => {
      expect(fileOf(lines(`#ledgerlib set mcp timeout ${timeout}`)).mcp).toEqual({ timeout });
    });

    it.each(["0", "-1", "2147484", '"30"', "null"])("refuses a timeout of %s", (timeout) => {
      expect(issuesOf(lines(`#ledgerlib set mcp timeout ${timeout}`))).toEqual([
        'Line 1: The MCP server\'s setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.',
      ]);
    });

    it.each(["0.5", "0.999"])("refuses a timeout of %s seconds as too short", (timeout) => {
      expect(issuesOf(lines(`#ledgerlib set mcp timeout ${timeout}`))).toEqual([
        'Line 1: The MCP server\'s setting "timeout" must be at least 1 second, such as 1.',
      ]);
    });

    it("refuses extensions that are not a list of strings, or an empty list", () => {
      const advice =
        'Line 1: The MCP server\'s setting "extensions" must be a list of one or more file extensions, such as [".journal", ".ledger"].';
      for (const value of ['".journal"', "[1]", "[]"]) {
        expect(issuesOf(lines(`#ledgerlib set mcp extensions ${value}`))).toEqual([advice]);
      }
    });

    it.each(["journal", ".", ""])("refuses the extension %j", (extension) => {
      expect(
        issuesOf(lines(`#ledgerlib set mcp extensions ${JSON.stringify([extension])}`)),
      ).toEqual([
        `Line 1: The extension ${JSON.stringify(extension)} must start with a dot and have a name after it, such as ".journal".`,
      ]);
    });

    it.each([".a/b", ".a\\b", "./x", "..", "..."])(
      "refuses the extension %j because it is not a file ending",
      (extension) => {
        expect(
          issuesOf(lines(`#ledgerlib set mcp extensions ${JSON.stringify([extension])}`)),
        ).toEqual([
          `Line 1: The extension ${JSON.stringify(extension)} must be a file ending such as ".journal", without a slash or backslash and not made only of dots.`,
        ]);
      },
    );

    it("refuses an extension listed twice", () => {
      expect(issuesOf(lines('#ledgerlib set mcp extensions [".ledger", ".ledger"]'))).toEqual([
        'Line 1: The extension ".ledger" is listed twice. Remove one.',
      ]);
    });

    it("refuses an unknown surface and an unknown setting", () => {
      expect(
        issuesOf(lines("#ledgerlib set cli colour true", "#ledgerlib set mcp config 1")),
      ).toEqual([
        'Line 1: There is no surface "cli" to set. The only surface with settings is "mcp".',
        'Line 2: The MCP server has no setting "config". Its settings are "timeout" and "extensions".',
      ]);
    });

    it("refuses a set line with words missing, and a value that is not JSON", () => {
      expect(
        issuesOf(
          lines("#ledgerlib set", "#ledgerlib set mcp timeout", "#ledgerlib set mcp timeout soon"),
        ),
      ).toEqual([
        "Line 1: A set line names a surface, a setting and its value. Write it as #ledgerlib set <surface> <name> <value>, such as #ledgerlib set mcp timeout 60.",
        "Line 2: A set line names a surface, a setting and its value. Write it as #ledgerlib set <surface> <name> <value>, such as #ledgerlib set mcp timeout 60.",
        'Line 3: The value of the MCP server\'s setting "timeout" is not JSON. Write it as "soon" if it is text.',
      ]);
    });

    it("refuses a setting repeated, with the same value or another", () => {
      expect(
        issuesOf(
          lines(
            "#ledgerlib set mcp timeout 60",
            "#ledgerlib set mcp timeout 60",
            "#ledgerlib set mcp timeout 30",
          ),
        ),
      ).toEqual([
        'Line 2: This config already sets the MCP server\'s setting "timeout" on line 1. Remove this line.',
        'Line 3: This config already sets the MCP server\'s setting "timeout" on line 1. Remove this line.',
      ]);
    });
  });

  describe("config lines", () => {
    it.each([0, 5, 18])("reads decimals-max %i into the journals' config", (decimalsMax) => {
      expect(
        fileOf(lines(`#ledgerlib config decimals-max ${decimalsMax}`)).journals.decimalsMax,
      ).toBe(decimalsMax);
    });

    it("leaves decimals-max unset when no line sets it", () => {
      expect(fileOf("").journals.decimalsMax).toBeUndefined();
    });

    it.each(["-1", "19", "2.5", '"5"', "null"])(
      "refuses decimals-max %s, which is not a whole number from 0 to 18",
      (value) => {
        expect(issuesOf(lines(`#ledgerlib config decimals-max ${value}`))).toEqual([
          "Line 1: The config's setting \"decimals-max\" must be a whole number from 0 to 18, the most decimal places a report row's amount carries, such as 5.",
        ]);
      },
    );

    it("refuses a value that is not JSON", () => {
      expect(issuesOf(lines("#ledgerlib config decimals-max five"))).toEqual([
        'Line 1: The value of the config\'s setting "decimals-max" is not JSON. Write it as "five" if it is text.',
      ]);
    });

    it("refuses a name it does not know, naming the ones it does", () => {
      expect(issuesOf(lines("#ledgerlib config decimals 5"))).toEqual([
        'Line 1: The config has no setting "decimals". Its settings are "decimals-max" and "decimal-mark".',
      ]);
    });

    it.each([
      ["full-stop", "."],
      ["comma", ","],
    ] as const)(
      "reads decimal-mark %s as the mark of journals that declare none",
      (value, mark) => {
        expect(fileOf(lines(`#ledgerlib config decimal-mark ${value}`)).journals.decimalMark).toBe(
          mark,
        );
      },
    );

    it("leaves the decimal mark to the journals when no line sets it", () => {
      expect(fileOf("").journals.decimalMark).toBeUndefined();
    });

    it.each(["dot", '"comma"', "comma now"])("refuses decimal-mark %s", (value) => {
      expect(issuesOf(lines(`#ledgerlib config decimal-mark ${value}`))).toEqual([
        'Line 1: The config\'s setting "decimal-mark" is full-stop or comma, the decimal mark of every journal that declares none, such as #ledgerlib config decimal-mark comma.',
      ]);
    });

    it("refuses decimal-mark set twice", () => {
      expect(
        issuesOf(
          lines("#ledgerlib config decimal-mark comma", "#ledgerlib config decimal-mark comma"),
        ),
      ).toEqual(['Line 2: This config already sets "decimal-mark" on line 1. Remove this line.']);
    });

    it("refuses a line without a name and a value", () => {
      expect(issuesOf(lines("#ledgerlib config", "#ledgerlib config decimals-max"))).toEqual([
        "Line 1: A config line names a setting and its value. Write it as #ledgerlib config <name> <value>, such as #ledgerlib config decimals-max 5.",
        "Line 2: A config line names a setting and its value. Write it as #ledgerlib config <name> <value>, such as #ledgerlib config decimals-max 5.",
      ]);
    });

    it("refuses a second line for the same setting", () => {
      expect(
        issuesOf(lines("#ledgerlib config decimals-max 5", "#ledgerlib config decimals-max 6")),
      ).toEqual(['Line 2: This config already sets "decimals-max" on line 1. Remove this line.']);
    });
  });

  describe("names that are also object properties", () => {
    it("keeps them as ordinary plugin names without reaching the prototype", () => {
      const file = fileOf(
        lines("#ledgerlib plugin import ./proto.js", "#ledgerlib option __proto__ polluted true"),
      );
      expect(Object.keys(file.journals.plugins)).toEqual(["__proto__"]);
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    });
  });

  it("freezes what it returns so the host cannot be handed a mutable object", () => {
    const file = fileOf(
      lines(
        "#ledgerlib plugin import ./tax.js",
        "#ledgerlib option tax a 1",
        "#ledgerlib rule tags/undeclared-tag error",
      ),
    );
    expect(Object.isFrozen(file.journals.plugins)).toBe(true);
    expect(Object.isFrozen(file.journals.plugins["tax"])).toBe(true);
    expect(Object.isFrozen(file.journals.rules)).toBe(true);
    expect(Object.isFrozen(file.journals.imports)).toBe(true);
    expect(Object.isFrozen(file)).toBe(true);
  });

  it("collects every issue at once, in line order", () => {
    expect(
      issuesOf(
        lines("#ledgerlib set mcp timeout 0", "#ledgerlib plugin uses tags", "#ledgerlib x"),
      ),
    ).toEqual([
      'Line 1: The MCP server\'s setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.',
      'Line 2: A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses tags" means nothing here. Write it at the top of a journal that needs "tags", and remove it from the config.',
      `Line 3: A config has no ledgerlib line "x". ${configReads}`,
    ]);
  });

  it("keeps the line of each option key", () => {
    const file = fileOf(
      lines(
        "#ledgerlib plugin import ./tax.js",
        "#ledgerlib option tax a 1",
        "#ledgerlib option tax b 2",
      ),
    );
    expect(file.journals.optionLines).toEqual(
      new Map([
        [
          "tax",
          new Map([
            ["a", 2],
            ["b", 3],
          ]),
        ],
      ]),
    );
  });

  it("names a byte order mark alone on line 1 as a line a config cannot hold", () => {
    expect(issuesOf("\uFEFF\n#ledgerlib rule tags/undeclared-tag error\n")[0]).toMatch(
      /^Line 1: A config holds only ledgerlib lines/u,
    );
  });

  it("refuses a near miss of a config's own line, showing the line to write", () => {
    expect(
      issuesOf(
        lines(
          "# ledgerlib plugin disable lots",
          "# ledgerlib set mcp timeout 60",
          "#ledgerlib: set mcp timeout 5",
          "# ledgerlib set mcp timeout",
        ),
      ),
    ).toEqual([
      "Line 1: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib plugin disable lots.",
      "Line 2: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set mcp timeout 60.",
      "Line 3: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set mcp timeout 5.",
      "Line 4: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set <surface> <name> <value>.",
    ]);
  });

  it("does not let a near miss's trial count as a line it read, so a later real line is no repeat", () => {
    expect(
      fileOf(lines("#ledgerlib plugin disable instruments", "#ledgerlib plugin disable lots"))
        .journals.disables,
    ).toHaveLength(2);
    expect(
      issuesOf(
        lines("# ledgerlib plugin disable instruments", "#ledgerlib plugin disable instruments"),
      ),
    ).toEqual([
      "Line 1: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib plugin disable instruments.",
    ]);
  });

  it("reads a config that is invalid as far as it can, so the caller can check what it names", () => {
    const read = readWithNodeBuiltins(
      lines("#ledgerlib nope", "#ledgerlib plugin import ./tax.js"),
    );
    expect(read.ok).toBe(false);
    expect(read.file.journals.imports).toEqual([{ specifier: "./tax.js", line: 2 }]);
  });
});

describe("readConfigFile's near misses of plugin lines", () => {
  it.each([
    [
      "# ledgerlib plugin enable lots",
      "#ledgerlib plugin import <specifier> or #ledgerlib plugin disable <name>",
    ],
    [
      "# ledgerlib plugin",
      "#ledgerlib plugin import <specifier> or #ledgerlib plugin disable <name>",
    ],
    [
      "# ledgerlib plugin uses lots",
      "#ledgerlib plugin uses <name> at the top of the journal that needs the plugin, not in the config",
    ],
    ["# ledgerlib plugin import", "#ledgerlib plugin import <specifier>"],
    ["# ledgerlib plugin disable", "#ledgerlib plugin disable <name>"],
  ])("advises a config's own form for %j", (line, form) => {
    expect(issuesOf(lines(line))).toEqual([
      `Line 1: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as ${form}.`,
    ]);
  });
});

describe("readConfigFile's checks before any import", () => {
  const builtinNames =
    "commodities, accounts, balancing, budget, journal-references, tags, prices, uuid, balance, register, lots, instruments, format, print";

  it("reports every issue it can find without an import in one run, with the reader's own", () => {
    expect(
      issuesOf(
        lines(
          "#ledgerlib plugin import ./tax.js",
          "#ledgerlib plugin disable pricez",
          "#ledgerlib set mcp timeout 0",
          "#ledgerlib option prices from []",
          "#ledgerlib rule accounts/nope off",
          "#ledgerlib rule nope",
        ),
      ),
    ).toEqual([
      `Line 2: There is no built-in plugin "pricez" to disable. The built-in plugins are ${builtinNames}; to turn off a plugin you import, remove its import line.`,
      'Line 3: The MCP server\'s setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.',
      'Line 4: The plugin "prices" reads its options only from each journal\'s frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.',
      'Line 5: There is no rule "accounts/nope" for a loaded plugin or the core. Fix the code, or load the plugin that declares it.',
      "Line 6: A rule line names a rule and its severity. Write it as #ledgerlib rule <code> <severity>, such as #ledgerlib rule accounts/undeclared-account error.",
    ]);
  });

  it.each([
    ["nope/nope", "#ledgerlib rule nope/nope error"],
    ["__proto__", "#ledgerlib rule __proto__ error"],
    ["core/nope", "#ledgerlib rule core/nope off"],
    [
      "lots/no-matching-lot",
      "#ledgerlib plugin disable instruments\n#ledgerlib plugin disable lots\n#ledgerlib rule lots/no-matching-lot off",
    ],
  ])(
    "refuses the rule %s, which no loaded plugin or the core declares, with no import",
    (code, text) => {
      const issues = issuesOf(`${text}\n`);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatch(
        new RegExp(
          `^Line \\d: There is no rule ${JSON.stringify(code).replaceAll("/", "\\/")} for a loaded plugin or the core\\.`,
          "u",
        ),
      );
    },
  );

  it("accepts the rules of built-in plugins, the core and include lines", () => {
    expect(
      fileOf(
        lines(
          "#ledgerlib rule accounts/undeclared-account error",
          "#ledgerlib rule core/unclaimed-directive error",
          "#ledgerlib rule core/frontmatter-replaced-option off",
          "#ledgerlib rule include/missing warning",
        ),
      ).journals.rules,
    ).toEqual({
      "accounts/undeclared-account": "error",
      "core/unclaimed-directive": "error",
      "core/frontmatter-replaced-option": "off",
      "include/missing": "warning",
    });
  });

  // The rules whose loosening would let ledgerlib read a journal otherwise than ledger, each with the
  // floor it has: error where the postings read otherwise, warning where only a value or a
  // budget ledgerlib cannot compute as ledger does would differ.
  const floors = [
    ["commodities/invalid-format", "error"],
    ["commodities/commodity-alias", "error"],
    ["accounts/account-alias", "error"],
    ["accounts/account-payee", "error"],
    ["balancing/elided-against-lot-price", "error"],
    ["core/unclaimed-directive", "error"],
    ["core/include-other-spelling", "error"],
    ["include/not-allowed", "error"],
    ["include/ambiguous", "error"],
    ["include/limit", "error"],
    ["balancing/implied-cost", "error"],
    ["uuid/duplicate-uuid", "error"],
    ["uuid/unread-uuid-tag", "error"],
    ["commodities/commodity-default", "warning"],
    ["commodities/commodity-value", "warning"],
    ["accounts/account-value", "warning"],
    ["tags/valuation-tag", "warning"],
    ["budget/unsupported-period", "warning"],
    ["core/number-format-from-default", "warning"],
    ["core/number-format-flag-not-applied", "warning"],
  ] as const;
  const below = { error: ["warning", "off"], warning: ["off"] } as const;

  it.each(floors.flatMap(([code, floor]) => below[floor].map((setting) => [code, setting, floor])))(
    "refuses %s set to %s, below its floor %s",
    (code, setting, floor) => {
      expect(codedIssuesOf(lines(`#ledgerlib rule ${code} ${setting}`))).toEqual([
        {
          code: "config/guarded-rule",
          message: `Line 1: The rule ${JSON.stringify(code)} cannot be set to ${JSON.stringify(setting)}, below its floor ${JSON.stringify(floor)}: ledgerlib would then read a journal otherwise than ledger without saying so. Set it to ${JSON.stringify(floor)}, or remove the line.`,
        },
      ]);
    },
  );

  it("gives every issue but a rule below its floor the code config/invalid", () => {
    expect(
      codedIssuesOf(
        lines("#ledgerlib rule accounts/nope off", "#ledgerlib rule tags/valuation-tag off"),
      ).map(({ code }) => code),
    ).toEqual(["config/invalid", "config/guarded-rule"]);
  });

  it.each(floors)("accepts %s set to its floor %s", (code, floor) => {
    expect(fileOf(lines(`#ledgerlib rule ${code} ${floor}`)).journals.rules).toEqual({
      [code]: floor,
    });
  });

  it("accepts core/copies-loaded set to off, as it keeps no floor", () => {
    expect(fileOf(lines("#ledgerlib rule core/copies-loaded off")).journals.rules).toEqual({
      "core/copies-loaded": "off",
    });
  });

  it("accepts a warning-floored rule set to error", () => {
    expect(fileOf(lines("#ledgerlib rule tags/valuation-tag error")).journals.rules).toEqual({
      "tags/valuation-tag": "error",
    });
  });

  it("leaves a rule an import may declare, or one of a built-in an import may replace, to after the imports", () => {
    expect(
      readWithNodeBuiltins(
        lines(
          "#ledgerlib plugin import ./tax.js",
          "#ledgerlib plugin disable lots",
          "#ledgerlib plugin disable instruments",
          "#ledgerlib rule tax/late off",
          "#ledgerlib rule lots/no-matching-lot off",
        ),
      ).ok,
    ).toBe(true);
  });

  it("refuses disabling a built-in that a loaded built-in requires, when nothing is imported", () => {
    expect(issuesOf(lines("#ledgerlib plugin disable lots"))).toEqual([
      'Line 1: The plugin "lots" cannot be disabled alone, because the loaded plugin "instruments" requires it. Disable it too, or remove this line.',
    ]);
  });

  // Turning the uuid plugin off would leave its floored rules unraised and its tags read as
  // ordinary comments, so the disable line is refused as the rule line would be.
  it("refuses disabling the uuid plugin, whose rules have a floor, when nothing is imported", () => {
    expect(codedIssuesOf(lines("#ledgerlib plugin disable uuid"))).toEqual([
      {
        code: "config/guarded-rule",
        message:
          'Line 1: The plugin "uuid" cannot be disabled: its rule "uuid/duplicate-uuid" has a floor of "error", because ledger reads two transactions of one uuid as one, and with the plugin off nothing would say so. Import a plugin named "uuid" in its place, or remove this line.',
      },
    ]);
  });

  it.each([
    ["alone", lines("#ledgerlib plugin disable tags")],
    [
      "with every other plugin that needs it",
      lines(
        "#ledgerlib plugin disable tags",
        "#ledgerlib plugin disable prices",
        "#ledgerlib plugin disable balance",
        "#ledgerlib plugin disable register",
        "#ledgerlib plugin disable instruments",
      ),
    ],
  ])(
    "refuses disabling the tags plugin %s, which the uuid plugin needs and keeps on",
    (_, text) => {
      expect(codedIssuesOf(text)).toEqual([
        {
          code: "config/guarded-rule",
          message:
            'Line 1: The plugin "tags" cannot be disabled, because the loaded plugin "uuid" requires it and cannot be disabled itself: its rule "uuid/duplicate-uuid" has a floor of "error". Remove this line, or import a plugin named "uuid" in its place.',
        },
      ]);
    },
  );

  it("refuses options for a plugin nothing loads, and for a built-in that takes none, when nothing is imported", () => {
    expect(
      issuesOf(
        lines(
          "#ledgerlib plugin disable instruments",
          "#ledgerlib plugin disable lots",
          "#ledgerlib option lots a 1",
          "#ledgerlib option payees top 2",
          "#ledgerlib option commodities a 1",
        ),
      ),
    ).toEqual([
      'Line 3: The config sets options for the plugin "lots", which is not loaded. Remove its #ledgerlib plugin disable line, or remove its option lines.',
      'Line 4: The config sets options for the plugin "payees", which is not loaded. Import a plugin named "payees", or remove its option lines.',
      'Line 5: The plugin "commodities" takes no options. Remove its option lines.',
    ]);
  });
});

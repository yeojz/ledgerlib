import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { isLedgerlibLine, ledgerlibPrefix, readFrontmatter } from "./read-frontmatter.js";

function read(source: string) {
  return readFrontmatter(parse(source).tables);
}

function codes(source: string): readonly string[] {
  return read(source).issues.map(({ code }) => code);
}

/** The text an issue's span covers in `source`. */
function spanned(source: string): readonly string[] {
  return read(source).issues.map(({ span }) => source.slice(span.start, span.end));
}

function only(source: string) {
  const { issues } = read(source);
  expect(issues).toHaveLength(1);
  const [issue] = issues;
  if (issue === undefined) {
    throw new Error("expected one issue");
  }
  return { ...issue, text: source.slice(issue.span.start, issue.span.end) };
}

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100 USD\n    Equity:Opening\n";

describe("readFrontmatter", () => {
  it("returns an empty frontmatter for a journal without ledgerlib lines", () => {
    expect(read(opening)).toEqual({
      frontmatter: { plugins: {}, rules: {} },
      places: {
        plugins: new Map(),
        options: new Map(),
        rules: new Map(),
        rejected: new Map(),
        uses: new Map(),
      },
      issues: [],
    });
  });

  it("reads the plugins a journal uses, their options and rule severities", () => {
    const source = [
      "#ledgerlib plugin uses accounts",
      "#ledgerlib option format indent 4",
      "#ledgerlib option format amount-column 48",
      '#ledgerlib option prices from ["market", "fx"]',
      "#ledgerlib rule accounts/undeclared-account error",
      "",
      opening,
    ].join("\n");
    const { frontmatter, issues } = read(source);
    expect(issues).toEqual([]);
    expect(frontmatter).toEqual({
      plugins: {
        accounts: {},
        format: { indent: 4, "amount-column": 48 },
        prices: { from: ["market", "fx"] },
      },
      rules: { "accounts/undeclared-account": "error" },
    });
  });

  it("locates each plugin, option and rule on its own line", () => {
    const source =
      "#ledgerlib option format indent 4\n#ledgerlib plugin uses format\n#ledgerlib rule tags/undeclared-tag warning\n";
    const { places } = read(source);
    const text = (span: { start: number; end: number } | undefined) =>
      span === undefined ? undefined : source.slice(span.start, span.end);
    expect(text(places.plugins.get("format"))).toBe("#ledgerlib option format indent 4");
    expect(text(places.options.get("format")?.get("indent"))).toBe(
      "#ledgerlib option format indent 4",
    );
    expect(text(places.rules.get("tags/undeclared-tag"))).toBe(
      "#ledgerlib rule tags/undeclared-tag warning",
    );
  });

  it("keeps the first rejected line that names each plugin, which uses nothing", () => {
    const source =
      "#ledgerlib option prices from market\n#ledgerlib plugin tags\n#ledgerlib option prices from [\n#ledgerlib plugin uses accounts extra\n";
    const { frontmatter, places } = read(source);
    expect(frontmatter.plugins).toEqual({});
    const lineOf = (index: number) => {
      const start = source.split("\n").slice(0, index).join("\n").length + (index === 0 ? 0 : 1);
      return { start, end: source.indexOf("\n", start) };
    };
    expect(Object.fromEntries(places.rejected)).toEqual({
      prices: lineOf(0),
      tags: lineOf(1),
      accounts: lineOf(3),
    });
  });

  it("makes an option line use its plugin without a plugin line", () => {
    expect(read("#ledgerlib option format indent 2\n").frontmatter.plugins).toEqual({
      format: { indent: 2 },
    });
  });

  it("splits words on runs of spaces and tabs and keeps the value whole", () => {
    const source =
      '#ledgerlib\toption  tax \t brackets {"low": 10, "high": 20}  \r\n#ledgerlib option tax label "two words"\n';
    expect(read(source)).toMatchObject({
      frontmatter: { plugins: { tax: { brackets: { low: 10, high: 20 }, label: "two words" } } },
      issues: [],
    });
  });

  it("reads the lines alike with LF and CRLF", () => {
    const lf = "#ledgerlib plugin uses accounts\n#ledgerlib rule tags/undeclared-tag error\n";
    expect(read(lf.replaceAll("\n", "\r\n")).frontmatter).toEqual(read(lf).frontmatter);
  });

  it("reads a first line after a byte order mark", () => {
    expect(read("﻿#ledgerlib plugin uses accounts\n").frontmatter.plugins).toEqual({
      accounts: {},
    });
  });

  it("reports an issue on a marked first line at its first column", () => {
    expect(only("\uFEFF#ledgerlib plugin accounts\n").span.start).toBe(0);
  });

  it("agrees with the tables and the write path on which lines are ledgerlib lines", () => {
    const cases: readonly (readonly [string, boolean])[] = [
      ["#ledgerlib plugin uses accounts", true],
      ["#ledgerlib", true],
      ["#ledgerlib\tplugin uses accounts", true],
      ["#ledgerlib\rplugin uses accounts", true],
      ["\uFEFF#ledgerlib plugin uses accounts", true],
      ["#ledgerlibs plugin uses accounts", false],
      ["#ledgerlib\u00A0plugin uses accounts", false],
      ["# ledgerlib plugin uses accounts", false],
    ];
    for (const [line, expected] of cases) {
      const { tables } = parse(`${line}\n`);
      const { frontmatter, issues } = readFrontmatter(tables);
      const readAsLine =
        Object.keys(frontmatter.plugins).length > 0 ||
        issues.some(({ code }) => code !== "core/frontmatter-near-miss");
      expect(
        [isLedgerlibLine(line), tables.commentLines(ledgerlibPrefix).length === 1, readAsLine],
        JSON.stringify(line),
      ).toEqual([expected, expected, expected]);
    }
  });

  it("refuses a carriage return inside a ledgerlib line, saying so", () => {
    for (const line of [
      "#ledgerlib\rplugin uses accounts",
      "#ledgerlib plugin uses accounts\rtags",
    ]) {
      const issue = only(`${line}\n`);
      expect(issue.code).toBe("core/frontmatter-invalid-line");
      expect(issue.message).toBe(
        "This ledgerlib line holds a carriage return before its end, which ledger reads as part of the line. Remove it, or start a new line there.",
      );
    }
  });

  it("refuses a carriage return left at the end of a ledgerlib line, saying it is at the end", () => {
    const issue = only("#ledgerlib rule tags/undeclared-tag error\r\r\n");
    expect(issue.code).toBe("core/frontmatter-invalid-line");
    expect(issue.message).toBe(
      "This ledgerlib line ends with a carriage return before its line ending, which ledger reads as part of the line. Remove it.",
    );
  });

  it("lets comments and comment blocks sit among the lines", () => {
    const source =
      "; household journal\n#ledgerlib plugin uses accounts\ncomment\nnotes\nend comment\n#ledgerlib plugin uses tags\n\n" +
      opening;
    expect(read(source)).toMatchObject({
      frontmatter: { plugins: { accounts: {}, tags: {} } },
      issues: [],
    });
  });

  it("refuses a line after the first entry other than a comment, and applies nothing from it", () => {
    const source = `account Assets:Bank:Checking\n#ledgerlib plugin uses accounts\n${opening}`;
    const issue = only(source);
    expect(issue.code).toBe("core/frontmatter-late-line");
    expect(issue.text).toBe("#ledgerlib plugin uses accounts");
    expect(read(source).frontmatter.plugins).toEqual({});
  });

  it("counts a line after a transaction, an include line or an invalid entry as late", () => {
    for (const before of [opening, "include other.journal\n", "?? not an entry\n"]) {
      expect(codes(`${before}#ledgerlib plugin uses accounts\n`)).toContain(
        "core/frontmatter-late-line",
      );
    }
  });

  it.each([
    ["a rule line", "#ledgerlib rule accounts/undeclared-account error"],
    ["a plugin line", "#ledgerlib plugin uses accounts"],
    ["an option line", "#ledgerlib option format indent 4"],
  ])("counts %s after a periodic transaction as late, and applies nothing from it", (_, line) => {
    const budget = "~ monthly\n    Expenses:Food  100 USD\n    Assets:Bank:Checking\n";
    const source = `${budget}\n${line}\n${opening}`;
    const issue = only(source);
    expect(issue.code).toBe("core/frontmatter-late-line");
    expect(issue.text).toBe(line);
    expect(read(source).frontmatter).toMatchObject({ plugins: {}, rules: {} });
  });

  it("reads no line inside a comment block", () => {
    expect(read("comment\n#ledgerlib plugin uses accounts\nend comment\n")).toMatchObject({
      frontmatter: { plugins: {} },
      issues: [],
    });
  });

  it("reads a comment ledgerlib block as an ordinary comment block", () => {
    expect(
      read('comment ledgerlib\n{ "plugins": { "accounts": {} } }\nend comment\n'),
    ).toMatchObject({ frontmatter: { plugins: {}, rules: {} }, issues: [] });
  });

  it("refuses a bare indented ledgerlib line, the journal's only one, whatever ends it", () => {
    for (const [ending, after, line] of [
      ["a newline", "\n    Assets:Bank:Checking\n", "#ledgerlib"],
      ["a tab", "\t\n    Assets:Bank:Checking\n", "#ledgerlib\t"],
      ["a carriage return and a newline", "\r\n    Assets:Bank:Checking\r\n", "#ledgerlib"],
      ["the end of the text", "", "#ledgerlib"],
    ] as const) {
      const source = `2024-01-02 Shop\n    Expenses:Food  10 USD\n    #ledgerlib${after}`;
      expect(codes(source), ending).toEqual(["core/frontmatter-indented-line"]);
      expect(spanned(source), ending).toEqual([line]);
    }
  });

  it("refuses an indented ledgerlib line wherever it sits, outside comment blocks", () => {
    const source = [
      "2024-01-02 Shop",
      "    Expenses:Food  10 USD",
      "    #ledgerlib plugin uses format",
      "    Assets:Bank:Checking",
      "account Assets:Bank:Checking",
      "\t#ledgerlib rule tags/undeclared-tag error",
      "comment",
      "    #ledgerlib plugin uses tags",
      "end comment",
      "",
    ].join("\n");
    expect(codes(source)).toEqual([
      "core/frontmatter-indented-line",
      "core/frontmatter-indented-line",
    ]);
    expect(spanned(source)).toEqual([
      "#ledgerlib plugin uses format",
      "#ledgerlib rule tags/undeclared-tag error",
    ]);
  });

  it("reports a bare prefix as a line with no keyword", () => {
    for (const line of ["#ledgerlib", "#ledgerlib   ", "#ledgerlib\r"]) {
      expect(only(`${line}\n`).code).toBe("core/frontmatter-unknown-keyword");
    }
  });

  it("answers a keyword a journal does not read with what a journal reads", () => {
    for (const line of [
      "#ledgerlib import ./tax.js",
      "#ledgerlib set mcp timeout 60",
      "#ledgerlib Plugin uses accounts",
      "#ledgerlib plugin disable accounts",
      "#ledgerlib plugin import ./tax.js",
    ]) {
      const issue = only(`${line}\n`);
      expect(issue.code).toBe("core/frontmatter-unknown-keyword");
      expect(issue.message).toContain("plugin uses");
      expect(issue.message).toContain("config file");
    }
  });

  it("shows the line to write for a plugin line without a verb", () => {
    const issue = only("#ledgerlib plugin accounts\n");
    expect(issue.code).toBe("core/frontmatter-invalid-line");
    expect(issue.message).toContain("#ledgerlib plugin uses accounts");
  });

  it("refuses a line with words missing or left over", () => {
    for (const line of [
      "#ledgerlib plugin",
      "#ledgerlib plugin uses",
      "#ledgerlib plugin uses accounts tags",
      "#ledgerlib option",
      "#ledgerlib option format",
      "#ledgerlib option format indent",
      "#ledgerlib rule",
      "#ledgerlib rule tags/undeclared-tag",
      "#ledgerlib rule tags/undeclared-tag error now",
    ]) {
      expect(only(`${line}\n`).code, line).toBe("core/frontmatter-invalid-line");
    }
  });

  it("refuses an option value that is not JSON, printing the quoted form of one bare word", () => {
    const bare = only("#ledgerlib option tax year-end 12-31\n");
    expect(bare.code).toBe("core/frontmatter-invalid-value");
    expect(bare.message).toContain('"12-31"');
    expect(only("#ledgerlib option format indent 4 ; four spaces\n").code).toBe(
      "core/frontmatter-invalid-value",
    );
    expect(read("#ledgerlib option tax year-end 12-31\n").frontmatter.plugins).toEqual({});
  });

  it("takes a rule's severity as a bare word", () => {
    expect(only('#ledgerlib rule tags/undeclared-tag "error"\n')).toMatchObject({
      code: "core/frontmatter-invalid-value",
    });
    expect(only("#ledgerlib rule tags/undeclared-tag loud\n").message).toContain(
      '"off", "warning" or "error"',
    );
    expect(only("#ledgerlib rule tags/undeclared-tag Error\n").code).toBe(
      "core/frontmatter-invalid-value",
    );
  });

  it("warns of a repeat with the same value, compared after JSON parsing", () => {
    const source = [
      "#ledgerlib plugin uses accounts",
      "#ledgerlib plugin uses accounts",
      '#ledgerlib option prices from ["market","fx"]',
      '#ledgerlib option prices from [ "market", "fx" ]',
      "#ledgerlib rule tags/undeclared-tag error",
      "#ledgerlib rule tags/undeclared-tag error",
      "",
    ].join("\n");
    expect(codes(source)).toEqual([
      "core/frontmatter-repeated",
      "core/frontmatter-repeated",
      "core/frontmatter-repeated",
    ]);
    expect(spanned(source)).toEqual([
      "#ledgerlib plugin uses accounts",
      '#ledgerlib option prices from [ "market", "fx" ]',
      "#ledgerlib rule tags/undeclared-tag error",
    ]);
  });

  it("accepts a value nested 100,000 levels deep without throwing, on one line and repeated", () => {
    const depth = 100_000;
    const nested = `${"[".repeat(depth)}${"]".repeat(depth)}`;
    const line = `#ledgerlib option prices deep ${nested}\n`;
    const once = read(line);
    expect(once.issues).toEqual([]);
    expect(Object.keys(once.frontmatter.plugins)).toEqual(["prices"]);
    expect(read(line + line).issues.map(({ code }) => code)).toEqual(["core/frontmatter-repeated"]);
    const other = `#ledgerlib option prices deep ${"[".repeat(depth)}1${"]".repeat(depth)}\n`;
    expect(read(line + other).issues.map(({ code }) => code)).toEqual([
      "core/frontmatter-conflict",
    ]);
  });

  it("refuses a repeat with another value and keeps the first", () => {
    const source =
      "#ledgerlib option format indent 4\n#ledgerlib option format indent 2\n#ledgerlib rule tags/undeclared-tag error\n#ledgerlib rule tags/undeclared-tag warning\n";
    expect(codes(source)).toEqual(["core/frontmatter-conflict", "core/frontmatter-conflict"]);
    expect(read(source).frontmatter).toEqual({
      plugins: { format: { indent: 4 } },
      rules: { "tags/undeclared-tag": "error" },
    });
  });

  it("warns of a near miss followed by a known keyword, saying how to spell it", () => {
    for (const [line, written] of [
      ["# ledgerlib plugin uses tags", "#ledgerlib plugin uses tags"],
      ["#Ledgerlib option format indent 4", "#ledgerlib option format indent 4"],
      ["#ledgerlib: rule tags/undeclared-tag error", "#ledgerlib rule tags/undeclared-tag error"],
      ["; ledgerlib plugin uses tags", "#ledgerlib plugin uses tags"],
      ["#LEDGERLIB= plugin uses tags", "#ledgerlib plugin uses tags"],
      ["#ledgerlib\u00A0plugin uses tags", "#ledgerlib plugin uses tags"],
      [
        "#ledgerlib\u00A0\u00A0rule tags/undeclared-tag error",
        "#ledgerlib rule tags/undeclared-tag error",
      ],
    ] as const) {
      const issue = only(`${line}\n`);
      expect(issue.code, line).toBe("core/frontmatter-near-miss");
      expect(issue.message).toContain(written);
    }
    expect(read("# ledgerlib plugin uses tags\n").frontmatter.plugins).toEqual({});
  });

  it("shows the form of a line a journal reads when the near miss would be invalid with the prefix mended", () => {
    for (const [line, written] of [
      ["% LEDGERLIB plugin", "#ledgerlib plugin uses <name>"],
      ["# ledgerlib plugin accounts", "#ledgerlib plugin uses <name>"],
      ["# ledgerlib option format indent four", "#ledgerlib option <plugin> <name> <JSON value>"],
      ["# ledgerlib rule tags/undeclared-tag", "#ledgerlib rule <code> <severity>"],
    ] as const) {
      expect(only(`${line}\n`).message, line).toBe(
        `This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as ${written}.`,
      );
    }
  });

  it("leaves prose about ledgerlib alone", () => {
    for (const line of [
      "# ledgerlib notes for 2024",
      "#ll plugin uses tags",
      "; see ledgerlib",
      "#ledgerlibs plugin uses tags",
    ]) {
      expect(read(`${line}\n`).issues, line).toEqual([]);
    }
  });

  it("keeps __proto__ as an ordinary plugin, option and rule name", () => {
    const { frontmatter } = read(
      "#ledgerlib option __proto__ __proto__ 1\n#ledgerlib rule __proto__/x error\n",
    );
    expect(Object.keys(frontmatter.plugins)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(frontmatter.plugins)).toBe(Object.prototype);
    expect(Object.keys(frontmatter.plugins["__proto__"] ?? {})).toEqual(["__proto__"]);
    expect(Object.keys(frontmatter.rules)).toEqual(["__proto__/x"]);
  });

  it("hands out a fresh, frozen frontmatter so no journal can alter another's", () => {
    const first = read("#ledgerlib option format indent 4\n").frontmatter;
    const second = read("").frontmatter;
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.plugins)).toBe(true);
    expect(Object.isFrozen(first.plugins["format"])).toBe(true);
    expect(Object.isFrozen(first.rules)).toBe(true);
    expect(second.plugins).not.toBe(read("").frontmatter.plugins);
  });

  it("copies offsets into plain spans", () => {
    const { issues, places } = read("#ledgerlib plugin uses a\n#ledgerlib plugin uses a\n");
    for (const span of [issues[0]?.span, places.plugins.get("a")]) {
      expect(Reflect.ownKeys(span ?? {}).toSorted()).toEqual(["end", "start"]);
    }
  });

  it("keeps the line that says the journal uses each plugin, apart from its option lines", () => {
    const source =
      "#ledgerlib option format indent 4\n#ledgerlib plugin uses accounts\n#ledgerlib plugin uses format\n";
    const { places } = read(source);
    expect([...places.uses.keys()]).toEqual(["accounts", "format"]);
    const span = places.uses.get("format");
    expect(span === undefined ? undefined : source.slice(span.start, span.end)).toBe(
      "#ledgerlib plugin uses format",
    );
  });
});

describe("readFrontmatter with a caller's reading", () => {
  type Claimed = { keyword: string; words: string[]; text: string; line: string };

  function claimAll(source: string, noun?: string) {
    const claimed: Claimed[] = [];
    const result = readFrontmatter(parse(source).tables, {
      ...(noun === undefined ? {} : { noun }),
      claim(line) {
        claimed.push({
          keyword: line.keyword,
          words: line.words.map((word) => line.text.slice(word.start, word.end)),
          text: line.text,
          line: source.slice(line.span.start, line.span.end),
        });
        return true;
      },
    });
    return { claimed, result };
  }

  it("hands each keyword and plugin verb a journal does not read to the caller, which reports nothing for it", () => {
    const source = [
      "#ledgerlib plugin import ./tax.js",
      "#ledgerlib plugin disable format",
      "#ledgerlib set mcp timeout 60",
      "#ledgerlib plugin",
      "#ledgerlib plugin accounts",
      "#ledgerlib",
      "#ledgerlib option tax year-end 1",
      "#ledgerlib plugin uses tags",
      "",
    ].join("\n");
    const { claimed, result } = claimAll(source);
    expect(result.issues).toEqual([]);
    expect(claimed).toEqual([
      {
        keyword: "plugin",
        words: ["plugin", "import", "./tax.js"],
        text: "#ledgerlib plugin import ./tax.js",
        line: "#ledgerlib plugin import ./tax.js",
      },
      {
        keyword: "plugin",
        words: ["plugin", "disable", "format"],
        text: "#ledgerlib plugin disable format",
        line: "#ledgerlib plugin disable format",
      },
      {
        keyword: "set",
        words: ["set", "mcp", "timeout", "60"],
        text: "#ledgerlib set mcp timeout 60",
        line: "#ledgerlib set mcp timeout 60",
      },
      {
        keyword: "plugin",
        words: ["plugin"],
        text: "#ledgerlib plugin",
        line: "#ledgerlib plugin",
      },
      {
        keyword: "plugin",
        words: ["plugin", "accounts"],
        text: "#ledgerlib plugin accounts",
        line: "#ledgerlib plugin accounts",
      },
      { keyword: "", words: [], text: "#ledgerlib", line: "#ledgerlib" },
    ]);
    expect(result.frontmatter.plugins).toEqual({ tax: { "year-end": 1 }, tags: {} });
  });

  it("reports a line the caller declines as a journal's reader does", () => {
    const declined = readFrontmatter(parse("#ledgerlib set mcp timeout 60\n").tables, {
      claim: () => false,
    });
    expect(declined.issues).toEqual(read("#ledgerlib set mcp timeout 60\n").issues);
  });

  it("hands over no late, indented or near-miss line, which it reports itself", () => {
    const source = `${opening}#ledgerlib set mcp timeout 60\n    #ledgerlib set mcp timeout 60\n`;
    const { claimed, result } = claimAll(source);
    expect(claimed).toEqual([]);
    expect(result.issues.map(({ code }) => code)).toEqual([
      "core/frontmatter-late-line",
      "core/frontmatter-indented-line",
    ]);
  });

  it("names the text by the caller's noun in its messages", () => {
    const source = [
      "#ledgerlib plugin uses tags",
      "#ledgerlib plugin uses tags",
      "#ledgerlib option tax a 1",
      "#ledgerlib option tax a 1",
      "#ledgerlib option tax a 2",
      "#ledgerlib rule tags/x error",
      "#ledgerlib rule tags/x error",
      "#ledgerlib rule tags/x off",
      opening,
      "#ledgerlib rule tags/y off",
      "",
    ].join("\n");
    const messages = claimAll(source, "config").result.issues.map(({ message }) => message);
    expect(messages).toEqual([
      'This config already says it uses the plugin "tags". Remove this line.',
      'This config already sets the option "a" of the plugin "tax" to the same value. Remove this line.',
      'This config already sets the option "a" of the plugin "tax" to another value, which stays. Keep one of the two lines.',
      'This config already sets the rule "tags/x" to "error". Remove this line.',
      'This config already sets the rule "tags/x" to "error", which stays. Keep one of the two lines.',
      "This ledgerlib line comes after the config's first entry, so it sets nothing. Move it above the first transaction or directive, with the config's other ledgerlib lines.",
    ]);
    const journal = read(source).issues.map(({ message }) => message);
    expect(journal).toEqual(messages.map((message) => message.replaceAll("config", "journal")));
  });

  it("tries a near miss with the caller's claim as a trial, which records nothing, and shows the mended line", () => {
    const trials: boolean[] = [];
    const result = readFrontmatter(
      parse("# ledgerlib set mcp timeout 60\n#ledgerlib: plugin disable lots\n").tables,
      {
        noun: "config",
        claim(line) {
          trials.push(line.trial);
          return true;
        },
      },
    );
    expect(trials).toEqual([true, true]);
    expect(result.issues.map(({ code, message }) => [code, message])).toEqual([
      [
        "core/frontmatter-near-miss",
        "This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set mcp timeout 60.",
      ],
      [
        "core/frontmatter-near-miss",
        "This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib plugin disable lots.",
      ],
    ]);
  });

  it("shows the caller's form of a near miss that the mended prefix alone does not make valid", () => {
    const result = readFrontmatter(parse("# ledgerlib set mcp timeout\n").tables, {
      claim: () => false,
      formOf: (keyword) =>
        keyword === "set" ? "#ledgerlib set <surface> <name> <value>" : undefined,
    });
    expect(result.issues.map(({ message }) => message)).toEqual([
      "This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set <surface> <name> <value>.",
    ]);
  });

  it("leaves a near miss of a keyword neither the core nor the caller reads alone", () => {
    expect(
      readFrontmatter(parse("# ledgerlib colour blue\n").tables, {
        claim: () => false,
        formOf: () => undefined,
      }).issues,
    ).toEqual([]);
  });

  it("offers lines it reads for real with trial false", () => {
    const trials: boolean[] = [];
    readFrontmatter(parse("#ledgerlib set mcp timeout 60\n").tables, {
      claim(line) {
        trials.push(line.trial);
        return true;
      },
    });
    expect(trials).toEqual([false]);
  });

  it("lets the caller's form replace the mended line for a line the core reads itself", () => {
    const result = readFrontmatter(parse("# ledgerlib plugin uses lots\n").tables, {
      claim: () => false,
      formOf: (keyword, verb) =>
        keyword === "plugin" && verb === "uses" ? "a line at the top of a journal" : undefined,
    });
    expect(result.issues.map(({ message }) => message)).toEqual([
      "This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as a line at the top of a journal.",
    ]);
  });

  it("keeps the mended line for an option or rule line when the caller has no form for it", () => {
    const result = readFrontmatter(parse("# ledgerlib rule tags/undeclared-tag error\n").tables, {
      claim: () => false,
      formOf: () => undefined,
    });
    expect(result.issues.map(({ message }) => message)).toEqual([
      "This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib rule tags/undeclared-tag error.",
    ]);
  });
});

describe("a journal's number format lines", () => {
  it("reads #ledgerlib config decimal-mark full-stop and sets nothing else", () => {
    const source = `#ledgerlib config decimal-mark full-stop\n${opening}`;
    expect(codes(source)).toEqual([]);
    expect(read(source).frontmatter).toEqual(read(opening).frontmatter);
  });

  it("refuses a decimal comma stated on a ledgerlib line, which ledger would not read", () => {
    const issue = only(`#ledgerlib config decimal-mark comma\n${opening}`);
    expect(issue.code).toBe("core/frontmatter-invalid-value");
    expect(issue.message).toContain("--decimal-comma");
  });

  it("refuses any other value of the line", () => {
    expect(codes(`#ledgerlib config decimal-mark full-stops\n${opening}`)).toEqual([
      "core/frontmatter-invalid-value",
    ]);
    expect(codes(`#ledgerlib config decimal-mark full-stop now\n${opening}`)).toEqual([
      "core/frontmatter-invalid-value",
    ]);
  });

  it("still refuses every other config line in a journal", () => {
    expect(codes(`#ledgerlib config decimals-max 2\n${opening}`)).toEqual([
      "core/frontmatter-unknown-keyword",
    ]);
  });

  it("reads ledgerlib lines after the --decimal-comma line, which ends no frontmatter", () => {
    const source = `--decimal-comma\n#ledgerlib plugin uses accounts\n${opening}`;
    expect(codes(source)).toEqual([]);
    expect(read(source).frontmatter).toEqual(read("#ledgerlib plugin uses accounts\n").frontmatter);
  });
});

describe("a repeated number format declaration", () => {
  it("warns the second --decimal-comma line, as a repeated ledgerlib line", () => {
    const issue = only(
      `--decimal-comma\n#ledgerlib plugin uses accounts\n--decimal-comma\n${opening}`,
    );
    expect(issue.code).toBe("core/frontmatter-repeated");
    expect(issue.text).toBe("--decimal-comma");
  });

  it("warns the second full-stop line", () => {
    const issue = only(
      `#ledgerlib config decimal-mark full-stop\n#ledgerlib config decimal-mark full-stop\n${opening}`,
    );
    expect(issue.code).toBe("core/frontmatter-repeated");
  });

  it("leaves the line beside the full-stop line to the parser, which no config loosens", () => {
    expect(codes(`#ledgerlib config decimal-mark full-stop\n--decimal-comma\n${opening}`)).toEqual(
      [],
    );
    expect(codes(`--decimal-comma\n#ledgerlib config decimal-mark full-stop\n${opening}`)).toEqual(
      [],
    );
  });

  it("leaves a declaration after the first entry to the parser, which no config loosens", () => {
    expect(codes(`account Assets:Bank:Checking\n--decimal-comma\n${opening}`)).toEqual([]);
    expect(
      codes(`account Assets:Bank:Checking\n#ledgerlib config decimal-mark full-stop\n${opening}`),
    ).toEqual([]);
  });

  it("still reports another ledgerlib line after the first entry as late", () => {
    expect(
      codes(`account Assets:Bank:Checking\n#ledgerlib plugin uses accounts\n${opening}`),
    ).toEqual(["core/frontmatter-late-line"]);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinConfig, createOrchestrator, type Response } from "@ledgerlib/orchestrator";
import { createMemoryStore, versionOfText, type IncludeEntry } from "@ledgerlib/store";
import { renderResponseAsJson, renderResponseAsText } from "./render-response.js";
import { unreadableFileMessage } from "./unreadable-file.js";
import { definePlugin, parse, type SpanIssue } from "@ledgerlib/core";
import { reportSpanIssues, runCli, type CliIo } from "./main.js";
import { joinWords, reportCommands, textCommands } from "./commands.js";
import { usage } from "./usage.js";
import { versionText } from "./version.js";
import { optionLines } from "../../core/test-support/ledgerlib-lines.js";
import { expectOkAsDiagnosticsSay } from "../../orchestrator/test-support/response-ok.js";

type RecordedIo = {
  readonly io: CliIo;
  readonly stdout: () => string;
  readonly stderr: () => string;
  /** How many times the command wrote to stdout, since each write to a closed pipe can fail. */
  readonly stdoutWrites: () => number;
  readonly uuidsGiven: () => number;
};

const fixedClock = new Date(2025, 0, 2, 3, 4, 5);

const firstUuid = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const secondUuid = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const uuidSequence = [firstUuid, secondUuid];

function createIo(
  files: Readonly<Record<string, string>>,
  now: () => Date = () => fixedClock,
): RecordedIo {
  let stdout = "";
  let stdoutWrites = 0;
  let stderr = "";
  let uuidsGiven = 0;
  // Files are held by their paths relative to the working folder, /work; a folder is any path that holds them.
  const placed = Object.keys(files).map((path) => posix.resolve("/work", path));
  const folderEntries = (folder: string): IncludeEntry[] =>
    placed
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path): IncludeEntry => {
        const rest = path.slice(folder.length + 1).split("/");
        return { name: rest[0] ?? "", kind: rest.length === 1 ? "file" : "folder" };
      });
  const io: CliIo = {
    cwd: () => "/work",
    realPath(path) {
      const resolved = posix.resolve("/work", path);
      return placed.includes(resolved) || folderEntries(resolved).length > 0
        ? { kind: "found", path: resolved }
        : { kind: "missing" };
    },
    readFolder(path) {
      const entries = folderEntries(posix.resolve("/work", path));
      return entries.length === 0 ? { kind: "missing" } : { kind: "entries", entries };
    },
    builtinsOnly: false,
    isFile: (path) => Object.hasOwn(files, path),
    checkImport: () => undefined,
    importPlugin: (specifier) => Promise.reject(new Error(`Cannot find package '${specifier}'`)),
    readFile(path) {
      const content = files[path];
      if (content === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return content;
    },
    readFileBytes(path) {
      const content = files[path];
      if (content === undefined) {
        throw new Error(`ENOENT: no such file, open '${path}'`);
      }
      return new TextEncoder().encode(content);
    },
    writeStdout(text) {
      stdout += text;
      stdoutWrites += 1;
    },
    writeStderr(text) {
      stderr += text;
    },
    // Standard output is a string here, so its reader never goes.
    stdoutStopped: () => false,
    now,
    newUuid() {
      const uuid = uuidSequence[uuidsGiven];
      uuidsGiven += 1;
      if (uuid === undefined) {
        throw new Error("The test asked for more uuids than it supplied.");
      }
      return uuid;
    },
  };
  return {
    io,
    stdout: () => stdout,
    stderr: () => stderr,
    stdoutWrites: () => stdoutWrites,
    uuidsGiven: () => uuidsGiven,
  };
}

const coreFixtures = join(import.meta.dirname, "../../core/fixtures");

describe("uuid", () => {
  const untagged =
    "2024-01-02 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n\n2024-01-03 Example Cafe\n    Expenses:Food  5 USD\n    Assets:Bank:Checking\n";
  const tagged =
    `2024-01-02 Example Grocer\n    ; UUID: ${firstUuid}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n\n` +
    `2024-01-03 Example Cafe\n    ; UUID: ${secondUuid}\n    Expenses:Food  5 USD\n    Assets:Bank:Checking\n`;

  const onlyAddsMessage = "uuid only adds uuid lines to one journal, so it does not";
  const configMessage = `${onlyAddsMessage} read the config. Remove --config.`;
  const valuationMessage = `${onlyAddsMessage} take -V, -X, -B or --now. Remove them.`;
  const jsonMessage = `${onlyAddsMessage} take --json. Remove it.`;

  it("prints the journal with a uuid on every transaction, in file order", async () => {
    const recorded = createIo({ "a.journal": untagged });
    expect(await runCli(["uuid", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(tagged);
    expect(recorded.stderr()).toBe("");
  });

  it("prints a journal that already has its uuids unchanged", async () => {
    const recorded = createIo({ "a.journal": untagged });
    await runCli(["uuid", "a.journal"], recorded.io);
    const again = createIo({ "a.journal": recorded.stdout() });
    expect(await runCli(["uuid", "a.journal"], again.io)).toBe(0);
    expect(again.stdout()).toBe(tagged);
  });

  it("lists the diagnostics and prints nothing when the journal has an error", async () => {
    const recorded = createIo({
      "bad.journal": "2024-13-45 Example Grocer\n    Expenses:Food  1 USD\n",
    });
    expect(await runCli(["uuid", "bad.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toMatch(/^bad\.journal:1:1: error: /);
  });

  it("says so when the file cannot be read", async () => {
    const recorded = createIo({});
    expect(await runCli(["uuid", "missing.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(`${unreadableFileMessage("missing.journal")}\n`);
  });

  it("adds uuids to this file alone, saying the parts its include lines read get none", async () => {
    const recorded = createIo({
      "a.journal": `${untagged}\ninclude parts/2024.journal\n`,
      "parts/2024.journal": untagged,
    });
    expect(await runCli(["uuid", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(`${tagged}\ninclude parts/2024.journal\n`);
    expect(recorded.stderr()).toBe(
      "a.journal: uuid reads this file alone and prints its include lines as written, so the transactions of the parts they read get no uuid. Run uuid on each part as well.\n",
    );
  });

  it("asks for no uuid when every transaction already has one", async () => {
    const recorded = createIo({ "a.journal": tagged });
    expect(await runCli(["uuid", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(tagged);
    expect(recorded.uuidsGiven()).toBe(0);
  });

  it("counts a uuid note on the header line as present", async () => {
    const source = `2024-01-02 Example Grocer  ; uuid: ${firstUuid}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["uuid", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(source);
    expect(recorded.uuidsGiven()).toBe(0);
  });

  it("keeps CRLF line endings", async () => {
    const source =
      "2024-01-02 Example Grocer\r\n    Expenses:Food  10 USD\r\n    Assets:Bank:Checking\r\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["uuid", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      `2024-01-02 Example Grocer\r\n    ; UUID: ${firstUuid}\r\n    Expenses:Food  10 USD\r\n    Assets:Bank:Checking\r\n`,
    );
  });

  it.each(["uuid", "format"])("ignores a broken configuration file for %s", async (command) => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib bad\n",
      "a.journal": untagged,
    });
    expect(await runCli([command, "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
  });

  it.each([
    ["-X", ["-X", "$"]],
    ["-B", ["-B"]],
  ])("rejects %s before the command", async (_label, flags) => {
    const recorded = createIo({ "a.journal": untagged });
    expect(await runCli([...flags, "uuid", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr().split("\n")[0]).toBe(valuationMessage);
  });

  it("rejects --config before the command", async () => {
    const recorded = createIo({ "a.journal": untagged });
    expect(await runCli(["--config", "x.json", "uuid", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr().split("\n")[0]).toBe(configMessage);
  });

  it.each([
    ["a missing file", ["uuid"], "Missing the journal file to give uuids to."],
    ["extra arguments", ["uuid", "a.journal", "b.journal"], "Too many arguments: b.journal."],
    ["--config", ["uuid", "a.journal", "--config", "x.json"], configMessage],
    [
      "--journal",
      ["uuid", "-j", "personal=a.journal"],
      "uuid reads one journal, so it does not take --journal. Give it a file instead.",
    ],
    ["--json", ["uuid", "--json", "a.journal"], jsonMessage],
    ["-V", ["uuid", "-V", "a.journal"], valuationMessage],
    ["--now", ["uuid", "--now", "2025-01-01", "a.journal"], valuationMessage],
  ])("rejects %s as a usage error", async (_label, argv, message) => {
    const recorded = createIo({ "a.journal": untagged });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(message);
  });

  it("documents the command in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain(
      "  uuid <file>                   Print the journal with a uuid added to every transaction that has none.",
    );
  });
});

const styledHeader = (options: string) => `${optionLines("format", options)}\n`;

describe("format", () => {
  it("round-trips an LF journal byte for byte", async () => {
    const source = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(source);
    expect(recorded.stderr()).toBe("");
  });

  // format formats one file: it prints its include lines as written and says so, reading no part.
  it("prints an include line byte for byte, reads no part, and says the parts are not formatted", async () => {
    const source =
      "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n\ninclude   parts/2024.journal  \n";
    const recorded = createIo({ "a.journal": source, "parts/2024.journal": "not a journal\n" });
    const read: string[] = [];
    const io: CliIo = {
      ...recorded.io,
      readFile(path) {
        read.push(path);
        return recorded.io.readFile(path);
      },
      readFileBytes(path) {
        read.push(path);
        return recorded.io.readFileBytes(path);
      },
    };
    expect(await runCli(["format", "a.journal"], io)).toBe(0);
    expect(recorded.stdout()).toBe(source);
    expect(recorded.stderr()).toBe(
      "a.journal: format reads this file alone and prints its include lines as written, so the parts they read are not formatted.\n",
    );
    expect(read.filter((path) => path.endsWith(".journal"))).toEqual(["a.journal"]);
  });

  it("says nothing of an include line inside a comment block", async () => {
    const source = "comment\ninclude parts/2024.journal\nend comment\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
  });

  it("says the parts are not formatted with --check too, exiting 0 when the file is formatted", async () => {
    const recorded = createIo({ "a.journal": "include parts/2024.journal\n" });
    expect(await runCli(["format", "--check", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "a.journal: format reads this file alone and prints its include lines as written, so the parts they read are not formatted.\n",
    );
  });

  it("round-trips a CRLF journal byte for byte", async () => {
    const source =
      "2024-01-02 Opening\r\n    Assets:Bank:Checking  100.00 USD\r\n    Equity:Opening\r\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(source);
  });

  it.each([
    ["tabs", "2024-01-02  *  Opening\n\tAssets:Bank:Checking\t100.00 USD  \n\tEquity:Opening\n"],
    [
      "CRLF and tabs",
      "2024-01-02 Opening\r\n\tAssets:Bank:Checking\t\t100.00 USD\r\n\tEquity:Opening\r\n",
    ],
    [
      "no final line ending",
      "2024-01-02 Opening\n      Assets:Bank:Checking     100.00 USD\n  Equity:Opening",
    ],
    [
      "blank and spaces-only lines with no final line ending",
      "\n\n   \n2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n\n\n \t ",
    ],
    [
      "unknown directives and comment blocks",
      "unknownword   a   b\n    and an indented line\ncomment\n  kept\nend comment\n",
    ],
  ])("prints a journal with no style as written: %s", async (_name, source) => {
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(source);
    expect(recorded.stderr()).toBe("");
  });

  for (const name of readdirSync(join(coreFixtures, "accepted"))) {
    it(`reproduces accepted fixture ${name}`, async () => {
      const source = readFileSync(join(coreFixtures, "accepted", name), "utf8");
      const recorded = createIo({ [name]: source });
      expect(await runCli(["format", name], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(source);
    });
  }

  it("reports an invalid journal on stderr with line and column, and prints nothing to stdout", async () => {
    const source =
      "2024-13-45 Impossible date\n    Expenses:Groceries  10.00 EUR\n    Assets:Bank:Savings\n";
    const recorded = createIo({ "bad.journal": source });
    expect(await runCli(["format", "bad.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "bad.journal:1:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]\n",
    );
  });

  it("locates the error line in a CRLF journal", async () => {
    const source =
      "2024-01-02 Good\r\n    Expenses:Groceries  10.00 EUR\r\n    Assets:Bank:Savings\r\n\r\n2024-13-45 Bad\r\n    Expenses:Groceries  10.00 EUR\r\n    Assets:Bank:Savings\r\n";
    const recorded = createIo({ "bad.journal": source });
    expect(await runCli(["format", "bad.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "bad.journal:5:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]\n",
    );
  });

  it("lists every diagnostic of a journal with one bad entry between good ones", async () => {
    const source = readFileSync(join(coreFixtures, "invalid/one-bad-between-good.journal"), "utf8");
    const recorded = createIo({ "mixed.journal": source });
    expect(await runCli(["format", "mixed.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toMatch(/^mixed\.journal:6:\d+: error: .+ \[syntax\/[a-z-]+\]\n$/);
  });

  describe("with a formatter style in the frontmatter", () => {
    const configPath = "/work/config.ledgerlib";
    const messy =
      "2024-01-02   *   Opening\n  Assets:Bank:Checking      100.00 USD\n  Equity:Opening\n\n\n2024-01-03 Lunch\n\tExpenses:Food  12.50 USD\n\tAssets:Bank:Checking\n";
    const tidy =
      "2024-01-02 * Opening\n    Assets:Bank:Checking        100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food                12.50 USD\n    Assets:Bank:Checking\n";

    it("prints the journal in the style it declares", async () => {
      const header = styledHeader('{ "amount-column": 42 }');
      const recorded = createIo({ "a.journal": header + messy });
      expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(header + tidy);
      expect(recorded.stderr()).toBe("");
    });

    it("formats a journal whose transactions do not balance, since it reads syntax only", async () => {
      const header = styledHeader("{}");
      const source = `${header}2024-01-03 Lunch\n  Expenses:Food     12.50 USD\n  Assets:Bank:Checking     -10.00 USD\n`;
      const recorded = createIo({ "a.journal": source });
      expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(
        `${header}2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Bank:Checking  -10.00 USD\n`,
      );
    });

    it("lists a style diagnostic on its line and prints nothing", async () => {
      const recorded = createIo({ "a.journal": styledHeader('{ "indent": "two" }') + messy });
      expect(await runCli(["format", "a.journal"], recorded.io)).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toBe(
        'a.journal:1:1: error: The format option "indent" is "two", which is not a whole number of spaces from 1 to 8. Write it as #ledgerlib option format indent 4. [format/invalid-option]\n',
      );
    });

    it("lists a ledgerlib line it cannot read and prints nothing", async () => {
      const source = "#ledgerlib option format indent four\n" + messy;
      const recorded = createIo({ "a.journal": source });
      expect(await runCli(["format", "a.journal"], recorded.io)).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toMatch(
        /^a\.journal:1:1: error: .*\[core\/frontmatter-invalid-value\]\n$/,
      );
    });

    it("leaves the configuration alone, so a file that sets the style for the run is not read", async () => {
      const header = styledHeader("{}");
      const recorded = createIo({
        [configPath]: "#ledgerlib option format indent 2\n",
        "a.journal": `${header}2024-01-03 Lunch\n  Expenses:Food  12.50 USD\n  Assets:Bank:Checking\n`,
      });
      expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(
        `${header}2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Bank:Checking\n`,
      );
    });

    it("refuses the style when a configuration file sets it for the run", async () => {
      const recorded = createIo({
        [configPath]: "#ledgerlib option format indent 2\n",
        "a.journal": tidy,
      });
      expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toBe(
        '/work/config.ledgerlib: error: Line 1: The plugin "format" reads its options only from each journal\'s frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.\n',
      );
    });
  });

  describe("--check", () => {
    const styled = "#ledgerlib plugin uses format\n\n";
    const tidy = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";

    it("exits 0 and prints nothing when formatting would change nothing", async () => {
      const recorded = createIo({ "a.journal": styled + tidy });
      expect(await runCli(["format", "--check", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toBe("");
    });

    it("exits 1 and names the file when formatting would change it", async () => {
      const recorded = createIo({ "a.journal": `${styled}2024-01-02  Opening\n${tidy.slice(19)}` });
      expect(await runCli(["format", "a.journal", "--check"], recorded.io)).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toBe(
        'a.journal: formatting would change this journal. Run "ledgerlib format a.journal" and save its output over the file.\n',
      );
    });

    it("passes a journal without a style, which formatting prints as written", async () => {
      const recorded = createIo({
        "a.journal": "2024-01-02    Opening\n  Assets:Bank:Checking   1 USD\n  Equity:Opening\n",
      });
      expect(await runCli(["format", "--check", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe("");
    });

    it("still lists syntax errors and exits 1", async () => {
      const recorded = createIo({
        "bad.journal":
          "2024-13-45 Impossible date\n    Expenses:Food  10.00 EUR\n    Assets:Bank:Checking\n",
      });
      expect(await runCli(["format", "--check", "bad.journal"], recorded.io)).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toMatch(/\[syntax\/invalid-date\]\n$/);
    });

    it.each(["uuid", "balance", "plugins"])("is refused by %s", async (command) => {
      const recorded = createIo({ "a.journal": tidy });
      const args = command === "plugins" ? [command, "--check"] : [command, "--check", "a.journal"];
      expect(await runCli(args, recorded.io)).toBe(2);
      expect(recorded.stderr()).toContain(
        `${command} does not take --check, which only format reads. Remove it.`,
      );
    });
  });

  it("says what happened and what to do for an unreadable file", async () => {
    const recorded = createIo({});
    expect(await runCli(["format", "missing.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "Cannot read missing.journal. Check that the file exists and can be read, then try again.\n",
    );
  });
});

describe("balance", () => {
  const balanced =
    "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Bank:Checking\n";

  it("prints each account's balance and the total, like ledger", async () => {
    const recorded = createIo({ "a.journal": balanced });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "           87.50 USD  Assets:Bank:Checking",
        "         -100.00 USD  Equity:Opening",
        "           12.50 USD  Expenses:Food",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
    expect(recorded.stderr()).toBe("");
  });

  it("returns a promise, because a plugin's load phase may be asynchronous", async () => {
    const recorded = createIo({ "a.journal": "" });
    const pending = runCli(["balance", "a.journal"], recorded.io);
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).resolves.toBe(0);
  });

  it("prints nothing for an empty journal", async () => {
    const recorded = createIo({ "a.journal": "" });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe("");
  });

  it("reports an unbalanced transaction on stderr and prints nothing to stdout", async () => {
    const source = "2024-01-02 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Cash  -10.00 USD\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "a.journal:1:1: error: The postings do not add up to zero; they are off by 2.50 USD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]\n",
    );
  });

  it("reports two elided postings", async () => {
    const source = "2024-01-02 Lunch\n    Expenses:Food\n    Assets:Cash\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "a.journal:3:1: error: This posting and an earlier one both leave out their amount. Only one posting in a transaction can do that; write the amount on all but one of them. [balancing/multiple-elided]\n",
    );
  });

  it("reports parse errors and stops with exit 1", async () => {
    const source = "2024-13-45 Impossible date\n    Expenses:Food  10.00 USD\n    Assets:Cash\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "a.journal:1:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]\n",
    );
  });

  it("lists parse and run diagnostics together in source order", async () => {
    const source =
      "2024-01-02 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Cash  -10.00 USD\n\naccount\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toMatch(
      /^a\.journal:1:1: error: .+ \[balancing\/unbalanced\]\na\.journal:5:\d+: error: .+ \[accounts\/missing-account-name\]\n$/,
    );
  });

  it("accepts account and commodity directives without complaint", async () => {
    const source =
      "account Assets:Bank:Checking\ncommodity USD\n\n2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toBe(
      [
        "          100.00 USD  Assets:Bank:Checking",
        "         -100.00 USD  Equity:Opening",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("says what happened and what to do for an unreadable file", async () => {
    const recorded = createIo({});
    expect(await runCli(["balance", "missing.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      "Cannot read missing.journal. Check that the file exists and can be read, then try again.\n",
    );
  });
});

describe("register", () => {
  const journal =
    "2024-01-02 Opening\n    Assets:Checking  100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Checking\n";

  it("prints each posting with a running total, like ledger", async () => {
    const recorded = createIo({ "a.journal": journal });
    expect(await runCli(["register", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "2024-01-02 Opening              Assets:Checking          100.00 USD   100.00 USD",
        "                                Equity:Opening          -100.00 USD            0",
        "2024-01-03 Lunch                Expenses:Food             12.50 USD    12.50 USD",
        "                                Assets:Checking          -12.50 USD            0",
        "",
      ].join("\n"),
    );
    expect(recorded.stderr()).toBe("");
  });

  it("shows only the accounts matching a pattern", async () => {
    const recorded = createIo({ "a.journal": journal });
    expect(await runCli(["register", "a.journal", "checking"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "2024-01-02 Opening              Assets:Checking          100.00 USD   100.00 USD",
        "2024-01-03 Lunch                Assets:Checking          -12.50 USD    87.50 USD",
        "",
      ].join("\n"),
    );
  });

  it("explains an invalid pattern before the usage and prints nothing to stdout", async () => {
    const recorded = createIo({ "a.journal": journal });
    expect(await runCli(["register", "a.journal", "&"], recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toMatch(
      /^"&" is read as a query word or symbol.+\n\nUsage: ledgerlib /,
    );
  });

  it("checks the patterns before reading the file", async () => {
    const recorded = createIo({});
    expect(await runCli(["register", "missing.journal", "&"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toMatch(/^"&" is read as a query word or symbol/);
    expect(recorded.stderr()).not.toContain("Cannot read");
  });

  it("checks the patterns before reporting the journal's diagnostics", async () => {
    const source = "2024-01-02 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Cash  -10.00 USD\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["register", "a.journal", "&"], recorded.io)).toBe(2);
    expect(recorded.stderr()).not.toContain("balancing/unbalanced");
  });

  it("reads a pattern that starts with a dash after --", async () => {
    const source = "2024-01-02 Opening\n    Assets:-Hidden  5 USD\n    Equity:Opening\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["register", "a.journal", "--", "-Hidden"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Assets:-Hidden");
  });

  it.each(["-hidden", "-Hidden"])(
    "rejects %s as an unknown option, not as help",
    async (argument) => {
      const recorded = createIo({ "a.journal": "" });
      expect(await runCli(["register", "a.journal", argument], recorded.io)).toBe(2);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr().split("\n")[0]).toBe(
        `Unknown option "${argument}". To match an account that starts with "-", put -- before the pattern.`,
      );
    },
  );

  it("reports an unbalanced transaction and prints nothing to stdout", async () => {
    const source = "2024-01-02 Lunch\n    Expenses:Food  12.50 USD\n    Assets:Cash  -10.00 USD\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["register", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toContain("[balancing/unbalanced]");
  });
});

describe("reportSpanIssues", () => {
  it("writes warnings and errors alike, in order, with line and column", () => {
    const source = "line one\nline two\n";
    const diagnostics: readonly SpanIssue[] = [
      {
        severity: "warning",
        code: "example/rule",
        message: "Looks odd",
        span: { start: 0, end: 4 },
      },
      {
        severity: "error",
        code: "syntax/unexpected-text",
        message: "Broken",
        span: { start: 14, end: 17 },
      },
    ];
    let stderr = "";
    reportSpanIssues("a.journal", parse(source).tables, diagnostics, (text) => {
      stderr += text;
    });
    expect(stderr).toBe(
      "a.journal:1:1: warning: Looks odd [example/rule]\na.journal:2:6: error: Broken [syntax/unexpected-text]\n",
    );
  });
});

describe("usage", () => {
  const usageErrors: readonly (readonly [string, readonly string[], string])[] = [
    ["no arguments", [], "Missing the command to run."],
    ["an unknown command", ["frob", "a.journal"], 'Unknown command "frob".'],
    ["a missing file argument", ["format"], "Missing the journal file to format."],
    ["a missing file argument to balance", ["balance"], "Missing the journal file to balance."],
    [
      "extra arguments",
      ["format", "a.journal", "b.journal", "c.journal"],
      "Too many arguments: b.journal c.journal.",
    ],
    ["extra arguments to uuid", ["uuid", "a.journal", "checking"], "Too many arguments: checking."],
    [
      "an unknown option",
      ["format", "--nope", "a.journal"],
      'Unknown option "--nope". To match an account that starts with "-", put -- before the pattern.',
    ],
  ];

  for (const [name, argv, firstLine] of usageErrors) {
    it(`returns 2 and explains the issue before the usage for ${name}`, async () => {
      const recorded = createIo({ "a.journal": "" });
      expect(await runCli(argv, recorded.io)).toBe(2);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr().split("\n")[0]).toBe(firstLine);
      expect(recorded.stderr()).toContain("\nUsage: ledgerlib <command> <file> [pattern...]");
    });
  }

  it("prints the version and the build to stdout and returns 0 for --version, wherever it comes", async () => {
    for (const argv of [
      ["--version"],
      ["balance", "a.journal", "--version"],
      ["--version", "-V"],
    ]) {
      const recorded = createIo({});
      expect({ argv, status: await runCli(argv, recorded.io) }).toEqual({ argv, status: 0 });
      expect({ stdout: recorded.stdout(), stderr: recorded.stderr() }).toEqual({
        stdout: versionText,
        stderr: "",
      });
    }
  });

  it("prints usage, not the version, when --help comes with --version", async () => {
    const recorded = createIo({});
    expect(await runCli(["--version", "--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(usage);
  });

  it("documents --version in the help text", () => {
    expect(usage).toContain(
      "  --version                     Print the version, then the build it is: the version and the commit, and exit.",
    );
  });

  for (const flag of ["--help", "-h"]) {
    it(`prints usage to stdout and returns 0 for ${flag}`, async () => {
      const recorded = createIo({});
      expect(await runCli([flag], recorded.io)).toBe(0);
      expect(recorded.stdout()).toMatch(/^Usage: ledgerlib <command> <file> \[pattern\.\.\.\]\n/);
      expect(recorded.stdout()).toContain(
        "Print the journal in the formatter style its frontmatter declares, or unchanged",
      );
      expect(recorded.stdout()).toContain(
        "Print each account's balance, with totals for each parent account.",
      );
      expect(recorded.stdout()).toContain(
        "register <file> [pattern...]  Print each posting with a running total.",
      );
      expect(recorded.stdout()).toContain(
        "Patterns are case-insensitive regular expressions matched against account names.",
      );
      expect(recorded.stdout()).toContain(
        "--                            Everything after it is a pattern, even if it starts with -.",
      );
      expect(recorded.stderr()).toBe("");
    });
  }
});

describe("journal set", () => {
  const personal =
    "2024-01-02 Opening\n    Assets:Bank:Checking  100 SGD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12 SGD\n    Assets:Bank:Checking\n";
  const household = "2024-01-04 Rent\n    Expenses:Rent  500 SGD\n    Assets:Bank:Checking\n";
  const files = { "personal.journal": personal, "household.journal": household };
  const twoJournals = ["-j", "personal=personal.journal", "-j", "household=household.journal"];

  it("reads every journal and prints the focus journal's balance", async () => {
    const reads: string[] = [];
    const recorded = createIo(files);
    const io: CliIo = {
      ...recorded.io,
      readFile(path) {
        reads.push(path);
        return recorded.io.readFile(path);
      },
    };
    expect(await runCli(["balance", ...twoJournals], io)).toBe(0);
    expect(reads).toEqual(["personal.journal", "household.journal"]);
    expect(recorded.stdout()).toBe(
      [
        "              88 SGD  Assets:Bank:Checking",
        "            -100 SGD  Equity:Opening",
        "              12 SGD  Expenses:Food",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
    expect(recorded.stderr()).toBe("");
  });

  it("takes the first journal given as the focus journal", async () => {
    const recorded = createIo(files);
    const argv = [
      "balance",
      "--journal",
      "household=household.journal",
      "-j",
      "personal=personal.journal",
    ];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Expenses:Rent");
    expect(recorded.stdout()).not.toContain("Equity:Opening");
  });

  it("accepts --journal=name=path", async () => {
    const recorded = createIo(files);
    expect(await runCli(["balance", "--journal=personal=personal.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Equity:Opening");
  });

  it("reports a diagnostic in the other journal against that journal's own file", async () => {
    const broken =
      "2024-01-04 Rent\n    Expenses:Rent  500 SGD\n    Assets:Bank:Checking  -400 SGD\n";
    const recorded = createIo({ ...files, "household.journal": broken });
    expect(await runCli(["balance", ...twoJournals], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toMatch(
      /^household\.journal:1:1: error: .+ \[balancing\/unbalanced\]\n$/,
    );
  });

  it("lists the parse errors of each journal in the order the journals were given", async () => {
    const bad = "2024-13-45 Impossible date\n    Expenses:Food  10 SGD\n    Assets:Cash\n";
    const recorded = createIo({ "personal.journal": bad, "household.journal": bad });
    expect(await runCli(["balance", ...twoJournals], recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^personal\.journal:1:1: error: .+\nhousehold\.journal:1:1: error: .+\n$/,
    );
  });

  it("says what happened and what to do for an unreadable journal of the set", async () => {
    const recorded = createIo({ "personal.journal": personal });
    expect(await runCli(["balance", ...twoJournals], recorded.io)).toBe(1);
    expect(recorded.stderr()).toBe(
      "Cannot read household.journal. Check that the file exists and can be read, then try again.\n",
    );
  });

  it("prints the register of the focus journal, narrowed by patterns after the options", async () => {
    const recorded = createIo(files);
    expect(await runCli(["register", ...twoJournals, "checking"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "2024-01-02 Opening              Assets:Bank:Checking        100 SGD      100 SGD",
        "2024-01-03 Lunch                Assets:Bank:Checking        -12 SGD       88 SGD",
        "",
      ].join("\n"),
    );
  });

  it("reads patterns after -- as patterns", async () => {
    const recorded = createIo({
      "personal.journal": "2024-01-02 Opening\n    Assets:-Hidden  5 SGD\n    Equity:Opening\n",
    });
    const argv = ["register", "-j", "personal=personal.journal", "--", "-Hidden"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Assets:-Hidden");
  });

  const journalUsageErrors: readonly (readonly [string, readonly string[], string])[] = [
    [
      "a name without a path",
      ["balance", "-j", "personal"],
      '"personal" does not name a file. Write it as name=path, for example -j personal=personal.journal.',
    ],
    [
      "a missing value",
      ["balance", "-j"],
      "--journal (-j) needs a name and a file. Write it as name=path, for example -j personal=personal.journal.",
    ],
    [
      "an empty path",
      ["balance", "-j", "personal="],
      'Journal "personal" has no file. Write it as personal=<file>, for example personal=personal.journal.',
    ],
    [
      "a name with a colon",
      ["balance", "-j", "my:books=a.journal"],
      '"my:books" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.',
    ],
    [
      "an empty name",
      ["balance", "-j", "=a.journal"],
      '"" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.',
    ],
    [
      "the same name twice",
      ["balance", "-j", "personal=a.journal", "-j", "personal=b.journal"],
      'The journal name "personal" is used twice. Give each journal its own name.',
    ],
    [
      "a bare file mixed with --journal",
      ["balance", "b.journal", "-j", "personal=a.journal"],
      "Give either one file or --journal options, not both. Extra: b.journal.",
    ],
    [
      "format with --journal",
      ["format", "-j", "personal=a.journal"],
      "format prints one journal, so it does not take --journal. Give it a file instead.",
    ],
  ];

  for (const [name, argv, firstLine] of journalUsageErrors) {
    it(`returns 2 and explains the issue for ${name}`, async () => {
      const recorded = createIo({ "a.journal": "", "b.journal": "" });
      expect(await runCli(argv, recorded.io)).toBe(2);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr().split("\n")[0]).toBe(firstLine);
      expect(recorded.stderr()).toContain("\nUsage: ledgerlib");
    });
  }

  it("documents -j and --journal in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("-j, --journal name=path");
    expect(recorded.stdout()).toContain("ledgerlib balance -j personal=personal.journal");
  });
});

describe("a journal path that cannot be read", () => {
  const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100 USD\n    Equity:Opening\n";
  const nameRefusal =
    '"(ok)" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.';

  // A folder holds a file; the locked files exist but refuse every read, as a file of mode 000 does.
  function ioWithLockedFiles(): RecordedIo {
    const locked = new Set(["locked.journal", "(locked).journal"]);
    const recorded = createIo({
      "(old)/a.journal": opening,
      "books/a.journal": opening,
      "(ok).journal": opening,
      "locked.journal": opening,
      "(locked).journal": opening,
    });
    const { readFile, readFileBytes } = recorded.io;
    const refuseLocked = (path: string): void => {
      if (locked.has(path)) {
        throw new Error(`EACCES: permission denied, open '${path}'`);
      }
    };
    return {
      ...recorded,
      io: {
        ...recorded.io,
        readFile: (path) => {
          refuseLocked(path);
          return readFile(path);
        },
        readFileBytes: (path) => {
          refuseLocked(path);
          return readFileBytes(path);
        },
      },
    };
  }

  const unreadablePaths = [
    ["the system's root folder", "/"],
    ["a folder", "books"],
    ["a folder whose name is no journal name", "(old)"],
    ["a missing file", "missing.journal"],
    ["a missing file whose name is no journal name", "(missing).journal"],
    ["a file that refuses reads", "locked.journal"],
    ["a file that refuses reads, whose name is no journal name", "(locked).journal"],
  ] as const;

  const forms = [
    ["given the file", (path: string) => [path]],
    ["given -j", (path: string) => ["-j", `books=${path}`]],
  ] as const;

  describe.each(unreadablePaths)("%s", (_, path) => {
    it.each(forms)("exits 1 and says it cannot read the path, %s", async (_form, journalWords) => {
      for (const command of ["register", "balance"]) {
        const recorded = ioWithLockedFiles();
        expect(await runCli([command, ...journalWords(path)], recorded.io)).toBe(1);
        expect(recorded.stdout()).toBe("");
        expect(recorded.stderr()).toBe(`${unreadableFileMessage(path)}\n`);
      }
    });
  });

  it.each([["balance"], ["format"]])(
    "shows an empty path as two quotes from %s",
    async (command) => {
      const recorded = ioWithLockedFiles();
      expect(await runCli([command, ""], recorded.io)).toBe(1);
      expect(recorded.stderr()).toBe(
        'Cannot read "". Check that the file exists and can be read, then try again.\n',
      );
    },
  );

  it("answers in JSON with the journal issue for a path given on its own", async () => {
    const recorded = ioWithLockedFiles();
    expect(await runCli(["register", "--json", "/"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toBe("");
    expectOkAsDiagnosticsSay(JSON.parse(recorded.stdout()) as Response);
    expect(JSON.parse(recorded.stdout())).toEqual({
      ok: false,
      command: "register",
      diagnostics: [
        {
          on: "request",
          kind: "journal",
          code: "journal/missing",
          subject: "/",
          message: unreadableFileMessage("/"),
        },
      ],
      journals: [{ name: "", address: "/" }],
    });
  });

  it("answers in JSON that a file that refuses reads is unreadable, not missing", async () => {
    const recorded = ioWithLockedFiles();
    expect(await runCli(["balance", "--json", "(locked).journal"], recorded.io)).toBe(1);
    expectOkAsDiagnosticsSay(JSON.parse(recorded.stdout()) as Response);
    expect(JSON.parse(recorded.stdout())).toMatchObject({
      ok: false,
      diagnostics: [
        { on: "request", kind: "journal", code: "journal/unreadable", subject: "(locked).journal" },
      ],
    });
  });

  it("refuses the name of a file that can be read, given on its own, with status 2", async () => {
    const recorded = ioWithLockedFiles();
    expect(await runCli(["register", "(ok).journal"], recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(`${nameRefusal}\n\n${usage}`);
  });

  it("reads a file whose own name is no journal name when -j names it", async () => {
    const recorded = ioWithLockedFiles();
    expect(await runCli(["register", "-j", "books=(ok).journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toContain("Assets:Bank:Checking");
  });

  it("keeps the name refusal for a name written with -j, whatever its path", async () => {
    const recorded = ioWithLockedFiles();
    expect(await runCli(["register", "-j", "(ok)=/"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toBe(`${nameRefusal}\n\n${usage}`);
  });
});

describe("journal set arguments", () => {
  const personal = "2024-01-02 Opening\n    Assets:Bank:Checking  100 SGD\n    Equity:Opening\n";
  const household = "2024-01-04 Rent\n    Expenses:Rent  500 SGD\n    Assets:Bank:Checking\n";
  const unbalanced =
    "2024-01-04 Rent\n    Expenses:Rent  500 SGD\n    Assets:Bank:Checking  -400 SGD\n";

  it("rejects a file given before --journal", async () => {
    const recorded = createIo({ "books.journal": personal, "x.journal": personal });
    expect(await runCli(["register", "books.journal", "-j", "p=x.journal"], recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(
      "Give either one file or --journal options, not both. Extra: books.journal.",
    );
  });

  it("rejects a file given before --journal for balance too", async () => {
    const recorded = createIo({});
    expect(await runCli(["balance", "books.journal", "-j", "p=x.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr().split("\n")[0]).toBe(
      "Give either one file or --journal options, not both. Extra: books.journal.",
    );
  });

  it("keeps a word after --journal a pattern", async () => {
    const recorded = createIo({ "x.journal": personal });
    expect(await runCli(["register", "-j", "p=x.journal", "checking"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Assets:Bank:Checking");
  });

  it("keeps -- forcing patterns", async () => {
    const recorded = createIo({ "x.journal": personal });
    expect(await runCli(["register", "-j", "p=x.journal", "--", "equity"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Equity:Opening");
    expect(recorded.stdout()).not.toContain("Assets");
  });

  it("names the real path of a journal whose name differs from its file", async () => {
    const recorded = createIo({ "household.journal": unbalanced });
    expect(await runCli(["balance", "-j", "home=household.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^household\.journal:1:1: error: .+ \[balancing\/unbalanced\]\n$/,
    );
  });

  it("does not mix up journals whose names are swapped against their file stems", async () => {
    const recorded = createIo({ "personal.journal": unbalanced, "household.journal": household });
    const argv = [
      "balance",
      "-j",
      "household=personal.journal",
      "-j",
      "personal=household.journal",
    ];
    expect(await runCli(argv, recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^personal\.journal:1:1: error: .+ \[balancing\/unbalanced\]\n$/,
    );
  });

  it("accepts an attached short option value", async () => {
    const recorded = createIo({ "x.journal": personal });
    expect(await runCli(["balance", "-jpersonal=x.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Equity:Opening");
  });

  it("accepts --journal=name=path", async () => {
    const recorded = createIo({ "x.journal": personal });
    expect(await runCli(["balance", "--journal=personal=x.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Equity:Opening");
  });

  it("reads everything after the first = as the path", async () => {
    const recorded = createIo({ "a=b.journal": personal });
    expect(await runCli(["balance", "-j", "p=a=b.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Equity:Opening");
  });

  it.each([
    ["-j -h", ["balance", "-j", "-h"], '"-h" does not name a file.'],
    ["-j --", ["balance", "-j", "--"], '"--" does not name a file.'],
  ])("treats %s as a journal value and a usage error", async (_label, argv, firstWords) => {
    const recorded = createIo({});
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().startsWith(firstWords)).toBe(true);
  });

  it.each([
    ["an empty --journal=", ["balance", "--journal="]],
    ["a trailing --journal", ["balance", "--journal"]],
  ])("gives %s the missing-value message", async (_label, argv) => {
    const recorded = createIo({});
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stderr().split("\n")[0]).toBe(
      "--journal (-j) needs a name and a file. Write it as name=path, for example -j personal=personal.journal.",
    );
  });

  it("rejects a name with a space at either end", async () => {
    const recorded = createIo({});
    expect(await runCli(["balance", "-j", " home=a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr().split("\n")[0]).toContain("a space at either end");
    expect(recorded.stderr().split("\n")[0]).not.toContain("short");
  });

  it("merges a run diagnostic and a parse diagnostic of one journal in source order", async () => {
    const source =
      "2024-01-02 Lunch\n    Expenses:Food  12 SGD\n    Assets:Cash  -10 SGD\n\n2024-13-45 Bad\n    Expenses:Food  1 SGD\n    Assets:Cash\n";
    const recorded = createIo({ "x.journal": source });
    expect(await runCli(["balance", "-j", "p=x.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^x\.journal:1:1: error: .+ \[balancing\/unbalanced\]\nx\.journal:5:1: error: .+ \[syntax\/invalid-date\]\n$/,
    );
  });
});

describe("frontmatter", () => {
  const fixtures = join(import.meta.dirname, "../fixtures/frontmatter");
  const body =
    "account Assets:Bank:Checking\n\n2024-01-06 Lunch\n    Expenses:Food  12.00 USD\n    Assets:Bank:Checking\n";
  const tightening = "#ledgerlib rule accounts/undeclared-account error\n\n";

  it("accepts an undeclared account when the journal has no block", async () => {
    const recorded = createIo({ "a.journal": body });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
  });

  it("fails the same journal when its rule line tightens the rule", async () => {
    const recorded = createIo({ "a.journal": tightening + body });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toContain(
      'a.journal:6:1: error: The account "Expenses:Food" is used but never declared.',
    );
    expect(recorded.stderr()).toContain("[accounts/undeclared-account]");
  });

  it("reports an option value that is not JSON on its line", async () => {
    const source = "#ledgerlib plugin uses accounts\n#ledgerlib option tax year-end 12-31\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^a\.journal:2:1: error: .*is not JSON\. Write it as "12-31" if it is text\. \[core\/frontmatter-invalid-value\]\n$/,
    );
  });

  it("reports a keyword a journal does not read on its line", async () => {
    const source = "#ledgerlib plugin uses accounts\n#ledgerlib set mcp timeout 60\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toMatch(
      /^a\.journal:2:1: error: .*belong in the config file\. \[core\/frontmatter-unknown-keyword\]\n$/,
    );
  });

  describe("two journals of a set", () => {
    const files = {
      "household.journal": readFileSync(join(fixtures, "household.journal"), "utf8"),
      "personal.journal": readFileSync(join(fixtures, "personal.journal"), "utf8"),
    };
    const householdFirst = ["-j", "household=household.journal", "-j", "personal=personal.journal"];
    const personalFirst = ["-j", "personal=personal.journal", "-j", "household=household.journal"];

    for (const [label, args] of [
      ["household", householdFirst],
      ["personal", personalFirst],
    ] as const) {
      it(`applies each journal's own block with ${label} as the focus`, async () => {
        const recorded = createIo(files);
        expect(await runCli(["balance", ...args], recorded.io)).toBe(1);
        const lines = recorded
          .stderr()
          .split("\n")
          .filter((line) => line !== "");
        expect(lines).toHaveLength(2);
        expect(lines.filter((line) => line.startsWith("household.journal:"))).toEqual([
          expect.stringContaining(
            'error: The account "Expenses:Garden" is used but never declared',
          ),
        ]);
        expect(lines.filter((line) => line.startsWith("personal.journal:"))).toEqual([
          expect.stringMatching(
            /^personal\.journal:2:1: warning: .*\[core\/frontmatter-loosened-rule\]$/,
          ),
        ]);
      });
    }
  });
});

const shares = (price: string) => ({
  "a.journal": `P ${price} ACME $30.00\n\n2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n`,
});

describe("market value", () => {
  const fixtures = join(import.meta.dirname, "../fixtures/prices");
  const files = {
    "personal.journal": readFileSync(join(fixtures, "personal.journal"), "utf8"),
    "prices.journal": readFileSync(join(fixtures, "prices.journal"), "utf8"),
  };
  const priced = ["-j", "personal=personal.journal", "-j", "market=prices.journal"];
  const valuedBalance = [
    "                $200  Assets:Brokerage",
    "               $-200  Equity:Opening",
    "--------------------",
    "                   0",
    "",
  ].join("\n");
  const commodityBalance = [
    "             10 ACME  Assets:Brokerage",
    "            -10 ACME  Equity:Opening",
    "--------------------",
    "                   0",
    "",
  ].join("\n");

  it("keeps commodity totals without a valuation flag", async () => {
    const recorded = createIo(files);
    expect(await runCli(["balance", ...priced], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(commodityBalance);
  });

  it.each([
    ["-V", ["-V", "--now", "2025-01-01"]],
    ["--market", ["--market", "--now", "2025-01-01"]],
    ["-V with a slashed date", ["-V", "--now", "2025/01/01"]],
    ["-X", ["-X", "$", "--now", "2025-01-01"]],
    ["--exchange", ["--exchange", "$", "--now", "2025-01-01"]],
  ])("values the balance with %s", async (_label, flags) => {
    const recorded = createIo(files);
    expect(await runCli(["balance", ...flags, ...priced], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(valuedBalance);
    expect(recorded.stderr()).toBe("");
  });

  it("keeps commodity totals when --now is before the first price", async () => {
    const recorded = createIo(files);
    expect(await runCli(["balance", "-V", "--now", "2024-01-10", ...priced], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(commodityBalance);
  });

  it("values a single journal file", async () => {
    const source =
      "P 2024-01-15 ACME $20.00\n\n2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["balance", "-V", "--now", "2025-01-01", "a.journal"], recorded.io)).toBe(
      0,
    );
    expect(recorded.stdout()).toBe(valuedBalance);
  });

  // Rows are valued at their posting's date, before this price; ledger shows $200 only on a <Revalued> row, which ledgerlib does not print.
  it("values register rows at their posting's date", async () => {
    const recorded = createIo(files);
    const argv = ["register", "-V", "--now", "2025-01-01", ...priced, "brokerage"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      "2024-01-02 Buy shares           Assets:Brokerage            10 ACME      10 ACME\n",
    );
  });

  it("reads a pattern that looks like a flag after --", async () => {
    const recorded = createIo({
      "a.journal": "2024-01-02 Opening\n    Assets:-V  5 SGD\n    Equity:Opening\n",
    });
    const argv = ["register", "-V", "--now", "2025-01-01", "-j", "a=a.journal", "--", "-V"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Assets:-V");
  });

  describe("the current moment", () => {
    it("is the injected clock when -V has no --now", async () => {
      const recorded = createIo(shares("2025-01-02 03:00:00"));
      expect(await runCli(["balance", "-V", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("$300  Assets:Brokerage");
    });

    it("includes the time of day", async () => {
      const recorded = createIo(shares("2025-01-02 03:10:00"));
      expect(await runCli(["balance", "-V", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("10 ACME  Assets:Brokerage");
    });

    it("is the injected clock when -X has no --now", async () => {
      const recorded = createIo(shares("2025-01-02 03:00:00"));
      expect(await runCli(["balance", "-X", "$", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("$300  Assets:Brokerage");
    });

    it("is not read when --now is given", async () => {
      const recorded = createIo(shares("2025-01-02"), () => {
        throw new Error("the clock must not be read");
      });
      const argv = ["balance", "-V", "--now", "2025-01-02", "a.journal"];
      expect(await runCli(argv, recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("$300  Assets:Brokerage");
    });

    it("is not read without a valuation flag", async () => {
      const recorded = createIo(shares("2025-01-02"), () => {
        throw new Error("the clock must not be read");
      });
      expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    });
  });

  const valuationUsageErrors: readonly (readonly [string, readonly string[], string])[] = [
    [
      "-X without a commodity",
      ["balance", "-X"],
      '"-X" needs a commodity after it, such as -X EUR.',
    ],
    [
      "--exchange followed by another option",
      ["balance", "--exchange", "-j", "a=a.journal"],
      '"--exchange" needs a commodity after it, such as -X EUR.',
    ],
    [
      "--now without a date",
      ["balance", "--now"],
      '"--now" needs a date after it, such as --now 2024-01-15.',
    ],
    [
      "--now with a date that does not exist",
      ["balance", "-V", "--now", "2025-13-01", "a.journal"],
      '"--now" got "2025-13-01", which is not a date. Write a real date as YYYY-MM-DD, optionally followed by a space and HH:MM:SS, such as 2024-01-15 or 2024-01-15 12:00:00.',
    ],
    [
      "-X given twice",
      ["balance", "-X", "$", "-X", "EUR", "a.journal"],
      '"-X" can be given only once. Keep one commodity, such as -X EUR.',
    ],
    [
      "-X with an empty commodity",
      ["balance", "-X", "", "a.journal"],
      '"-X" needs a commodity after it, such as -X EUR.',
    ],
  ];

  for (const [name, argv, firstLine] of valuationUsageErrors) {
    it(`returns 2 and explains the issue for ${name}`, async () => {
      const recorded = createIo({ "a.journal": "" });
      expect(await runCli(argv, recorded.io)).toBe(2);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr().split("\n")[0]).toBe(firstLine);
      expect(recorded.stderr()).toContain("\nUsage: ledgerlib");
    });
  }

  it("checks the flags before reading the file", async () => {
    const recorded = createIo({});
    expect(await runCli(["balance", "-X"], recorded.io)).toBe(2);
    expect(recorded.stderr()).not.toContain("Cannot read");
  });

  it.each([
    ["-V", ["format", "-V", "a.journal"]],
    ["--market", ["format", "--market", "a.journal"]],
    ["-X", ["format", "-X", "$", "a.journal"]],
    ["--exchange", ["format", "--exchange", "$", "a.journal"]],
    ["--now", ["format", "--now", "2025-01-01", "a.journal"]],
    ["-B", ["format", "-B", "a.journal"]],
    ["--basis", ["format", "--basis", "a.journal"]],
  ])("rejects %s for format", async (_label, argv) => {
    const recorded = createIo({ "a.journal": "" });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(
      "format reads only the journal and its frontmatter, so it does not take -V, -X, -B or --now. Remove them, or use balance or register.",
    );
  });

  it("documents the options, what market value means, and an example", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("-V, --market");
    expect(recorded.stdout()).toContain("-X, --exchange COMMODITY");
    expect(recorded.stdout()).toContain("--now DATE[ HH:MM:SS]");
    expect(recorded.stdout()).toContain(
      "optionally followed by a space and a time written HH:MM:SS",
    );
    expect(recorded.stdout()).not.toContain("without a time of day");
    expect(recorded.stdout()).toContain("Market value is what an amount is worth");
    expect(recorded.stdout()).toContain(
      "ledgerlib balance -V -j personal=personal.journal -j market=prices.journal",
    );
  });
});

describe("lots", () => {
  const trades = [
    "account Assets:Brokerage",
    "    ; booking: fifo",
    "",
    "2024-01-10 Buy",
    "    Assets:Brokerage  10 ACME {$20.00}",
    "    Assets:Cash  $-200.00",
    "",
    "2024-03-10 Sell",
    "    Assets:Brokerage  -4 ACME @ $30.00",
    "    Assets:Cash  $120.00",
    "    Income:Gains",
    "",
  ].join("\n");

  it("reports open lots and the realised gain of a buy and a sale", async () => {
    const recorded = createIo({ "trades.journal": trades });
    expect(await runCli(["lots", "trades.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toContain("Open lots\nAssets:Brokerage  ACME\n");
    expect(recorded.stdout()).toContain("6 ACME");
    expect(recorded.stdout()).toContain("Disposals\n");
    expect(recorded.stdout()).toMatch(
      /2024-03-10 Assets:Brokerage +-4 ACME 2024-01-10 +\$120\.00 +\$80\.00 +\$40\.00\n/,
    );
  });

  it("narrows the report to the accounts matching a pattern", async () => {
    const recorded = createIo({ "trades.journal": trades });
    expect(await runCli(["lots", "trades.journal", "cash"], recorded.io)).toBe(0);
    expect(recorded.stdout()).not.toContain("ACME");
  });

  it("reads journals given with --journal, with patterns after the options", async () => {
    const recorded = createIo({ "trades.journal": trades });
    expect(await runCli(["lots", "-j", "trades=trades.journal", "brokerage"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("6 ACME");
  });

  it.each([
    ["-V", ["lots", "-V", "trades.journal"]],
    ["-X", ["lots", "-X", "$", "trades.journal"]],
    ["--now", ["lots", "--now", "2025-01-01", "trades.journal"]],
    ["-B", ["lots", "-B", "trades.journal"]],
    ["--basis", ["lots", "--basis", "trades.journal"]],
  ])("refuses %s", async (_label, argv) => {
    const recorded = createIo({ "trades.journal": trades });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(
      "lots reports quantities and cost, so it does not take -V, -X, -B or --now. Remove them, or use balance or register.",
    );
  });

  it("fails and prints nothing when a sale matches no lot", async () => {
    const source = [
      "account Assets:Brokerage",
      "    ; booking: fifo",
      "",
      "2024-01-10 Buy",
      "    Assets:Brokerage  10 ACME {$20.00}",
      "    Assets:Cash  $-200.00",
      "",
      "2024-03-10 Sell",
      "    Assets:Brokerage  -4 ACME {$25.00} @ $30.00",
      "    Assets:Cash  $120.00",
      "    Income:Gains",
      "",
    ].join("\n");
    const recorded = createIo({ "sell.journal": source });
    expect(await runCli(["lots", "sell.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toContain("error:");
    expect(recorded.stderr()).toContain("[lots/no-matching-lot]");
  });

  it("fails on an unknown booking method", async () => {
    const source = "account Assets:Brokerage\n    ; booking: hifo\n";
    const recorded = createIo({ "a.journal": source });
    expect(await runCli(["lots", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toContain("[lots/unknown-booking]");
  });

  it("documents the lots command, -B and the booking tag in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("lots <file> [pattern...]");
    expect(recorded.stdout()).toContain("-B, --basis");
    expect(recorded.stdout()).toContain("; booking: fifo");
  });
});

describe("transactions", () => {
  const listed = [
    "2024-01-03 Lunch",
    "    ; UUID: lunch-1",
    "    Expenses:Food  SGD 12.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-04 Coffee",
    "    Expenses:Food  SGD 4.50 @ USD 3.40",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("lists each transaction with its line, date, payee and uuid", async () => {
    const recorded = createIo({ "a.journal": listed });
    expect(await runCli(["transactions", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      "line 1  2024-01-03  Lunch  lunch-1\nline 6  2024-01-04  Coffee  (no uuid)  [also: cost]\n",
    );
    expect(recorded.stderr()).toBe("");
  });

  it("answers transaction rows with --json, each amount exactly as written", async () => {
    const recorded = createIo({ "a.journal": listed });
    expect(await runCli(["transactions", "--json", "a.journal"], recorded.io)).toBe(0);
    const response = JSON.parse(recorded.stdout()) as {
      readonly ok: boolean;
      readonly command: string;
      readonly rows: readonly Readonly<Record<string, unknown>>[];
    };
    expect(response.ok).toBe(true);
    expect(response.command).toBe("transactions");
    expect(response.rows[0]).toEqual({
      kind: "transaction",
      uuid: "lunch-1",
      address: "a.journal",
      line: 1,
      date: "2024-01-03",
      payee: "Lunch",
      postings: [
        { account: "Expenses:Food", amount: { commodity: "SGD", quantity: "12.00" } },
        { account: "Assets:Bank:Checking" },
      ],
      beyondFields: [],
      lostOnReplace: [],
    });
  });

  it("lists the focus journal of a set", async () => {
    const recorded = createIo({ "a.journal": listed, "b.journal": "" });
    expect(
      await runCli(["transactions", "-j", "home=a.journal", "-j", "other=b.journal"], recorded.io),
    ).toBe(0);
    expect(recorded.stdout()).toContain("line 1  2024-01-03  Lunch  lunch-1");
  });

  it("refuses a pattern, which it does not read", async () => {
    const recorded = createIo({ "a.journal": listed });
    expect(await runCli(["transactions", "a.journal", "Food"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain("Too many arguments: Food.");
  });

  it("names its own options when given another", async () => {
    const recorded = createIo({ "a.journal": listed });
    expect(await runCli(["transactions", "a.journal", "--bogus"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(
      'Unknown option "--bogus". transactions takes -j, --json and --config, and no pattern.',
    );
  });

  it("names what it lists when the file is missing", async () => {
    const recorded = createIo({});
    expect(await runCli(["transactions"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain("Missing the journal file whose transactions to list.");
  });

  it("refuses valuation, since it lists transactions as written", async () => {
    const recorded = createIo({ "a.journal": listed });
    expect(await runCli(["transactions", "-V", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(
      "transactions lists transactions as written, so it does not take -V, -X, -B or --now. Remove them.",
    );
  });
});

describe("print", () => {
  const book = [
    "; Example household journal",
    "account Assets:Bank:Checking",
    "",
    "2024-01-05 Example Grocer",
    "    Expenses:Food    USD 20.00",
    "    Assets:Bank:Checking",
    "",
    "include parts/2024-01.journal",
    "",
    "2024-02-10 Example Rail",
    "    Expenses:Transport  USD 5.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
  const part = "2024-01-20 Example Cafe\n    Expenses:Food  USD 3.50\n    Assets:Bank:Checking\n";
  const files = { "a.journal": book, "parts/2024-01.journal": part };
  const grocer =
    "2024-01-05 Example Grocer\n    Expenses:Food    USD 20.00\n    Assets:Bank:Checking\n";
  const rail =
    "2024-02-10 Example Rail\n    Expenses:Transport  USD 5.00\n    Assets:Bank:Checking\n";

  it("prints the transactions as written, the included part's at its include line", async () => {
    const recorded = createIo(files);
    expect(await runCli(["print", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe([grocer, part, rail].join("\n"));
    expect(recorded.stderr()).toBe("");
  });

  it("selects whole transactions by account and payee patterns and by dates", async () => {
    const byAccount = createIo(files);
    expect(await runCli(["print", "a.journal", "Transport"], byAccount.io)).toBe(0);
    expect(byAccount.stdout()).toBe(rail);
    const byPayee = createIo(files);
    expect(await runCli(["print", "a.journal", "Food", "and", "@Cafe"], byPayee.io)).toBe(0);
    expect(byPayee.stdout()).toBe(part);
    const byDate = createIo(files);
    expect(
      await runCli(["print", "-b", "2024-01-06", "-e", "2024-02-10", "a.journal"], byDate.io),
    ).toBe(0);
    expect(byDate.stdout()).toBe(part);
  });

  it("lays out the transactions in the journal's style, and as written with --raw", async () => {
    const styled = "#ledgerlib option format indent 2\n\n" + grocer;
    const formatted = createIo({ "a.journal": styled });
    expect(await runCli(["print", "a.journal"], formatted.io)).toBe(0);
    expect(formatted.stdout()).toBe(
      "2024-01-05 Example Grocer\n  Expenses:Food  USD 20.00\n  Assets:Bank:Checking\n",
    );
    const raw = createIo({ "a.journal": styled });
    expect(await runCli(["print", "--raw", "a.journal"], raw.io)).toBe(0);
    expect(raw.stdout()).toBe(grocer);
  });

  it("answers printed transaction rows with --json", async () => {
    const recorded = createIo(files);
    expect(await runCli(["print", "--json", "a.journal", "@Rail"], recorded.io)).toBe(0);
    const response = JSON.parse(recorded.stdout()) as {
      readonly command: string;
      readonly output: string;
      readonly rows: readonly Readonly<Record<string, unknown>>[];
    };
    expect(response.command).toBe("print");
    expect(response.output).toBe(rail);
    expect(response.rows).toMatchObject([{ kind: "printed-transaction", payee: "Example Rail" }]);
    expect(response.rows[0]).not.toHaveProperty("line");
  });

  it.each([
    [["-M"], "The print report has no intervals"],
    [["--depth", "2"], "it does not take --depth"],
    [["-S", "date"], "it does not take -S or --sort"],
  ])("refuses %j as a request issue", async (flags, message) => {
    const recorded = createIo(files);
    expect(await runCli(["print", ...flags, "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(message);
    expect(recorded.stdout()).toBe("");
  });

  it("refuses valuation, since it prints amounts as written", async () => {
    const recorded = createIo(files);
    expect(await runCli(["print", "-V", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(
      "print prints amounts as written, so it does not take -V, -X, -B or --now. Remove them.",
    );
  });

  it("refuses --flat, which only balance and budget read", async () => {
    const recorded = createIo(files);
    expect(await runCli(["print", "--flat", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(
      "print does not take --flat, which only balance and budget read.",
    );
  });

  it("refuses an option it does not have yet", async () => {
    const recorded = createIo(files);
    expect(await runCli(["print", "--head", "2", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain('Unknown option "--head".');
  });

  it("refuses --raw on another command", async () => {
    const recorded = createIo(files);
    expect(await runCli(["balance", "--raw", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(
      "balance does not take --raw, which only print reads. Remove it.",
    );
  });
});

describe("cost basis", () => {
  const trades = [
    "P 2024-06-01 ACME $50.00",
    "",
    "2024-01-10 Buy",
    "    Assets:Brokerage  10 ACME @ $20.00",
    "    Assets:Cash  $-200.00",
    "",
  ].join("\n");

  it("prints balance at cost with -B", async () => {
    const recorded = createIo({ "a.journal": trades });
    expect(await runCli(["balance", "-B", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toBe(
      [
        "                   0  Assets",
        "             $200.00    Brokerage",
        "            $-200.00    Cash",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("prints the register at cost with --basis", async () => {
    const recorded = createIo({ "a.journal": trades });
    expect(await runCli(["register", "--basis", "a.journal", "brokerage"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("$200");
    expect(recorded.stdout()).not.toContain("ACME");
  });

  it("does not need the clock for -B alone", async () => {
    const recorded = createIo({ "a.journal": trades }, () => {
      throw new Error("the clock must not be read");
    });
    expect(await runCli(["balance", "-B", "a.journal"], recorded.io)).toBe(0);
  });

  it("values the cost with -B -X at the --now date", async () => {
    const euros = [
      "P 2024-06-01 EUR $1.10",
      "",
      "2024-01-10 Buy",
      "    Assets:Brokerage  10 ACME @ 20 EUR",
      "    Assets:Cash  -200 EUR",
      "",
    ].join("\n");
    const recorded = createIo({ "a.journal": euros });
    expect(
      await runCli(["balance", "-B", "-X", "$", "--now", "2025-01-01", "a.journal"], recorded.io),
    ).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toContain("$220");
  });
});

describe("instruments", () => {
  const fixtures = join(import.meta.dirname, "../../plugins/conformance/fixtures/instruments");
  const termDeposit = readFileSync(join(fixtures, "term-deposit.journal"), "utf8");
  const withPrices = `${termDeposit}\nP 2026-01-01 SGD 0.75 USD\nP 2026-04-01 SGD 0.80 USD\n`;
  const report = [
    "Instruments as of 2026-04-15",
    "",
    "Open",
    "Matures     Account               Kind     Started         Principal    Accrued          Value    At maturity     Earned",
    "2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 10,000.00  SGD 86.30  SGD 10,086.30  SGD 10,173.56  SGD 86.30",
    "",
  ].join("\n");

  it("reports a term deposit to --now", async () => {
    const recorded = createIo({ "term.journal": termDeposit });
    expect(await runCli(["instruments", "term.journal", "--now", "2026-04-15"], recorded.io)).toBe(
      0,
    );
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toBe(report);
  });

  it("reports to the injected clock's date when --now is not given", async () => {
    const recorded = createIo(
      { "term.journal": termDeposit },
      () => new Date(2026, 3, 15, 9, 30, 0),
    );
    expect(await runCli(["instruments", "term.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(report);
  });

  it("reports to the injected clock's date when -V is given without --now", async () => {
    const recorded = createIo(
      { "term.journal": withPrices },
      () => new Date(2026, 3, 15, 9, 30, 0),
    );
    expect(await runCli(["instruments", "-V", "term.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Instruments as of 2026-04-15\n");
    expect(recorded.stdout()).toContain(
      "2026-07-15  Assets:Deposits:Term  deposit  2026-01-15    USD8000    USD69  USD8069      USD8139   USD69",
    );
  });

  it("values the report in another commodity with -X", async () => {
    const recorded = createIo({ "term.journal": withPrices });
    expect(
      await runCli(
        ["instruments", "-X", "USD", "--now", "2026-04-15", "term.journal"],
        recorded.io,
      ),
    ).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toBe(
      [
        "Instruments as of 2026-04-15",
        "",
        "Open",
        "Matures     Account               Kind     Started     Principal  Accrued    Value  At maturity  Earned",
        "2026-07-15  Assets:Deposits:Term  deposit  2026-01-15    USD8000    USD69  USD8069      USD8139   USD69",
        "",
      ].join("\n"),
    );
  });

  it("refuses -B with the plugin's message and prints nothing", async () => {
    for (const flag of ["-B", "--basis"]) {
      const recorded = createIo({ "term.journal": termDeposit });
      expect(await runCli(["instruments", flag, "term.journal"], recorded.io)).toBe(2);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr().split("\n")[0]).toBe(
        '"-B" does not apply to instruments, which report accrued interest and not weights. Remove -B; -V or -X value the amounts shown.',
      );
    }
  });

  it("still prints balance, with exit 0 and a warning, when interest is credited after maturity", async () => {
    const late = [
      termDeposit,
      "2026-08-01 Interest after maturity",
      "  Assets:Deposits:Term  SGD 50.00",
      "  Income:Interest",
      "",
    ].join("\n");
    const recorded = createIo({ "late.journal": late });
    expect(await runCli(["balance", "late.journal"], recorded.io)).toBe(0);
    expect(recorded.stderr()).toMatch(
      /^late\.journal:\d+:\d+: warning: .*\[instruments\/placement-after-maturity\]\n$/,
    );
    expect(recorded.stdout()).toContain("Deposits:Term");
  });

  it("reports a bill whose 30/360 term has no length", async () => {
    const shortBill = [
      "account Assets:Bills:Short",
      "  ; instrument: bill",
      "  ; maturity: 2026-05-31",
      "  ; day-count: 30/360",
      "  ; face: SGD 1,000.00",
      "",
      "2026-05-30 Buy treasury bill",
      "  Assets:Bills:Short  1 TBILLA @ SGD 999.00",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const recorded = createIo({ "bill.journal": shortBill });
    expect(await runCli(["instruments", "bill.journal", "--now", "2026-05-31"], recorded.io)).toBe(
      0,
    );
    expect(recorded.stdout()).toContain(
      "2026-05-31  Assets:Bills:Short  bill  2026-05-30     SGD999     SGD1  SGD1000      SGD1000    SGD1",
    );
  });

  it("narrows the report to the accounts matching a pattern", async () => {
    const matching = createIo({ "term.journal": termDeposit });
    expect(
      await runCli(["instruments", "term.journal", "deposits", "--now", "2026-04-15"], matching.io),
    ).toBe(0);
    expect(matching.stdout()).toBe(report);
    const other = createIo({ "term.journal": termDeposit });
    expect(
      await runCli(["instruments", "term.journal", "checking", "--now", "2026-04-15"], other.io),
    ).toBe(0);
    expect(other.stdout()).not.toContain("Assets:Deposits:Term");
  });

  it("documents the instruments command in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("instruments <file> [pattern...]");
    expect(recorded.stdout()).toContain(
      "Print each placement's maturity, accrued interest, value and what it has earned, to --now.",
    );
  });
});

/** Every quantity of the balance rows a command printed with --json. */
const quantitiesOf = (recorded: ReturnType<typeof createIo>): readonly string[] =>
  (
    JSON.parse(recorded.stdout()) as {
      readonly rows: readonly { readonly amounts: readonly { readonly quantity: string }[] }[];
    }
  ).rows.flatMap((row) => row.amounts.map(({ quantity }) => quantity));

const disabling = (...names: string[]) =>
  names.map((name) => `#ledgerlib plugin disable ${name}\n`).join("");

describe("configuration file", () => {
  const configPath = "/work/config.ledgerlib";
  const everyBuiltIn = [
    "Config file: none found, so every built-in plugin runs",
    "  commodities",
    "  accounts",
    "  balancing",
    "  budget (reports: budget)",
    "  journal-references",
    "  tags",
    "  prices",
    "  uuid (reports: transactions)",
    "  balance (reports: balance)",
    "  register (reports: register)",
    "  lots (reports: lots)",
    "  instruments (reports: instruments)",
    "  format",
    "  print (reports: print)",
    "",
  ].join("\n");
  const subset = disabling("register", "lots", "instruments", "format", "print");
  // The fewest built-ins a config may keep: the uuid plugin, whose rules have a floor,
  // stays, and so does the tags plugin it needs.
  const onlyCommodities = disabling(
    "accounts",
    "balancing",
    "budget",
    "journal-references",
    "prices",
    "balance",
    "register",
    "lots",
    "instruments",
    "format",
    "print",
  );
  const lunch = "2024-01-03 Lunch\n    Expenses:Food  12 SGD\n    Assets:Bank:Checking\n";

  it("lists every built-in plugin, with its reports, when no file is found", async () => {
    const recorded = createIo({});
    expect(await runCli(["plugins"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(everyBuiltIn);
    expect(recorded.stderr()).toBe("");
  });

  // A reader such as head closes the pipe early; one write fails at most once, where a write per
  // line left an EPIPE error unhandled and the command died with a status other than 0.
  it("writes the whole listing to stdout in one write", async () => {
    const recorded = createIo({});
    expect(await runCli(["plugins"], recorded.io)).toBe(0);
    expect(recorded.stdoutWrites()).toBe(1);
  });

  it("finds a file in a directory above the working directory", async () => {
    const recorded = createIo({ [configPath]: subset });
    const io: CliIo = { ...recorded.io, cwd: () => "/work/books/2024" };
    expect(await runCli(["plugins"], io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "Config file: /work/config.ledgerlib",
        "  commodities",
        "  accounts",
        "  balancing",
        "  budget (reports: budget)",
        "  journal-references",
        "  tags",
        "  prices",
        "  uuid (reports: transactions)",
        "  balance (reports: balance)",
        "",
      ].join("\n"),
    );
  });

  // No report requires the uuid plugin: each reads uuids only when it is loaded.
  it.each([
    ["register", []],
    ["lots", []],
    ["instruments", ["--now", "2026-04-15"]],
  ])(
    "runs %s with the uuid plugin replaced by one that reads no uuid, every uuid null",
    async (command, flags) => {
      const holdings = [
        "account Assets:Brokerage",
        "    ; booking: fifo",
        "account Assets:Deposits:Term",
        "    ; instrument: deposit",
        "    ; maturity: 2026-07-15",
        "    ; rate: 3.50%",
        "    ; day-count: act/365",
        "    ; compounding: simple",
        "    ; payout: maturity",
        "",
        "2026-01-10 Buy ACME",
        "    ; UUID: buy-1",
        "    Assets:Brokerage              10 ACME @ SGD 20.00",
        "    Assets:Bank:Checking",
        "",
        "2026-01-15 Place term deposit",
        "    ; UUID: place-1",
        "    Assets:Deposits:Term          SGD 10,000.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n");
      // The uuid plugin cannot be disabled alone, so a plugin of its name that reads
      // nothing takes its place.
      const recorded = createIo({
        [configPath]: `${disabling("uuid")}#ledgerlib plugin import @example.com/ledgerlib-no-uuid\n`,
        "a.journal": holdings,
      });
      const io: CliIo = {
        ...recorded.io,
        importPlugin: () => Promise.resolve({ default: () => definePlugin({ name: "uuid" }) }),
      };
      expect(await runCli([command, "--json", ...flags, "a.journal"], io)).toBe(0);
      const response = JSON.parse(recorded.stdout()) as {
        readonly rows: readonly Readonly<Record<string, unknown>>[];
      };
      const uuids = response.rows.filter((row) => "uuid" in row).map((row) => row["uuid"]);
      expect(uuids.length).toBeGreaterThan(0);
      expect(uuids.every((uuid) => uuid === null)).toBe(true);
    },
  );

  // A reader such as head may close the pipe, so an answer that fits one piece stays one write.
  it("writes a --json answer as JSON.stringify gives it, in one write", async () => {
    const fee = "2024-01-03 Fee\n    Expenses:Fees  SGD 1.005\n    Assets:Bank:Checking\n";
    const recorded = createIo({ "a.journal": fee });
    expect(await runCli(["register", "--json", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdoutWrites()).toBe(1);
    expect(recorded.stdout()).toBe(`${JSON.stringify(JSON.parse(recorded.stdout()), null, 2)}\n`);
  });

  it("carries row amounts to the decimals cap a config line sets", async () => {
    const fee = "2024-01-03 Fee\n    Expenses:Fees  SGD 1.005\n    Assets:Bank:Checking\n";
    const capped = (decimalsMax: number) =>
      createIo({
        [configPath]: `#ledgerlib config decimals-max ${decimalsMax}\n`,
        "a.journal": `commodity SGD\n    format SGD 1,000.00\n\n${fee}`,
      });
    const five = capped(5);
    expect(await runCli(["balance", "--json", "a.journal", "Fees"], five.io)).toBe(0);
    expect(quantitiesOf(five)).toEqual(["1.005", "1.005"]);
    const none = capped(0);
    expect(await runCli(["balance", "--json", "a.journal", "Fees"], none.io)).toBe(0);
    expect(quantitiesOf(none)).toEqual(["1.005", "1.005"]);
  });

  it("prints every place a journal writes with format, whatever decimals-max the config sets", async () => {
    const written =
      "commodity USD\n    format USD 1,000.00\n\n2026-01-02 Buy\n    Assets:Brokerage  10 ACME @ USD 1.2345678\n    Assets:Bank:Checking  USD -12.345678\n";
    const recorded = createIo({
      [configPath]: "#ledgerlib config decimals-max 0\n",
      "a.journal": written,
    });
    expect(await runCli(["format", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(written);
  });

  it("names the report and the configuration key when no loaded plugin provides it", async () => {
    const recorded = createIo({
      [configPath]: subset,
      "a.journal": lunch,
    });
    expect(await runCli(["register", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe(
      '/work/config.ledgerlib: error: No loaded plugin provides the "register" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.\n',
    );
  });

  it("still runs the reports its plugins provide", async () => {
    const recorded = createIo({
      [configPath]: subset,
      "a.journal": lunch,
    });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("Expenses:Food");
  });

  it("uses the file named by --config instead of the one found", async () => {
    const recorded = createIo({
      [configPath]: subset,
      "/work/other.ledgerlib": onlyCommodities,
    });
    expect(await runCli(["plugins", "--config", "other.ledgerlib"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      "Config file: other.ledgerlib\n  commodities\n  tags\n  uuid (reports: transactions)\n",
    );
  });

  it("lets --config come before the command", async () => {
    const recorded = createIo({
      "/work/other.ledgerlib": onlyCommodities,
    });
    expect(await runCli(["--config", "other.ledgerlib", "plugins"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      "Config file: other.ledgerlib\n  commodities\n  tags\n  uuid (reports: transactions)\n",
    );
  });

  it("describes the options in the usage text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain(
      [
        "  --config <path>               Read the plugins, their options and the decimals cap from this config file.",
        "                                Without it, the nearest config.ledgerlib in the working directory or above it is used,",
        "                                and with none, every built-in plugin runs. format and uuid do not read the config, so they do not take this option.",
        "                                A config.ledgerlib in any parent directory applies; ledgerlib plugins shows which file is in use.",
        "",
      ].join("\n"),
    );
  });

  it("says in the usage text that row amounts are exact, with a fraction where decimals never end", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain(
      [
        "                                A row's amounts are exact: one whose decimals never end is rounded to the decimals cap, 5 places unless",
        "                                #ledgerlib config decimals-max sets another, with its exact fraction beside it.",
        "                                balance, register, budget, lots, instruments, transactions and print take it;",
        "",
      ].join("\n"),
    );
  });

  describe("a file with an issue", () => {
    const prefix = "/work/config.ledgerlib: error: ";
    const known =
      "commodities, accounts, balancing, budget, journal-references, tags, prices, uuid, balance, register, lots, instruments, format, print";
    const issues: readonly (readonly [string, string, readonly string[]])[] = [
      [
        "an unknown keyword",
        "#ledgerlib nope\n",
        [
          'Line 1: A config has no ledgerlib line "nope". A config reads #ledgerlib plugin import <specifier>, #ledgerlib plugin disable <name>, #ledgerlib option <plugin> <name> <value>, #ledgerlib rule <code> <severity>, #ledgerlib set <surface> <name> <value> and #ledgerlib config <name> <value>.',
        ],
      ],
      [
        "two unknown built-in plugins",
        "#ledgerlib plugin disable no-such-plugin\n#ledgerlib plugin disable other-plugin\n",
        [
          `Line 1: There is no built-in plugin "no-such-plugin" to disable. The built-in plugins are ${known}; to turn off a plugin you import, remove its import line.`,
          `Line 2: There is no built-in plugin "other-plugin" to disable. The built-in plugins are ${known}; to turn off a plugin you import, remove its import line.`,
        ],
      ],
      [
        "options for a plugin that is not loaded",
        "#ledgerlib plugin disable instruments\n#ledgerlib plugin disable lots\n#ledgerlib option lots a 1\n",
        [
          'Line 3: The config sets options for the plugin "lots", which is not loaded. Remove its #ledgerlib plugin disable line, or remove its option lines.',
        ],
      ],
      [
        "options for a plugin that takes none",
        "#ledgerlib option commodities a 1\n",
        ['Line 1: The plugin "commodities" takes no options. Remove its option lines.'],
      ],
      [
        "a plugin uses line, which belongs in a journal",
        "#ledgerlib plugin uses lots\n",
        [
          'Line 1: A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses lots" means nothing here. Write it at the top of a journal that needs "lots", and remove it from the config.',
        ],
      ],
      [
        "a transaction, which a config cannot hold",
        lunch,
        [
          "Line 1: A config holds only ledgerlib lines, comments, comment blocks and blank lines, so a transaction is refused here. Move it to a journal.",
        ],
      ],
      [
        "a mistake in an MCP server setting, which the tool also reads",
        "#ledgerlib set mcp extensions []\n",
        [
          'Line 1: The MCP server\'s setting "extensions" must be a list of one or more file extensions, such as [".journal", ".ledger"].',
        ],
      ],
    ];

    for (const [label, content, messages] of issues) {
      it(`prints one line per issue and exits 1 for ${label}`, async () => {
        const recorded = createIo({ [configPath]: content, "a.journal": lunch });
        expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
        expect(recorded.stdout()).toBe("");
        expect(recorded.stderr()).toBe(messages.map((message) => `${prefix}${message}\n`).join(""));
      });
    }

    for (const name of ["__proto__", "constructor"]) {
      it(`treats ${name} as an ordinary plugin name, not as a way to reach options`, async () => {
        const recorded = createIo({
          [configPath]: `#ledgerlib option ${name} a 1\n`,
        });
        expect(await runCli(["plugins"], recorded.io)).toBe(1);
        expect(recorded.stderr()).toBe(
          `${prefix}Line 1: The config sets options for the plugin "${name}", which is not loaded. Import a plugin named "${name}", or remove its option lines.\n`,
        );
      });
    }

    it("says a found file that cannot be read is not the fault of --config", async () => {
      const recorded = createIo({ [configPath]: "" });
      const io: CliIo = {
        ...recorded.io,
        readFile: () => {
          throw new Error("EACCES");
        },
      };
      expect(await runCli(["plugins"], io)).toBe(1);
      expect(recorded.stderr()).toBe(
        "/work/config.ledgerlib: error: The file was found but cannot be read. Check that you may read it, or pass --config <path> to use another file.\n",
      );
    });

    it("refuses imports in a file found in a parent directory", async () => {
      const recorded = createIo({
        [configPath]: "#ledgerlib plugin import @example.com/ledgerlib-tax\n",
      });
      const io: CliIo = { ...recorded.io, cwd: () => "/work/books" };
      expect(await runCli(["plugins"], io)).toBe(1);
      expect(recorded.stderr()).toBe(
        "/work/config.ledgerlib: error: Line 1: This import line is in a config file found in a parent of the working directory, and only a config file in the working directory or one given with --config may load plugins. Run ledgerlib from /work, or pass --config /work/config.ledgerlib.\n",
      );
    });

    it("uses the last --config when it is repeated", async () => {
      const recorded = createIo({
        "/work/first.ledgerlib": subset,
        "/work/second.ledgerlib": onlyCommodities,
      });
      expect(
        await runCli(
          ["plugins", "--config", "first.ledgerlib", "--config", "second.ledgerlib"],
          recorded.io,
        ),
      ).toBe(0);
      expect(recorded.stdout()).toBe(
        "Config file: second.ledgerlib\n  commodities\n  tags\n  uuid (reports: transactions)\n",
      );
    });

    it("tells a journal to load a plugin its frontmatter requires but the file did not", async () => {
      const required = "#ledgerlib plugin uses lots\n\n" + lunch;
      const recorded = createIo({
        [configPath]: subset,
        "a.journal": required,
      });
      await runCli(["balance", "a.journal"], recorded.io);
      expect(recorded.stderr()).toContain(
        'Load "lots" in the config, or remove the lines that name it from this journal\'s frontmatter.',
      );
    });

    it("names the unknown built-in plugin", async () => {
      const recorded = createIo({
        [configPath]: "#ledgerlib plugin disable no-such-plugin\n",
      });
      expect(await runCli(["plugins"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toContain("no-such-plugin");
    });

    it("names the plugin whose options have nothing to apply to", async () => {
      const recorded = createIo({
        "/work/bad.ledgerlib": "#ledgerlib option prices from []\n",
      });
      expect(await runCli(["plugins", "--config", "bad.ledgerlib"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toMatch(/^bad\.ledgerlib: error: .*prices/);
    });

    it("says the file cannot be read when --config names a missing file", async () => {
      const recorded = createIo({});
      expect(await runCli(["plugins", "--config", "missing.ledgerlib"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toMatch(/^missing\.ledgerlib: error: The file cannot be read/);
    });
  });

  describe("rules", () => {
    const undeclared =
      "account Assets:Bank:Checking\n\n2024-01-06 Lunch\n    Expenses:Food  12 SGD\n    Assets:Bank:Checking\n";
    const strict = "#ledgerlib rule accounts/undeclared-account error\n";

    it("applies the severity the file sets", async () => {
      const recorded = createIo({ [configPath]: strict, "a.journal": undeclared });
      expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toContain(
        'a.journal:4:1: error: The account "Expenses:Food" is used but never declared.',
      );
      expect(recorded.stderr()).toContain("[accounts/undeclared-account]");
    });

    it("warns when a journal's frontmatter loosens a rule the file tightened", async () => {
      const loosening = "#ledgerlib rule accounts/undeclared-account warning\n\n";
      const recorded = createIo({ [configPath]: strict, "a.journal": loosening + undeclared });
      await runCli(["balance", "a.journal"], recorded.io);
      expect(recorded.stderr()).toMatch(
        /a\.journal:1:1: warning: .*\[core\/frontmatter-loosened-rule\]\n/,
      );
    });
  });

  describe("a config that lowers budget/unsupported-period", () => {
    const lowering = "#ledgerlib rule budget/unsupported-period warning\n";
    const spending = "\n2024-01-05 Example Grocer\n    Expenses:Food  25 SGD\n    Assets:Cash\n";

    it("still refuses a period ledger refuses, such as a note after it", async () => {
      const recorded = createIo({
        [configPath]: lowering,
        "note.journal": `~ biweekly ; groceries\n    Expenses:Food  200 SGD\n    Assets:Cash\n${spending}`,
      });
      expect(
        await runCli(["balance", "--config", "config.ledgerlib", "note.journal"], recorded.io),
      ).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toContain(
        'note.journal:1:3: error: The period "biweekly ; groceries" cannot be read at ";": ledger refuses it.',
      );
      expect(recorded.stderr()).toContain("[budget/unread-period]");
    });

    it("warns and reports on a period ledger reads and budgets", async () => {
      const recorded = createIo({
        [configPath]: lowering,
        "biweekly.journal": `~ biweekly\n    Expenses:Food  200 SGD\n    Assets:Cash\n${spending}`,
      });
      expect(
        await runCli(["balance", "--config", "config.ledgerlib", "biweekly.journal"], recorded.io),
      ).toBe(0);
      expect(recorded.stderr()).toMatch(
        /biweekly\.journal:1:3: warning: .*\[budget\/unsupported-period\]/u,
      );
      expect(recorded.stdout()).toContain("Expenses:Food");
    });
  });

  describe("run-wide plugin options", () => {
    it("refuses price journals set for the whole run, since each journal names its own", async () => {
      const recorded = createIo({
        "personal.journal":
          "2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n",
        [configPath]: '#ledgerlib option prices from ["market"]\n',
      });
      expect(await runCli(["balance", "personal.journal"], recorded.io)).toBe(1);
      expect(recorded.stdout()).toBe("");
      expect(recorded.stderr()).toBe(
        '/work/config.ledgerlib: error: Line 1: The plugin "prices" reads its options only from each journal\'s frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.\n',
      );
    });
  });

  describe("usage", () => {
    const usageErrors: readonly (readonly [string, readonly string[], string])[] = [
      [
        "--config without a value",
        ["plugins", "--config"],
        "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
      ],
      [
        "--config with an empty value",
        ["plugins", "--config", ""],
        "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
      ],
      [
        "format with --config",
        ["format", "a.journal", "--config", "x.json"],
        "format reads only the journal and its frontmatter, so it does not read the config. Remove --config, or use balance or register.",
      ],
      ["plugins with a file", ["plugins", "a.journal"], "Too many arguments: a.journal."],
      [
        "plugins with --journal",
        ["plugins", "-j", "a=a.journal"],
        "plugins does not read journals, so it does not take --journal. Remove it.",
      ],
      [
        "plugins with -V",
        ["plugins", "-V"],
        "plugins lists the loaded plugins, so it does not take -V, -X, -B or --now. Remove them.",
      ],
      [
        "plugins with --now",
        ["plugins", "--now", "2025-01-01"],
        "plugins lists the loaded plugins, so it does not take -V, -X, -B or --now. Remove them.",
      ],
    ];

    for (const [label, argv, firstLine] of usageErrors) {
      it(`returns 2 for ${label}`, async () => {
        const recorded = createIo({ "a.journal": "" });
        expect(await runCli(argv, recorded.io)).toBe(2);
        expect(recorded.stdout()).toBe("");
        expect(recorded.stderr().split("\n")[0]).toBe(firstLine);
        expect(recorded.stderr()).toContain("\nUsage: ledgerlib <command> <file> [pattern...]");
      });
    }
  });
});

function parsed(stdout: string): unknown {
  expect(stdout.endsWith("\n")).toBe(true);
  return JSON.parse(stdout);
}

function pricedShares(price: string) {
  return {
    "a.journal": `P ${price} ACME $30.00\n\n2024-01-02 Buy shares\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n`,
  };
}

describe("--json", () => {
  const clean =
    "2024-01-02 Opening\n    Assets:Bank:Checking  100 SGD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12 SGD\n    Assets:Bank:Checking\n";
  const unbalanced = "2024-01-02 Lunch\n    Expenses:Food  12 SGD\n    Assets:Cash  -10 SGD\n";
  it("prints the whole response of a clean journal and nothing on stderr", async () => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(["balance", "--json", "a.journal"], recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toEqual({
      ok: true,
      command: "balance",
      output: [
        "              88 SGD  Assets:Bank:Checking",
        "            -100 SGD  Equity:Opening",
        "              12 SGD  Expenses:Food",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
      rows: [
        {
          kind: "account",
          account: "Assets:Bank:Checking",
          depth: 0,
          amounts: [{ commodity: "SGD", quantity: "88" }],
        },
        {
          kind: "account",
          account: "Equity:Opening",
          depth: 0,
          amounts: [{ commodity: "SGD", quantity: "-100" }],
        },
        {
          kind: "account",
          account: "Expenses:Food",
          depth: 0,
          amounts: [{ commodity: "SGD", quantity: "12" }],
        },
        { kind: "grand-total", amounts: [] },
      ],
      diagnostics: [],
      journals: [{ name: "a", address: "a.journal", version: versionOfText(clean) }],
    });
    expect(recorded.stdout()).toBe(`${JSON.stringify(parsed(recorded.stdout()), null, 2)}\n`);
    expect(recorded.stderr()).toBe("");
  });

  it("accepts --json anywhere before --", async () => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(["--json", "register", "a.journal", "food"], recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toMatchObject({ ok: true, command: "register" });
  });

  it("reports an error diagnostic with its location, exit 1 and an empty stderr", async () => {
    const recorded = createIo({ "a.journal": unbalanced });
    expect(await runCli(["balance", "a.journal", "--json"], recorded.io)).toBe(1);
    expect(parsed(recorded.stdout())).toEqual({
      ok: false,
      command: "balance",
      diagnostics: [
        {
          on: "line",
          journal: "a",
          address: "a.journal",
          line: 1,
          column: 1,
          severity: "error",
          code: "balancing/unbalanced",
          message:
            "The postings do not add up to zero; they are off by 2 SGD. Change an amount, or leave one posting without an amount so it takes up the difference.",
        },
        {
          on: "request",
          kind: "journal",
          code: "journal/has-errors",
          subject: "a.journal",
          message:
            "a.journal has an error, so balance did not run. Fix the errors the diagnostics list, then try again.",
        },
      ],
      journals: [{ name: "a", address: "a.journal", version: versionOfText(unbalanced) }],
    });
    expect(recorded.stderr()).toBe("");
  });

  it("reports a bad pattern as a request issue with exit 2", async () => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(["register", "--json", "a.journal", "("], recorded.io)).toBe(2);
    const response = parsed(recorded.stdout());
    expect(response).toMatchObject({
      ok: false,
      command: "register",
      diagnostics: [
        { on: "request", kind: "request", code: "request/invalid", subject: "register" },
      ],
    });
    expect(recorded.stderr()).toBe("");
  });

  it("reports an unreadable journal as a journal issue with exit 1", async () => {
    const recorded = createIo({});
    expect(await runCli(["lots", "--json", "missing.journal"], recorded.io)).toBe(1);
    expect(parsed(recorded.stdout())).toEqual({
      ok: false,
      command: "lots",
      diagnostics: [
        {
          on: "request",
          kind: "journal",
          code: "journal/missing",
          subject: "missing.journal",
          message:
            "Cannot read missing.journal. Check that the file exists and can be read, then try again.",
        },
      ],
      journals: [{ name: "missing", address: "missing.journal" }],
    });
    expect(recorded.stderr()).toBe("");
  });

  it("reports a bad configuration file as one configuration issue per message", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib":
        "#ledgerlib plugin disable no-such-plugin\n#ledgerlib plugin disable other-plugin\n",
      "a.journal": clean,
    });
    expect(await runCli(["balance", "--json", "a.journal"], recorded.io)).toBe(1);
    const known =
      "commodities, accounts, balancing, budget, journal-references, tags, prices, uuid, balance, register, lots, instruments, format, print";
    expect(parsed(recorded.stdout())).toEqual({
      ok: false,
      command: "balance",
      diagnostics: ["no-such-plugin", "other-plugin"].map((name, index) => ({
        on: "request",
        kind: "config",
        code: "config/invalid",
        subject: "/work/config.ledgerlib",
        message: `Line ${index + 1}: There is no built-in plugin "${name}" to disable. The built-in plugins are ${known}; to turn off a plugin you import, remove its import line.`,
      })),
      journals: [],
    });
    expect(recorded.stderr()).toBe("");
  });

  it("values with -V at the injected clock", async () => {
    const recorded = createIo(pricedShares("2025-01-02 03:00:00"));
    expect(await runCli(["balance", "--json", "-V", "a.journal"], recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toEqual({
      ok: true,
      command: "balance",
      output: [
        "                $300  Assets:Brokerage",
        "               $-300  Equity:Opening",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
      rows: [
        {
          kind: "account",
          account: "Assets:Brokerage",
          depth: 0,
          amounts: [{ commodity: "$", quantity: "300" }],
        },
        {
          kind: "account",
          account: "Equity:Opening",
          depth: 0,
          amounts: [{ commodity: "$", quantity: "-300" }],
        },
        { kind: "grand-total", amounts: [] },
      ],
      diagnostics: [],
      journals: [{ name: "a", address: "a.journal", version: expect.any(String) }],
    });
  });

  it.each([
    [
      "format",
      ["format", "--json", "a.journal"],
      "format reads only the journal and its frontmatter, so it does not take --json. Remove it, or use balance, register, budget, lots, instruments, transactions or print.",
    ],
    [
      "plugins",
      ["plugins", "--json"],
      "plugins lists the loaded plugins as text, so it does not take --json. Remove it.",
    ],
  ])("is refused by %s with a usage error", async (_label, argv, firstLine) => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(firstLine);
  });

  it("names in format's refusal exactly the report commands, each of which takes --json", async () => {
    const refused = createIo({ "a.journal": clean });
    expect(await runCli(["format", "--json", "a.journal"], refused.io)).toBe(2);
    const named = /, or use (.+)\.$/.exec(refused.stderr().split("\n")[0] ?? "")?.[1] ?? "";
    expect(named.split(/, | or /)).toEqual([...reportCommands]);
    for (const command of reportCommands) {
      const recorded = createIo({ "a.journal": clean });
      expect(await runCli([command, "--json", "a.journal"], recorded.io)).toBe(0);
      expect(JSON.parse(recorded.stdout())).toMatchObject({ ok: true, command });
    }
  });

  it("refuses --json on every command that is not a report command", async () => {
    const others = commandsInUsage().filter((command) => !includes(reportCommands, command));
    expect(others).toEqual([...textCommands]);
    for (const command of others) {
      const recorded = createIo({ "a.journal": clean });
      const argv = command === "plugins" ? [command, "--json"] : [command, "--json", "a.journal"];
      expect(await runCli(argv, recorded.io)).toBe(2);
      expect(recorded.stderr().split("\n")[0]).toMatch(/does not take --json\./);
    }
  });

  it("says in its usage which commands take --json, from the same lists", () => {
    expect(commandsInUsage().toSorted()).toEqual([...textCommands, ...reportCommands].toSorted());
    const said = usage.split("\n").map((line) => line.trim());
    expect(said).toContain(`${joinWords(reportCommands, "and")} take it;`);
    expect(said).toContain(`${joinWords(textCommands, "and")} do not.`);
  });

  it("reads a pattern after -- even when it looks like --json", async () => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(["register", "a.journal", "--", "--json"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr()).toBe("");
  });

  it.each([
    [
      "a journal name with a colon",
      ["balance", "--json", "-j", "my:books=a.journal"],
      '"my:books" cannot be used as a journal name. Choose a name without a colon, a double space, a tab, a space at either end, or a leading ( [ * or !, for example personal.',
      [{ name: "my:books", address: "a.journal" }],
    ],
    [
      "the same journal name twice",
      ["balance", "--json", "-j", "personal=a.journal", "-j", "personal=b.journal"],
      'The journal name "personal" is used twice. Give each journal its own name.',
      [
        { name: "personal", address: "a.journal" },
        { name: "personal", address: "b.journal" },
      ],
    ],
  ])("reports %s as a request issue with exit 2", async (_label, argv, message, journals) => {
    const recorded = createIo({ "a.journal": clean, "b.journal": clean });
    expect(await runCli(argv, recorded.io)).toBe(2);
    // The journals the command line names are listed, none read.
    expect(parsed(recorded.stdout())).toEqual({
      ok: false,
      command: "balance",
      diagnostics: [
        { on: "request", kind: "request", code: "request/invalid", subject: "balance", message },
      ],
      journals,
    });
    expect(recorded.stderr()).toBe("");
  });

  it("answers config/guarded-rule for a config that sets a rule below its floor", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib rule commodities/commodity-alias off\n",
      "a.journal": clean,
    });
    expect(await runCli(["balance", "--json", "a.journal"], recorded.io)).toBe(1);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: false,
      diagnostics: [
        {
          on: "request",
          kind: "config",
          code: "config/guarded-rule",
          subject: "/work/config.ledgerlib",
          message: expect.stringContaining('below its floor "error"'),
        },
      ],
    });
  });

  it("reads the configuration file before it checks the journal names", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib plugin disable no-such-plugin\n",
      "a.journal": clean,
    });
    expect(await runCli(["balance", "--json", "-j", "my:books=a.journal"], recorded.io)).toBe(1);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: false,
      diagnostics: [
        {
          on: "request",
          kind: "config",
          code: "config/invalid",
          subject: "/work/config.ledgerlib",
        },
      ],
    });
  });

  it.each([
    [
      "--now with a date that does not exist",
      ["balance", "--json", "--now", "nope", "a.journal"],
      "balance",
      '"--now" got "nope", which is not a date. Write a real date as YYYY-MM-DD, optionally followed by a space and HH:MM:SS, such as 2024-01-15 or 2024-01-15 12:00:00.',
    ],
    [
      "-X without a commodity",
      ["register", "a.journal", "-X", "--json"],
      "register",
      '"-X" needs a commodity after it, such as -X EUR.',
    ],
  ])("reports %s as a request issue with exit 2", async (_label, argv, command, message) => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(parsed(recorded.stdout())).toEqual({
      ok: false,
      command,
      diagnostics: [
        { on: "request", kind: "request", code: "request/invalid", subject: command, message },
      ],
      journals: [],
    });
    expect(recorded.stderr()).toBe("");
  });

  it("keeps a mistake in the shape of the command line as usage text with --json", async () => {
    const recorded = createIo({ "a.journal": clean });
    expect(await runCli(["balance", "--json", "--nope", "a.journal"], recorded.io)).toBe(2);
    expect(recorded.stdout()).toBe("");
    expect(recorded.stderr().split("\n")[0]).toBe(
      'Unknown option "--nope". To match an account that starts with "-", put -- before the pattern.',
    );
  });

  it("documents --json in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("  --json    ");
  });
});

// Expected text is the output of ledger 3.4.1 with the same options on the same journal.
describe("report filters and periods", () => {
  const spending = [
    "2024-01-05 Example Grocer",
    "    Expenses:Food:Groceries  USD 50.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-03 Example Grocer",
    "    Expenses:Food:Groceries  USD 40.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-10 Example Rail",
    "    Expenses:Transport  USD 30.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("sums the register by month with -M", async () => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(["register", "-M", "a.journal", "Expenses"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "2024-01-01 - 2024-01-31         Expense:Food:Groceries    USD 50.00    USD 50.00",
        "2024-02-01 - 2024-02-29         Expense:Food:Groceries    USD 40.00    USD 90.00",
        "                                Expenses:Transport        USD 30.00   USD 120.00",
        "",
      ].join("\n"),
    );
    expect(recorded.stderr()).toBe("");
  });

  it("reads dates, depth and payee patterns joined to account patterns by and", async () => {
    const recorded = createIo({ "a.journal": spending });
    const argv = [
      "balance",
      "-b",
      "2024-02",
      "--depth",
      "1",
      "a.journal",
      "Expenses",
      "and",
      "@grocer",
    ];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("           USD 40.00  Expenses\n");
  });

  it.each([
    [["(", "Food", "Transport", ")", "and", "@grocer"], "USD 90.00"],
    [["(Food", "Transport)", "and", "(@grocer", "@rail)"], "USD 120.00"],
    [["Transport", "and", "(", "@grocer", "@rail", ")"], "USD 30.00"],
  ])("reads the pattern groups %j", async (patterns, total) => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(["balance", "--depth", "1", "a.journal", ...patterns], recorded.io)).toBe(
      0,
    );
    expect(recorded.stdout()).toBe(`${total.padStart(20)}  Expenses\n`);
  });

  it("prints period rows in the --json response", async () => {
    const recorded = createIo({ "a.journal": spending });
    const argv = ["register", "--json", "-Y", "a.journal", "Transport"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: true,
      rows: [
        {
          kind: "period",
          begin: "2024-01-01",
          end: "2025-01-01",
          account: "Expenses:Transport",
          amounts: [{ commodity: "USD", quantity: "30.00" }],
          total: [{ commodity: "USD", quantity: "30.00" }],
        },
      ],
    });
  });

  it("lists accounts by their full names with --flat", async () => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(["balance", "--flat", "a.journal", "Expenses"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(
      [
        "           USD 90.00  Expenses:Food:Groceries",
        "           USD 30.00  Expenses:Transport",
        "--------------------",
        "          USD 120.00",
        "",
      ].join("\n"),
    );
    expect(recorded.stderr()).toBe("");
  });

  it("gives each flat account row depth 0 in the --json response", async () => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(["balance", "--json", "a.journal", "--flat", "Food"], recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: true,
      rows: [
        {
          kind: "account",
          account: "Expenses:Food:Groceries",
          depth: 0,
          amounts: [{ commodity: "USD", quantity: "90.00" }],
        },
        { kind: "grand-total", amounts: [{ commodity: "USD", quantity: "90.00" }] },
      ],
    });
  });

  it("reads --flat after -- as a pattern", async () => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(["balance", "a.journal", "--", "--flat"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("");
  });

  it.each([
    [
      ["balance", "--flat", "--depth", "1", "a.journal"],
      'The balance report takes "--flat" or "--depth", not both',
    ],
    [
      ["register", "--flat", "a.journal"],
      "register does not take --flat, which only balance and budget read. Remove it.",
    ],
    [["balance", "-M", "a.journal"], "The balance report has no intervals"],
    [["register", "-M", "-Y", "a.journal"], "An interval can be given only once"],
    [["register", "-p", "last month", "a.journal"], '"last" in a period cannot be read'],
    [
      ["register", "a.journal", "Food", "@Rail"],
      'Put "and" between account patterns and payee patterns',
    ],
    [
      ["register", "a.journal", "(", "Food", "Transport", ")"],
      'Brackets are read only around the patterns on one side of "and"',
    ],
    [
      ["lots", "-M", "a.journal"],
      "lots does not take -b, -e, -p, -D, -W, -M, --quarterly, -Y, --depth or -S",
    ],
    [
      ["register", "a.journal", "@Cafe@Rail"],
      'Ledger reads "@" in @Cafe@Rail as starting another query term, even after a backslash or inside [ ], so it cannot match a "@" in a payee. Write "." in its place to match any one character, as in @Cafe.Rail.',
    ],
    [
      ["register", "a.journal", "@@Rail"],
      '"@Rail" is read as a query word or symbol, and only payee patterns are supported.',
    ],
  ])("refuses %j with exit 2", async (argv, message) => {
    const recorded = createIo({ "a.journal": spending });
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(message);
    expect(recorded.stdout()).toBe("");
  });
});

// The budget report never reads today's date, so a test whose clock is read fails.
function noClock(): Date {
  throw new Error("The budget report must not read the clock.");
}

function usd(quantity: string) {
  return [{ commodity: "USD", quantity }];
}

// Expected text is ledger 3.4.1's `budget` on the same journal, with the percent blank where the budget is 0.
describe("budget", () => {
  const plan = [
    "~ monthly",
    "    Expenses:Food          USD 400.00",
    "    Expenses:Rent          USD 1000.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-05 Example Grocer",
    "    Expenses:Food          USD 350.00",
    "    Assets:Bank:Checking",
    "",
    "2024-01-10 Example Landlord",
    "    Expenses:Rent          USD 1000.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-03 Example Grocer",
    "    Expenses:Food          USD 450.00",
    "    Assets:Bank:Checking",
    "",
    "2024-02-20 Example Cinema",
    "    Expenses:Fun           USD 30.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  const february = [
    " USD -480.00 USD -1400.00   USD 920.00   34%  Assets:Bank:Checking",
    "  USD 450.00  USD 1400.00  USD -950.00   32%  Expenses",
    "  USD 450.00   USD 400.00    USD 50.00  112%    Food",
    "           0  USD 1000.00 USD -1000.00     0    Rent",
    "------------ ------------ ------------ -----",
    "  USD -30.00            0   USD -30.00",
    "",
  ].join("\n");

  it("prints each budgeted account's actual, budget, difference and percent for a period", async () => {
    const recorded = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "-p", "2024-02", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(february);
    expect(recorded.stderr()).toBe("");
  });

  it("reads --period, --begin and --end as -p, -b and -e", async () => {
    for (const argv of [
      ["budget", "--period", "2024-02", "a.journal"],
      ["budget", "-b", "2024-02", "-e", "2024-03", "a.journal"],
      ["budget", "--begin", "2024-02-01", "--end", "2024-03-01", "a.journal"],
    ]) {
      const recorded = createIo({ "a.journal": plan }, noClock);
      expect(await runCli(argv, recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(february);
    }
  });

  it("covers the journal's first to last transaction without a period, and runs to --now when given", async () => {
    const journalSpan = [
      "USD -1830.00 USD -2800.00   USD 970.00   65%  Assets:Bank:Checking",
      " USD 1800.00  USD 2800.00 USD -1000.00   64%  Expenses",
      "  USD 800.00   USD 800.00            0  100%    Food",
      " USD 1000.00  USD 2000.00 USD -1000.00   50%    Rent",
      "------------ ------------ ------------ -----",
      "  USD -30.00            0   USD -30.00",
      "",
    ].join("\n");
    const toApril = [
      "USD -1830.00 USD -5600.00  USD 3770.00   33%  Assets:Bank:Checking",
      " USD 1800.00  USD 5600.00 USD -3800.00   32%  Expenses",
      "  USD 800.00  USD 1600.00  USD -800.00   50%    Food",
      " USD 1000.00  USD 4000.00 USD -3000.00   25%    Rent",
      "------------ ------------ ------------ -----",
      "  USD -30.00            0   USD -30.00",
      "",
    ].join("\n");
    const spanned = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "a.journal"], spanned.io)).toBe(0);
    expect(spanned.stdout()).toBe(journalSpan);
    const extended = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "--now", "2024-04-10", "a.journal"], extended.io)).toBe(0);
    expect(extended.stdout()).toBe(toApril);
  });

  it("adds the unbudgeted accounts with --add-budget, and shows them alone with --unbudgeted", async () => {
    const added = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "--add-budget", "-p", "2024-02", "a.journal"], added.io)).toBe(
      0,
    );
    expect(added.stdout()).toBe(
      [
        " USD -480.00 USD -1400.00   USD 920.00   34%  Assets:Bank:Checking",
        "  USD 480.00  USD 1400.00  USD -920.00   34%  Expenses",
        "  USD 450.00   USD 400.00    USD 50.00  112%    Food",
        "   USD 30.00            0    USD 30.00          Fun",
        "           0  USD 1000.00 USD -1000.00     0    Rent",
        "------------ ------------ ------------ -----",
        "           0            0            0",
        "",
      ].join("\n"),
    );
    const alone = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "-p", "2024-02", "a.journal", "--unbudgeted"], alone.io)).toBe(
      0,
    );
    expect(alone.stdout()).toBe("   USD 30.00            0    USD 30.00        Expenses:Fun\n");
  });

  it("shows every account against a budget of 0 with --add-budget or --unbudgeted when the journal has no budget", async () => {
    const unplanned = plan.slice(plan.indexOf("2024-01-05"));
    const everyAccount = [
      "USD -1830.00            0 USD -1830.00        Assets:Bank:Checking",
      " USD 1830.00            0  USD 1830.00        Expenses",
      "  USD 800.00            0   USD 800.00          Food",
      "   USD 30.00            0    USD 30.00          Fun",
      " USD 1000.00            0  USD 1000.00          Rent",
      "------------ ------------ ------------ -----",
      "           0            0            0",
      "",
    ].join("\n");
    for (const flag of ["--add-budget", "--unbudgeted"]) {
      const recorded = createIo({ "a.journal": unplanned }, noClock);
      expect(await runCli(["budget", flag, "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toBe(everyAccount);
      expect(recorded.stderr()).toBe("");
    }
    const plain = createIo({ "a.journal": unplanned }, noClock);
    expect(await runCli(["budget", "a.journal"], plain.io)).toBe(0);
    expect(plain.stdout()).toBe("");
  });

  it("folds accounts with --depth and lists them by their full names with --flat", async () => {
    const folded = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "-p", "2024-02", "--depth", "1", "a.journal"], folded.io)).toBe(
      0,
    );
    expect(folded.stdout()).toBe(
      [
        " USD -480.00 USD -1400.00   USD 920.00   34%  Assets",
        "  USD 450.00  USD 1400.00  USD -950.00   32%  Expenses",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
        "",
      ].join("\n"),
    );
    const flat = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "--flat", "-p", "2024-02", "a.journal"], flat.io)).toBe(0);
    expect(flat.stdout()).toBe(
      [
        " USD -480.00 USD -1400.00   USD 920.00   34%  Assets:Bank:Checking",
        "  USD 450.00   USD 400.00    USD 50.00  112%  Expenses:Food",
        "           0  USD 1000.00 USD -1000.00     0  Expenses:Rent",
        "------------ ------------ ------------ -----",
        "  USD -30.00            0   USD -30.00",
        "",
      ].join("\n"),
    );
  });

  it("selects the accounts that match the patterns", async () => {
    const recorded = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "-p", "2024-02", "a.journal", "Food"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("  USD 450.00   USD 400.00    USD 50.00  112%  Expenses:Food\n");
  });

  it.each([
    ["-D", "2024-02", "2024-02-01", "2024-02-02"],
    ["--daily", "2024-02", "2024-02-01", "2024-02-02"],
    ["-W", "from 2024-01-28 to 2024-02-04", "2024-01-28", "2024-02-04"],
    ["--weekly", "from 2024-01-28 to 2024-02-04", "2024-01-28", "2024-02-04"],
    ["-M", "2024-02", "2024-02-01", "2024-03-01"],
    ["--monthly", "2024-02", "2024-02-01", "2024-03-01"],
    ["--quarterly", "2024", "2024-01-01", "2024-04-01"],
    ["-Y", "2024", "2024-01-01", "2025-01-01"],
    ["--yearly", "2024", "2024-01-01", "2025-01-01"],
  ])("gives a block of rows per interval with %s", async (flag, period, begin, end) => {
    const recorded = createIo({ "a.journal": plan }, noClock);
    const argv = ["budget", "--json", flag, "-p", period, "a.journal", "Rent"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    const rows = (parsed(recorded.stdout()) as { rows: readonly Record<string, unknown>[] }).rows;
    expect(rows.find((row) => row["kind"] === "budget-total")).toMatchObject({ begin, end });
  });

  it("gives budget-account and budget-total rows in the --json response", async () => {
    const recorded = createIo({ "a.journal": plan }, noClock);
    const argv = ["budget", "--json", "-M", "-p", "2024-01", "a.journal", "Food"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: true,
      command: "budget",
      rows: [
        {
          kind: "budget-account",
          account: "Expenses:Food",
          depth: 0,
          begin: "2024-01-01",
          end: "2024-02-01",
          actual: usd("350.00"),
          budget: usd("400.00"),
          difference: usd("-50.00"),
          percent: 88,
        },
        {
          kind: "budget-total",
          begin: "2024-01-01",
          end: "2024-02-01",
          actual: usd("350.00"),
          budget: usd("400.00"),
          difference: usd("-50.00"),
          percent: 88,
        },
      ],
    });
  });

  it("reads a journal set, the first journal the one reported", async () => {
    const recorded = createIo({ "a.journal": plan, "b.journal": "" }, noClock);
    const argv = ["budget", "-p", "2024-02", "-j", "personal=a.journal", "-j", "other=b.journal"];
    expect(await runCli(argv, recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(february);
  });

  it.each([
    [
      ["budget", "--add-budget", "--unbudgeted", "a.journal"],
      "budget takes --add-budget or --unbudgeted, not both: --add-budget shows the unbudgeted accounts beside the budgeted ones, and --unbudgeted shows them alone. Remove one of them.",
    ],
    [
      ["balance", "--add-budget", "a.journal"],
      "balance does not take --add-budget, which only budget reads. Remove it.",
    ],
    [
      ["register", "--unbudgeted", "a.journal"],
      "register does not take --unbudgeted, which only budget reads. Remove it.",
    ],
    [
      ["register", "--flat", "a.journal"],
      "register does not take --flat, which only balance and budget read. Remove it.",
    ],
    [
      ["budget", "--flat", "--depth", "1", "a.journal"],
      "The budget report takes flat or depth, not both: ledger then prints nothing. Remove one of them.",
    ],
    [
      ["budget", "-V", "a.journal"],
      "budget compares amounts as written, so it does not take -V, -X or -B. Remove them.",
    ],
    [
      ["budget", "-X", "USD", "a.journal"],
      "budget compares amounts as written, so it does not take -V, -X or -B. Remove them.",
    ],
    [
      ["budget", "--basis", "--now", "2024-03-01", "a.journal"],
      "budget compares amounts as written, so it does not take -V, -X or -B. Remove them.",
    ],
    [
      ["budget", "-S", "total", "a.journal"],
      "budget prints its accounts in the order of the account tree, so it does not take -S. Remove it.",
    ],
    [
      ["budget", "a.journal", "Food", "and", "@grocer"],
      "budget takes no payee pattern, since a budget has no payee. Remove the patterns written @PATTERN.",
    ],
    [["budget", "-p", "last month", "a.journal"], '"last" in a period cannot be read'],
  ])("refuses %j with exit 2", async (argv, message) => {
    const recorded = createIo({ "a.journal": plan });
    // -V and -X read the clock as the words are split, before the command refuses them.
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain(message);
    expect(recorded.stdout()).toBe("");
  });

  it.each([
    [
      ["budget", "--json", "-V", "a.journal"],
      "budget compares amounts as written, so it does not take -V, -X or -B. Remove them.",
    ],
    [
      ["budget", "--json", "-S", "total", "a.journal"],
      "budget prints its accounts in the order of the account tree, so it does not take -S. Remove it.",
    ],
    [
      ["budget", "--json", "a.journal", "@grocer"],
      "budget takes no payee pattern, since a budget has no payee. Remove the patterns written @PATTERN.",
    ],
    [
      ["budget", "--json", "--flat", "--depth", "1", "a.journal"],
      "The budget report takes flat or depth, not both: ledger then prints nothing. Remove one of them.",
    ],
  ])("answers %j as a request issue in the --json response", async (argv, message) => {
    const recorded = createIo({ "a.journal": plan });
    // -V and -X read the clock as the words are split, before the command refuses them.
    expect(await runCli(argv, recorded.io)).toBe(2);
    expect(parsed(recorded.stdout())).toMatchObject({
      ok: false,
      command: "budget",
      diagnostics: [
        { on: "request", kind: "request", code: "request/invalid", subject: "budget", message },
      ],
    });
    expect(recorded.stderr()).toBe("");
  });

  const andMistake =
    'Put "and" between account patterns and payee patterns, as in Food and @Grocer.';

  it.each([[["Food", "and", "Rent"]], [["and", "Food"]], [["Food", "and"]]])(
    "refuses the patterns %j with exit 2 and the usage text, as balance does",
    async (patterns) => {
      const recorded = createIo({ "a.journal": plan }, noClock);
      expect(await runCli(["budget", "a.journal", ...patterns], recorded.io)).toBe(2);
      expect(recorded.stderr().split("\n")[0]).toBe(andMistake);
      expect(recorded.stderr()).toContain("\nUsage: ledgerlib <command> <file> [pattern...]");
      expect(recorded.stdout()).toBe("");
    },
  );

  it.each([[["Food", "and", "Rent"]], [["and", "Food"]], [["Food", "and"]]])(
    "answers the patterns %j as a request issue in the --json response",
    async (patterns) => {
      const recorded = createIo({ "a.journal": plan }, noClock);
      expect(await runCli(["budget", "--json", "a.journal", ...patterns], recorded.io)).toBe(2);
      expect(parsed(recorded.stdout())).toMatchObject({
        ok: false,
        command: "budget",
        diagnostics: [
          {
            on: "request",
            kind: "request",
            code: "request/invalid",
            subject: "budget",
            message: andMistake,
          },
        ],
      });
      expect(recorded.stderr()).toBe("");
    },
  );

  it("reads --add-budget and --unbudgeted after -- as patterns", async () => {
    const recorded = createIo({ "a.journal": plan }, noClock);
    expect(await runCli(["budget", "a.journal", "--", "--unbudgeted"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe("");
  });

  it("documents the command and its flags in the help text", async () => {
    const recorded = createIo({});
    expect(await runCli(["--help"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("  budget <file> [pattern...]");
    expect(recorded.stdout()).toContain("  --add-budget  ");
    expect(recorded.stdout()).toContain("  --unbudgeted  ");
    expect(recorded.stdout()).toContain("budget-account and budget-total (budget)");
  });
});

const unbalanced = (date: string) =>
  `${date} Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking  -5.00 SGD\n`;

const offBy =
  "The postings do not add up to zero; they are off by 5.00 SGD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]";

describe("an include line", () => {
  it("prints the include chain outermost first, once for each run of diagnostics with the same chain", async () => {
    const recorded = createIo({
      "household.journal": `include parts/a.journal\ninclude parts/b.journal\n\n${unbalanced("2024-03-01")}\ninclude parts/b.journal\n`,
      "parts/a.journal": `${unbalanced("2024-01-01")}\n${unbalanced("2024-01-02")}`,
      "parts/b.journal": "; holds c\ninclude c.journal\n",
      "parts/c.journal": unbalanced("2024-02-01"),
    });
    expect(await runCli(["balance", "household.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toBe(
      [
        "In file included from household.journal:1:1:",
        `parts/a.journal:1:1: error: ${offBy}`,
        `parts/a.journal:5:1: error: ${offBy}`,
        "In file included from household.journal:2:1:",
        "In file included from parts/b.journal:2:1:",
        `parts/c.journal:1:1: error: ${offBy}`,
        `household.journal:4:1: error: ${offBy}`,
        "household.journal:8:1: warning: This include line reads parts/b.journal again, so its entries are counted again, as ledger counts them. [include/repeated]",
        "In file included from household.journal:8:1:",
        "In file included from parts/b.journal:2:1:",
        `parts/c.journal:1:1: error: ${offBy}`,
        "",
      ].join("\n"),
    );
  });

  it("reads the part it names into the journal, through the tool's own store", async () => {
    const read: string[] = [];
    const recorded = createIo({
      "household.journal":
        "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n\ninclude parts/2024.journal\n",
      "parts/2024.journal":
        "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n",
    });
    const readFile = recorded.io.readFile;
    const io: CliIo = {
      ...recorded.io,
      readFile(path) {
        read.push(path);
        return readFile(path);
      },
    };
    expect(await runCli(["balance", "household.journal"], io)).toBe(0);
    expect(recorded.stderr()).toBe("");
    expect(recorded.stdout()).toContain("Expenses:Food");
    expect(read.filter((path) => path.endsWith(".journal"))).toEqual([
      "household.journal",
      "parts/2024.journal",
    ]);
  });
});

// The commands the usage text lists under Commands:, in its order.
function commandsInUsage(): readonly string[] {
  const lines = usage.split("\n");
  const from = lines.indexOf("Commands:") + 1;
  const to = lines.findIndex((line, index) => index > from && !line.startsWith("  "));
  return lines
    .slice(from, to)
    .map((line) => /^  ([a-z]+)(?= )/.exec(line)?.[1])
    .filter((command): command is string => command !== undefined);
}

function includes(list: readonly string[], word: string): boolean {
  return list.includes(word);
}

/** The register as the tool printed it before it paged: one request's answer, rendered whole. */
async function wholeRegister(text: string, json: boolean): Promise<string> {
  const response = await createOrchestrator({
    store: createMemoryStore({ "a.journal": text }),
    config: builtinConfig,
    now: () => fixedClock,
  }).register({ journals: [{ name: "a", address: "a.journal" }] });
  const recorded = createIo({});
  if (json) {
    renderResponseAsJson(response, recorded.io);
  } else {
    renderResponseAsText(response, recorded.io);
  }
  return recorded.stdout();
}

describe("register, printed a page at a time", () => {
  /** 1,100 transactions of two postings each: 2,200 rows, three pages of 1,000 rows. */
  const long = Array.from({ length: 1_100 }, (_, index) => {
    const day = String(1 + (index % 28)).padStart(2, "0");
    const month = String(1 + Math.floor(index / 100)).padStart(2, "0");
    return `2024-${month}-${day} Example Payee ${String(index % 7)}\n    Expenses:Item${String(index % 5)}  ${String(index + 1)}.00 USD\n    Assets:Bank:Checking\n`;
  }).join("\n");

  it("prints a register of several pages byte for byte as the whole register, as text and as JSON", async () => {
    for (const json of [false, true]) {
      const recorded = createIo({ "a.journal": long });
      expect(
        await runCli(["register", ...(json ? ["--json"] : []), "a.journal"], recorded.io),
      ).toBe(0);
      expect(recorded.stdout()).toBe(await wholeRegister(long, json));
      expect(recorded.stderr()).toBe("");
    }
  });

  it("writes the text of each page as it comes, three pages of 2,200 rows in three writes", async () => {
    const recorded = createIo({ "a.journal": long });
    expect(await runCli(["register", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdoutWrites()).toBe(3);
  });

  it("reads each journal once, so a file changed while the pages print changes nothing printed", async () => {
    for (const json of [false, true]) {
      const recorded = createIo({ "a.journal": long });
      const changed = long.replaceAll("Example Payee", "Another Payee");
      let reads = 0;
      const io: CliIo = {
        ...recorded.io,
        readFile(path) {
          reads += 1;
          return reads === 1 ? recorded.io.readFile(path) : changed;
        },
      };
      expect(await runCli(["register", ...(json ? ["--json"] : []), "a.journal"], io)).toBe(0);
      expect(reads).toBe(1);
      expect(recorded.stdout()).toBe(await wholeRegister(long, json));
    }
  });

  it("reads the clock once for every page of one valued register, as its valuation's moment", async () => {
    let readings = 0;
    const recorded = createIo({ "a.journal": long }, () => {
      readings += 1;
      return new Date(fixedClock.getTime() + readings * 1_000);
    });
    expect(await runCli(["register", "-V", "a.journal"], recorded.io)).toBe(0);
    expect(readings).toBe(1);
  });
});

describe("number format", () => {
  const decimalCommaEntry =
    "2024-01-02 Opening\n    Assets:Bank:Checking  1.000,50 EUR\n    Equity:Opening\n";
  const printed = [
    "        1.000,50 EUR  Assets:Bank:Checking",
    "       -1.000,50 EUR  Equity:Opening",
    "--------------------",
    "                   0",
    "",
  ].join("\n");

  it("reads a journal's --decimal-comma line and prints its amounts in its marks", async () => {
    const recorded = createIo({ "a.journal": `--decimal-comma\n${decimalCommaEntry}` });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(printed);
    expect(recorded.stderr()).toBe("");
  });

  it("refuses a decimal comma the journal does not declare", async () => {
    const recorded = createIo({ "a.journal": decimalCommaEntry });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(1);
    expect(recorded.stderr()).toContain("[syntax/unexpected-text]");
  });

  it("reads an undeclared journal with a decimal comma under --decimal-comma, and warns it", async () => {
    const recorded = createIo({ "a.journal": decimalCommaEntry });
    expect(await runCli(["balance", "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(printed);
    expect(recorded.stderr()).toContain("[core/number-format-from-default]");
  });

  it("reads an undeclared journal with the config's decimal-mark", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib config decimal-mark comma\n",
      "a.journal": decimalCommaEntry,
    });
    const status = await runCli(["balance", "a.journal"], recorded.io);
    expect(recorded.stderr()).toContain("[core/number-format-from-default]");
    expect(status).toBe(0);
    expect(recorded.stdout()).toBe(printed);
  });

  it("keeps a journal's full-stop line under --decimal-comma", async () => {
    const recorded = createIo({
      "a.journal":
        "#ledgerlib config decimal-mark full-stop\n2024-01-02 Opening\n    Assets:Bank:Checking  1,000.50 EUR\n    Equity:Opening\n",
    });
    expect(await runCli(["balance", "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("1,000.50 EUR  Assets:Bank:Checking");
    expect(recorded.stderr()).toContain("[core/number-format-flag-not-applied]");
  });

  it("keeps a journal's full-stop line under the config's comma, without a warning", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib config decimal-mark comma\n",
      "a.journal":
        "#ledgerlib config decimal-mark full-stop\n2024-01-02 Opening\n    Assets:Bank:Checking  1,000.50 EUR\n    Equity:Opening\n",
    });
    expect(await runCli(["balance", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toContain("1,000.50 EUR  Assets:Bank:Checking");
    expect(recorded.stderr()).toBe("");
  });

  it.each(["format", "uuid"])(
    "%s fails, printing nothing, when the frontmatter makes the warning an error",
    async (command) => {
      const recorded = createIo({
        "a.journal": `#ledgerlib rule core/number-format-from-default error\n${decimalCommaEntry}`,
      });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(1);
      expect(recorded.stderr()).toContain("error: This journal is read with a decimal comma only");
      expect(recorded.stdout()).toBe("");
    },
  );

  it.each(["format", "uuid"])(
    "%ss under --decimal-comma with no other note of the host, which runs no plugin",
    async (command) => {
      const recorded = createIo({
        "a.journal": `account Assets:Bank:Checking\n\n${decimalCommaEntry}`,
      });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stderr()).toContain("[core/number-format-from-default]");
      expect(recorded.stderr()).not.toContain("[core/unclaimed-directive]");
    },
  );

  it.each(["format", "uuid"])(
    "%ss an undeclared journal read with --decimal-comma, and warns it as the reports do",
    async (command) => {
      const recorded = createIo({ "a.journal": decimalCommaEntry });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("1.000,50 EUR");
      expect(recorded.stderr()).toContain(
        "a.journal:1:1: warning: This journal is read with a decimal comma only because",
      );
      expect(recorded.stderr()).toContain("[core/number-format-from-default]");
      expect(recorded.stderr()).not.toContain("[core/number-format-flag-not-applied]");
    },
  );

  it.each(["format", "uuid"])(
    "%ss a journal that states the full stop under --decimal-comma, and warns that the flag did not reach it",
    async (command) => {
      const recorded = createIo({
        "a.journal":
          "#ledgerlib config decimal-mark full-stop\n2024-01-02 Opening\n    Assets:Bank:Checking  1,000.50 EUR\n    Equity:Opening\n",
      });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stdout()).toContain("1,000.50 EUR");
      expect(recorded.stderr()).toContain("[core/number-format-flag-not-applied]");
      expect(recorded.stderr()).not.toContain("[core/number-format-from-default]");
    },
  );

  it.each(["format", "uuid"])(
    "%ss a declared journal under --decimal-comma without a warning",
    async (command) => {
      const recorded = createIo({ "a.journal": `--decimal-comma\n${decimalCommaEntry}` });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stderr()).toBe("");
    },
  );

  it.each(["register", "budget", "lots", "instruments", "transactions", "print"])(
    "gives %s the flag's decimal comma for a journal that declares none",
    async (command) => {
      const refused = createIo({ "a.journal": decimalCommaEntry });
      expect(await runCli([command, "a.journal"], refused.io)).toBe(1);
      const recorded = createIo({ "a.journal": decimalCommaEntry });
      expect(await runCli([command, "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
      expect(recorded.stderr()).toContain("[core/number-format-from-default]");
    },
  );

  it("reads with the flag's decimal comma over the config's full stop", async () => {
    const recorded = createIo({
      "/work/config.ledgerlib": "#ledgerlib config decimal-mark full-stop\n",
      "a.journal": decimalCommaEntry,
    });
    expect(await runCli(["balance", "--decimal-comma", "a.journal"], recorded.io)).toBe(0);
    expect(recorded.stdout()).toBe(printed);
    expect(recorded.stderr()).toContain("[core/number-format-from-default]");
  });

  it("refuses --decimal-comma for plugins", async () => {
    const recorded = createIo({});
    expect(await runCli(["plugins", "--decimal-comma"], recorded.io)).toBe(2);
    expect(recorded.stderr()).toContain("plugins does not take --decimal-comma");
  });
});

describe("the responses the command-line tool builds itself", () => {
  const clean = "2024-01-02 Opening\n    Assets:Bank:Checking  100 SGD\n    Equity:Opening\n";
  it.each([
    [
      "a config that cannot be loaded",
      ["balance", "--json", "a.journal"],
      "#ledgerlib plugin disable no-such-plugin\n",
    ],
    [
      "words the flags cannot be split from",
      ["balance", "--json", "-b", "not-a-date", "a.journal"],
      undefined,
    ],
    [
      "a report the tool refuses before it asks",
      ["budget", "--json", "-V", "a.journal"],
      undefined,
    ],
    ["an answer", ["balance", "--json", "a.journal"], undefined],
  ] as const)("say ok as their diagnostics do, for %s", async (_label, argv, config) => {
    const recorded = createIo({
      "a.journal": clean,
      ...(config === undefined ? {} : { "/work/config.ledgerlib": config }),
    });
    await runCli(argv, recorded.io);
    expectOkAsDiagnosticsSay(parsed(recorded.stdout()) as Response);
  });
});

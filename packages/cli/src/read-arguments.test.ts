import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CliIo } from "./cli-io.js";
import { splitFilters } from "./filter-request.js";
import { runCli } from "./main.js";
import { answerFromArguments } from "./read-arguments.js";
import { usage } from "./usage.js";
import { splitValuation } from "./valuation-request.js";

type Written = { stdout: string; stderr: string };

// An io that only records what is written: an early answer must never read a file, the config or the clock.
function refuse(what: string): () => never {
  return () => {
    throw new Error(`An early answer must not ${what}.`);
  };
}

function recordingIo(): { io: CliIo; written: Written } {
  const written: Written = { stdout: "", stderr: "" };
  const io = {
    cwd: refuse("read the working directory"),
    builtinsOnly: false,
    isFile: refuse("look for a file"),
    readFile: refuse("read a file"),
    readFileBytes: refuse("read a file"),
    importPlugin: refuse("import a plugin"),
    checkImport: refuse("check an import"),
    realPath: refuse("resolve a path"),
    readFolder: refuse("read a folder"),
    now: refuse("read the clock"),
    newUuid: refuse("make a uuid"),
    writeStdout: (text: string) => {
      written.stdout += text;
    },
    writeStderr: (text: string) => {
      written.stderr += text;
    },
  } as unknown as CliIo;
  return { io, written };
}

// Every word a branch of the argument checks turns on: each command, each option the tool reads
// before any journal, a malformed --journal of each kind, an unknown option, and the end of options.
const words = [
  "balance",
  "budget",
  "register",
  "lots",
  "instruments",
  "transactions",
  "format",
  "uuid",
  "plugins",
  "nosuch",
  "a.journal",
  "--help",
  "-h",
  "--version",
  "--json",
  "--check",
  "--flat",
  "--add-budget",
  "--unbudgeted",
  "--config",
  "--config=",
  "--config=c.ledgerlib",
  "-j",
  "--journal=x=a.journal",
  "--journal=x",
  "--journal=x=",
  "--journal=",
  "--bogus",
  "--",
  "-V",
  "-b",
] as const;

function* argumentLists(length: number): Generator<string[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const shorter of argumentLists(length - 1)) {
    for (const word of words) {
      yield [...shorter, word];
    }
  }
}

describe("answerFromArguments", () => {
  it("answers exactly as runCli does, help and usage errors alike, and leaves everything else to it", async () => {
    let answered = 0;
    let left = 0;
    const messages = new Set<string>();
    for (let length = 0; length <= 3; length += 1) {
      for (const argv of argumentLists(length)) {
        const early = recordingIo();
        const status = answerFromArguments(argv, early.io);
        if (status === undefined) {
          expect(early.written).toEqual({ stdout: "", stderr: "" });
          left += 1;
          continue;
        }
        answered += 1;
        messages.add(early.written.stderr.split("\n")[0] ?? "");
        const full = recordingIo();
        const fullStatus = await runCli(argv, full.io);
        expect({ argv, status, written: early.written }).toEqual({
          argv,
          status: fullStatus,
          written: full.written,
        });
      }
    }
    // Help, and every usage error the argument checks can give from these words.
    expect(answered).toBeGreaterThan(10_000);
    expect(left).toBeGreaterThan(1_000);
    expect(messages.size).toBeGreaterThanOrEqual(25);
  });

  // Each pair of checks whose order decides which issue is said, with main's answer: "(help)"
  // when the usage is printed on standard output.
  it("says the first issue in the order the tool checks them, early and in runCli alike", async () => {
    const cases: readonly (readonly [readonly string[], number, string])[] = [
      [["nosuch", "--check"], 2, 'Unknown command "nosuch".'],
      [
        ["format", "--config=c.ledgerlib", "--json"],
        2,
        "format reads only the journal and its frontmatter, so it does not read the config. Remove --config, or use balance or register.",
      ],
      [
        ["plugins", "--json", "-j", "x=a.journal"],
        2,
        "plugins lists the loaded plugins as text, so it does not take --json. Remove it.",
      ],
      [
        ["uuid", "-j", "x=a.journal", "--json"],
        2,
        "uuid only adds uuid lines to one journal, so it does not take --json. Remove it.",
      ],
      [
        ["balance", "--check", "--bogus"],
        2,
        'Unknown option "--bogus". To match an account that starts with "-", put -- before the pattern.',
      ],
      [
        ["--config=", "nosuch"],
        2,
        "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
      ],
      [
        ["--help=1"],
        2,
        'Unknown option "--help=1". To match an account that starts with "-", put -- before the pattern.',
      ],
      [
        ["balance", "a.journal", "-j", "x=a.journal", "b.journal", "-j", "y=b.journal"],
        2,
        "Give either one file or --journal options, not both. Extra: a.journal.",
      ],
      [
        ["uuid", "--check", "--config=c.ledgerlib", "a.journal"],
        2,
        "uuid does not take --check, which only format reads. Remove it.",
      ],
      [
        ["lots", "--flat", "--check", "a.journal"],
        2,
        "lots does not take --check, which only format reads. Remove it.",
      ],
      [
        ["format", "--flat", "--config=c.ledgerlib", "a.journal"],
        2,
        "format does not take --flat, which only balance and budget read. Remove it.",
      ],
      [
        ["plugins", "--flat", "-V"],
        2,
        "plugins does not take --flat, which only balance and budget read. Remove it.",
      ],
      [
        ["lots", "--unbudgeted", "--flat", "a.journal"],
        2,
        "lots does not take --flat, which only balance and budget read. Remove it.",
      ],
      [
        ["balance", "--raw", "--add-budget", "a.journal"],
        2,
        "balance does not take --add-budget, which only budget reads. Remove it.",
      ],
      [
        ["budget", "--raw", "--add-budget", "--unbudgeted", "a.journal"],
        2,
        "budget takes --add-budget or --unbudgeted, not both: --add-budget shows the unbudgeted accounts beside the budgeted ones, and --unbudgeted shows them alone. Remove one of them.",
      ],
      [
        ["format", "--add-budget", "--config=c.ledgerlib", "a.journal"],
        2,
        "format does not take --add-budget, which only budget reads. Remove it.",
      ],
      [
        ["budget", "--unbudgeted", "--add-budget", "--check", "a.journal"],
        2,
        "budget does not take --check, which only format reads. Remove it.",
      ],
      [
        ["budget", "--unbudgeted", "--add-budget", "--config=", "a.journal"],
        2,
        "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
      ],
      [
        ["budget", "--add-budget=1", "a.journal"],
        2,
        'Unknown option "--add-budget=1". To match an account that starts with "-", put -- before the pattern.',
      ],
      [
        ["balance", "--flat", "--bogus"],
        2,
        'Unknown option "--bogus". To match an account that starts with "-", put -- before the pattern.',
      ],
      [
        ["format", "--config=c.ledgerlib", "-b", "2024-01-01", "a.journal"],
        2,
        "format reads only the journal and its frontmatter, so it does not read the config. Remove --config, or use balance or register.",
      ],
      [
        ["format", "-V", "--json", "a.journal"],
        2,
        "format reads only the journal and its frontmatter, so it does not take -V, -X, -B or --now. Remove them, or use balance or register.",
      ],
      [
        ["plugins", "-V", "--json"],
        2,
        "plugins lists the loaded plugins, so it does not take -V, -X, -B or --now. Remove them.",
      ],
      [
        ["plugins", "-j", "x=a.journal", "extra"],
        2,
        "plugins does not read journals, so it does not take --journal. Remove it.",
      ],
      [
        ["plugins", "-b", "2024-01-01"],
        2,
        "plugins does not take -b, -e, -p, -D, -W, -M, --quarterly, -Y, --depth or -S. Remove them, or use balance, register or budget, or print for -b, -e and -p.",
      ],
      [
        ["format", "a.journal", "-j", "x=a.journal"],
        2,
        "format prints one journal, so it does not take --journal. Give it a file instead.",
      ],
      [
        ["balance", "a.journal", "-j", "bad"],
        2,
        "Give either one file or --journal options, not both. Extra: a.journal.",
      ],
      [
        ["transactions", "-j", "x=a.journal", "extra"],
        2,
        "Give either one file or --journal options, not both. Extra: extra.",
      ],
      [["--config=", "--help"], 0, "(help)"],
      [["--version", "--help"], 0, "(help)"],
      [
        ["--version", "--bogus"],
        2,
        'Unknown option "--bogus". To match an account that starts with "-", put -- before the pattern.',
      ],
      [
        ["--help", "--bogus"],
        2,
        'Unknown option "--bogus". To match an account that starts with "-", put -- before the pattern.',
      ],
    ];
    for (const [argv, status, first] of cases) {
      const said = (written: Written) =>
        written.stdout === usage ? "(help)" : (written.stderr.split("\n")[0] ?? "");
      const full = recordingIo();
      // runCli reads the clock for a valuation flag; the words alone decide the rest.
      const withClock = { ...full.io, now: () => new Date(Date.UTC(2025, 0, 2)) };
      expect({ argv, status: await runCli(argv, withClock), said: said(full.written) }).toEqual({
        argv,
        status,
        said: first,
      });
      const early = recordingIo();
      const earlyStatus = answerFromArguments(argv, early.io);
      if (earlyStatus !== undefined) {
        expect({ argv, status: earlyStatus, said: said(early.written) }).toEqual({
          argv,
          status,
          said: first,
        });
      }
    }
  });

  it("leaves to runCli any words that hold a valuation or filter flag before --", () => {
    for (const argv of [
      ["--help", "-V"],
      ["-X", "EUR", "--help"],
      ["--now", "2024-01-01", "nosuch"],
      ["balance", "-b", "2024", "--bogus"],
      ["--depth", "x"],
      ["--quarterly", "-h"],
    ]) {
      const { io, written } = recordingIo();
      expect(answerFromArguments(argv, io)).toBeUndefined();
      expect(written).toEqual({ stdout: "", stderr: "" });
    }
  });

  it("leaves to runCli exactly the words the valuation and filter splitters take", () => {
    const candidates = [
      "-B",
      "--basis",
      "-V",
      "--market",
      "-X",
      "--exchange",
      "--now",
      "-D",
      "--daily",
      "-W",
      "--weekly",
      "-M",
      "--monthly",
      "--quarterly",
      "-Y",
      "--yearly",
      "-b",
      "--begin",
      "-e",
      "--end",
      "-p",
      "--period",
      "--depth",
      "-S",
      "--sort",
      "-v",
      "-x",
      "--Market",
      "--now=2024-01-15",
      "-B2",
      "--depth=2",
      "-Mx",
      "--year",
      "--help",
      "-h",
      "--json",
      "--check",
      "--flat",
      "--config",
      "-j",
      "--",
      "balance",
    ];
    for (const word of candidates) {
      const given = [word, "2024-01-01"];
      let taken: boolean;
      try {
        const { others } = splitFilters(splitValuation(given, () => new Date(0)).others);
        taken = others.length !== given.length;
      } catch {
        taken = true;
      }
      const { io } = recordingIo();
      expect({
        word,
        declined: answerFromArguments([...given, "--bogus"], io) === undefined,
      }).toEqual({ word, declined: taken });
    }
  });

  it("answers help when a flag word comes only after --, where it is a pattern", () => {
    const { io, written } = recordingIo();
    expect(answerFromArguments(["--help", "--", "-V"], io)).toBe(0);
    expect(written.stderr).toBe("");
    expect(written.stdout).toContain("Usage: ledgerlib <command> <file>");
  });
});

const importSpecifier = /(?:from|import)\s+["']([^"']+)["']/g;

/** Every file a source file imports statically, through this package's own files. */
function staticImports(entry: string): Map<string, string[]> {
  const reached = new Map<string, string[]>();
  const queue = [entry];
  for (const file of queue) {
    if (reached.has(file)) {
      continue;
    }
    const specifiers = [...readFileSync(file, "utf8").matchAll(importSpecifier)].map(
      (match) => match[1] ?? "",
    );
    reached.set(file, specifiers);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) {
        queue.push(resolve(dirname(file), specifier.replace(/\.js$/, ".ts")));
      }
    }
  }
  return reached;
}

describe("bin.ts", () => {
  it("imports no ledgerlib package statically, so help and usage errors load none", () => {
    const reached = staticImports(resolve(import.meta.dirname, "bin.ts"));
    expect(reached.has(resolve(import.meta.dirname, "read-arguments.ts"))).toBe(true);
    const packageImports = [...reached].flatMap(([file, specifiers]) =>
      specifiers.filter((s) => s.startsWith("@ledgerlib/")).map((s) => `${file}: ${s}`),
    );
    expect(packageImports).toEqual([]);
  });
});

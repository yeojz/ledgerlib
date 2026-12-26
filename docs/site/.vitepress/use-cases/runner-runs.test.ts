/*
 * The runner's guarantees, proved by running it: a stub command-line tool shows what each run is
 * given and does what a run must not, and the built tool shows which journal lines a run read.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { RunBlock } from "./blocks.ts";
import { layoutIssues } from "./rows.ts";
import { checkBuildFresh, cliBin, runUseCase } from "./runner.ts";
import type { SnapshotRun } from "./snapshot.ts";

const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-runner-"));

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

function block(id: string, argv: readonly string[], status: 0 | 1 | 2 = 0): RunBlock {
  return {
    id,
    command: `ledgerlib ${argv.join(" ")}`,
    argv,
    status,
    firstLine: false,
    warns: false,
    line: 1,
  };
}

function folderWith(name: string, files: Readonly<Record<string, string>>): string {
  const folder = join(scratch, name);
  mkdirSync(folder);
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(folder, file), text);
  }
  return folder;
}

// A stand-in for the tool. Its last word picks what it does. With --json it answers one printed
// transaction on the journal's first line, which its one line of output lays out as. Paths are
// compared by their real paths, since the system gives the run's folder as one: on macOS the
// temporary folder is reached through a link, /var to /private/var. The temporary folder is this
// process's, as the run is given no TMPDIR of its own.
const stub = join(scratch, "stub.mjs");
writeFileSync(
  stub,
  `import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, sep } from "node:path";
const temporary = ${JSON.stringify(realpathSync(tmpdir()))};
const words = process.argv.slice(2);
if (words.includes("--json")) {
  const row = { date: "2024-01-01", payee: "Stub", postings: [] };
  const kind = words[0] === "transactions" ? { kind: "transaction", line: 1 } : { kind: "printed-transaction" };
  process.stdout.write(JSON.stringify({ rows: [{ ...kind, ...row }] }) + "\\n");
  process.exit(0);
}
const env = process.env;
const does = words.at(-1);
if (does === "env") {
  process.stdout.write(JSON.stringify({
    TZ: env.TZ, LANG: env.LANG, LC_ALL: env.LC_ALL, NO_COLOR: env.NO_COLOR, COLUMNS: env.COLUMNS,
    names: Object.keys(env).filter((name) => !name.startsWith("__")).sort(),
    homeBesideCopy: dirname(realpathSync(env.HOME)) === dirname(process.cwd()) && basename(env.HOME) === "home",
    homeInTemp: realpathSync(env.HOME).startsWith(temporary + sep),
    copy: basename(process.cwd()),
    journalCopied: existsSync("a.journal"),
  }));
} else if (does === "write") {
  writeFileSync("a.journal", "changed\\n");
} else if (does === "path") {
  process.stdout.write(process.cwd() + "\\n");
} else if (does === "stderr") {
  process.stderr.write("a warning\\n");
} else if (does === "exit") {
  process.exit(3);
} else if (does === "fail-printing") {
  process.stdout.write("printed\\n");
  process.stderr.write("a.journal:1:1: error: refused\\n");
  process.exit(1);
}
`,
);
const stubbed = folderWith("stubbed", { "a.journal": "original\n", "config.ledgerlib": "" });

describe("runUseCase, with a stub tool", () => {
  it("runs each block in a fresh copy of the folder, with a pinned environment and home", async () => {
    const [run] = await runUseCase(stubbed, [block("env", ["print", "a.journal", "env"])], stub);
    expect(JSON.parse(run?.stdout[0] ?? "{}")).toEqual({
      TZ: "UTC",
      LANG: "C",
      LC_ALL: "C",
      NO_COLOR: "1",
      COLUMNS: "80",
      names: ["COLUMNS", "HOME", "LANG", "LC_ALL", "NO_COLOR", "PATH", "TZ"],
      homeBesideCopy: true,
      homeInTemp: true,
      copy: "case",
      journalCopied: true,
    });
  });

  it("leaves the folder as it was when a run writes", async () => {
    await runUseCase(stubbed, [block("write", ["print", "a.journal", "write"])], stub);
    expect(readFileSync(join(stubbed, "a.journal"), "utf8")).toBe("original\n");
  });

  it("refuses a run that prints a temporary path", async () => {
    await expect(
      runUseCase(stubbed, [block("path", ["print", "a.journal", "path"])], stub),
    ).rejects.toThrow(/printed the path/);
  });

  it("refuses a run that exits 0 with something on stderr", async () => {
    await expect(
      runUseCase(stubbed, [block("stderr", ["print", "a.journal", "stderr"])], stub),
    ).rejects.toThrow(/exited 0 but printed to stderr/);
  });

  it("keeps a run's stderr apart when its block says it warns", async () => {
    const [run] = await runUseCase(
      stubbed,
      [{ ...block("warning", ["print", "a.journal", "stderr"]), warns: true }],
      stub,
    );
    expect(run).toMatchObject({ status: 0, stdout: [], stderr: ["a warning", ""] });
  });

  it("refuses a run that prints nothing on stderr when its block says it warns", async () => {
    await expect(
      runUseCase(
        stubbed,
        [{ ...block("quiet", ["print", "a.journal", "env"]), warns: true }],
        stub,
      ),
    ).rejects.toThrow(/says it warns, but printed nothing to stderr/);
  });

  it("reads no lines, for any command, when asked to leave lines read out", async () => {
    const [run] = await runUseCase(stubbed, [block("listing", ["plugins", "env"])], stub, {
      linesRead: false,
    });
    expect(run).toMatchObject({ status: 0, lines: [] });
  });

  it("still refuses a command it reads no lines for when lines read are kept", async () => {
    await expect(runUseCase(stubbed, [block("listing", ["plugins", "env"])], stub)).rejects.toThrow(
      /does not know which lines plugins reads/,
    );
  });

  it("gives a failing run no rows, even one that printed", async () => {
    const [run] = await runUseCase(
      stubbed,
      [block("fails", ["print", "a.journal", "fail-printing"], 1)],
      stub,
    );
    expect([run?.stdout, run?.rows, run?.decoration]).toEqual([["printed", ""], [], []]);
  });

  it("refuses a run whose exit status is not the one its block declares", async () => {
    await expect(
      runUseCase(stubbed, [block("exit", ["print", "a.journal", "exit"], 1)], stub),
    ).rejects.toThrow(/exited 3, but the page says 1/);
  });

  it("refuses a budget whose rows the explorer cannot read before it runs anything", async () => {
    await expect(
      runUseCase(stubbed, [block("unread", ["budget", "--unbudgeted", "a.journal", "env"])], stub),
    ).rejects.toThrow(/--unbudgeted.*leave it out/);
  });

  it("runs a budget with those flags on a page outside the use cases, which reads no rows", async () => {
    const [run] = await runUseCase(
      stubbed,
      [block("page", ["budget", "--unbudgeted", "a.journal", "env"])],
      stub,
      { linesRead: false },
    );
    expect([run?.status, run?.lines, run?.rows]).toEqual([0, [], undefined]);
  });

  it("refuses a valued report without --now before it runs anything", async () => {
    await expect(
      runUseCase(stubbed, [block("valued", ["balance", "-V", "a.journal", "env"])], stub),
    ).rejects.toThrow(/--now/);
  });
});

// Line numbers, for reading the assertions below:
//  1-3 the periodic transaction, 5-7 Shop A on 5 January, 9-11 Shop B on 5 January,
//  13-15 Shop A on 10 January, 17-19 Shop A on 10 February, alike but for its date,
//  21-23 Shop A on 5 January again, alike but for its postings.
const journal = [
  "~ monthly",
  "    Expenses:Food    30.00 USD",
  "    Assets:Cash",
  "",
  "2024-01-05 * Shop A",
  "    Expenses:Food    10.00 USD",
  "    Assets:Cash",
  "",
  "2024-01-05 * Shop B",
  "    Expenses:Food    10.00 USD",
  "    Assets:Cash",
  "",
  "2024-01-10 * Shop A",
  "    Expenses:Food    10.00 USD",
  "    Assets:Cash",
  "",
  "2024-02-10 * Shop A",
  "    Expenses:Food    10.00 USD",
  "    Assets:Cash",
  "",
  "2024-01-05 * Shop A",
  "    Expenses:Rent    20.00 USD",
  "    Assets:Cash",
  "",
].join("\n");
const shops = folderWith("shops", { "x.journal": journal, "config.ledgerlib": "" });
const range = (from: number, to: number) => ({ file: "x.journal", from, to });
const at = (from: number, to: number) => ({ file: "b.journal", from, to });
const w = (from: number, to: number) => ({ file: "w.journal", from, to });

describe("runUseCase, with the built tool", () => {
  it("finds the transaction a payee selects among two that differ only in payee", async () => {
    const [run] = await runUseCase(shops, [block("payee", ["print", "x.journal", "@B"])], cliBin);
    expect(run?.lines).toEqual([range(9, 11)]);
  });

  it("finds the transaction a date selects among two that differ only in date", async () => {
    const [run] = await runUseCase(
      shops,
      [block("date", ["register", "-b", "2024-02", "x.journal"])],
      cliBin,
    );
    expect(run?.lines).toEqual([range(17, 19)]);
  });

  it("finds a budget's periodic transactions beside the transactions of its period", async () => {
    const [run] = await runUseCase(
      shops,
      [block("budget", ["budget", "-p", "2024-01", "x.journal"])],
      cliBin,
    );
    expect(run?.lines).toEqual([
      range(1, 3),
      range(5, 7),
      range(9, 11),
      range(13, 15),
      range(21, 23),
    ]);
  });

  it("finds the transaction an account selects among two that differ only in postings", async () => {
    const [run] = await runUseCase(
      shops,
      [block("postings", ["register", "x.journal", "Rent"])],
      cliBin,
    );
    expect(run?.lines).toEqual([range(21, 23)]);
  });

  it("finds both of two transactions alike in every field, each at its own line", async () => {
    const twin = "2024-03-01 * Shop A\n    Expenses:Food    10.00 USD\n    Assets:Cash\n";
    const twins = folderWith("twins", { "t.journal": `${twin}\n${twin}`, "config.ledgerlib": "" });
    const [run] = await runUseCase(twins, [block("twins", ["print", "t.journal"])], cliBin);
    expect(run?.lines).toEqual([
      { file: "t.journal", from: 1, to: 3 },
      { file: "t.journal", from: 5, to: 7 },
    ]);
  });

  it("lights each register row's own transaction, among two alike but for their postings", async () => {
    const [run] = await runUseCase(
      shops,
      [block("rows", ["register", "x.journal", "Food"])],
      cliBin,
    );
    expect(run?.rows?.map((row) => [row.output, row.lines, row.fallback])).toEqual([
      [{ from: 1, to: 1 }, [range(5, 7)], undefined],
      [{ from: 2, to: 2 }, [range(9, 11)], undefined],
      [{ from: 3, to: 3 }, [range(13, 15)], undefined],
      [{ from: 4, to: 4 }, [range(17, 19)], undefined],
    ]);
    expect(run?.decoration).toEqual([]);
  });

  it("lights each balance row's transactions, and marks the rule and the total", async () => {
    const [run] = await runUseCase(shops, [block("balance", ["balance", "x.journal"])], cliBin);
    expect(run?.stdout.slice(0, 4).map((line) => line.trim())).toEqual([
      "-60.00 USD  Assets:Cash",
      "60.00 USD  Expenses",
      "40.00 USD    Food",
      "20.00 USD    Rent",
    ]);
    expect(run?.rows?.map((row) => row.lines)).toEqual([
      [range(5, 7), range(9, 11), range(13, 15), range(17, 19), range(21, 23)],
      [range(5, 7), range(9, 11), range(13, 15), range(17, 19), range(21, 23)],
      [range(5, 7), range(9, 11), range(13, 15), range(17, 19)],
      [range(21, 23)],
    ]);
    expect(run?.decoration).toEqual([5, 6]);
  });

  it("lights a budget row's periodic entry beside its period's transactions", async () => {
    const [run] = await runUseCase(
      shops,
      [block("budget-rows", ["budget", "-p", "2024-01", "x.journal", "Food"])],
      cliBin,
    );
    expect(run?.rows?.map((row) => [row.lines, row.fallback])).toEqual([
      [[range(1, 3), range(5, 7), range(9, 11), range(13, 15)], undefined],
    ]);
  });

  it("lights a budget parent row's transactions only through its budgeted accounts", async () => {
    const budgeted = folderWith("budgeted", {
      "b.journal": [
        "~ monthly",
        "    Expenses:Food    30.00 USD",
        "    Expenses:Rent   100.00 USD",
        "    Assets:Cash",
        "",
        "2024-01-05 * Grocer",
        "    Expenses:Food    10.00 USD",
        "    Assets:Cash",
        "",
        "2024-01-06 * Landlord",
        "    Expenses:Rent   100.00 USD",
        "    Assets:Cash",
        "",
        "2024-01-07 * Cinema",
        "    Expenses:Fun     5.00 USD",
        "    Assets:Cash",
        "",
      ].join("\n"),
      "config.ledgerlib": "",
    });
    const [run] = await runUseCase(
      budgeted,
      [block("budget", ["budget", "-p", "2024-01", "b.journal"])],
      cliBin,
    );
    expect(
      run?.rows?.map((row) => [
        run.stdout[row.output.from - 1]?.trim().split(/\s+/).at(-1),
        row.lines,
      ]),
    ).toEqual([
      ["Assets:Cash", [at(1, 4), at(6, 8), at(10, 12), at(14, 16)]],
      ["Expenses", [at(1, 4), at(6, 8), at(10, 12)]],
      ["Food", [at(1, 4), at(6, 8)]],
      ["Rent", [at(1, 4), at(10, 12)]],
    ]);
  });

  it("lights each printed transaction's own entry, even two alike in every field", async () => {
    const twin = "2024-03-01 * Shop A\n    Expenses:Food    10.00 USD\n    Assets:Cash\n";
    const twins = folderWith("twin-rows", {
      "t.journal": `${twin}\n${twin}`,
      "config.ledgerlib": "",
    });
    const [run] = await runUseCase(twins, [block("twins", ["print", "t.journal"])], cliBin);
    expect(run?.rows).toEqual([
      { output: { from: 1, to: 3 }, lines: [{ file: "t.journal", from: 1, to: 3 }] },
      { output: { from: 5, to: 7 }, lines: [{ file: "t.journal", from: 5, to: 7 }] },
    ]);
    expect(run?.decoration).toEqual([4]);
  });

  it("marks a run's warnings, shown before its output, as decoration and lays its rows out below them", async () => {
    const warned = folderWith("warned", {
      "w.journal": [
        "#ledgerlib rule accounts/undeclared-account warning",
        "",
        "account Assets:Cash",
        "",
        "2024-01-05 * Shop A",
        "    Expenses:Food    10.00 USD",
        "    Assets:Cash",
        "",
        "2024-01-06 * Shop B",
        "    Expenses:Rent    20.00 USD",
        "    Assets:Cash",
        "",
      ].join("\n"),
      "config.ledgerlib": "",
    });
    const [run] = await runUseCase(
      warned,
      [{ ...block("warned", ["balance", "w.journal"]), warns: true }],
      cliBin,
    );
    expect(run?.decoration).toEqual([1, 2, 7, 8]);
    expect(run?.rows?.map((row) => [row.output, row.lines])).toEqual([
      [{ from: 3, to: 3 }, [w(5, 7), w(9, 11)]],
      [{ from: 4, to: 4 }, [w(5, 7), w(9, 11)]],
      [{ from: 5, to: 5 }, [w(5, 7)]],
      [{ from: 6, to: 6 }, [w(9, 11)]],
    ]);
    expect(layoutIssues(run as SnapshotRun)).toEqual([]);
  });

  it("marks the warnings of a run that prints nothing as all its shown lines", async () => {
    const [run] = await runUseCase(
      join(scratch, "warned"),
      [{ ...block("silent", ["print", "w.journal", "@Nobody"]), warns: true }],
      cliBin,
    );
    expect([run?.rows, run?.decoration]).toEqual([[], [1, 2]]);
    expect(layoutIssues(run as SnapshotRun)).toEqual([]);
  });

  it("gives a failing run no rows", async () => {
    const declared = folderWith("declared-rows", {
      "y.journal": `#ledgerlib rule accounts/undeclared-account error\n\n${journal}`,
      "config.ledgerlib": "",
    });
    const [run] = await runUseCase(
      declared,
      [block("undeclared", ["balance", "y.journal"], 1)],
      cliBin,
    );
    expect([run?.rows, run?.decoration]).toEqual([[], []]);
  });

  it("finds the entry a failing run's diagnostic names", async () => {
    const declared = folderWith("declared", {
      "y.journal": `#ledgerlib rule accounts/undeclared-account error\n\n${journal}`,
      "config.ledgerlib": "",
    });
    const [run] = await runUseCase(
      declared,
      [block("undeclared", ["balance", "y.journal"], 1)],
      cliBin,
    );
    expect(run?.lines[0]).toEqual({ file: "y.journal", from: 3, to: 5 });
  });
});

describe("checkBuildFresh", () => {
  const packages = join(scratch, "packages");
  const file = (path: string, time: number): void => {
    mkdirSync(join(packages, path, ".."), { recursive: true });
    writeFileSync(join(packages, path), "");
    utimesSync(join(packages, path), time, time);
  };

  it("says when the command-line tool is not built", () => {
    file("core/src/index.ts", 1000);
    expect(() => checkBuildFresh(packages)).toThrow(
      "packages/cli/dist is missing; run pnpm build.",
    );
  });

  it("refuses a build older than its sources, and passes a newer one", () => {
    file("cli/src/bin.ts", 1000);
    file("cli/dist/bin.js", 2000);
    file("core/dist/index.js", 2000);
    expect(() => checkBuildFresh(packages)).not.toThrow();
    file("core/src/index.ts", 3000);
    expect(() => checkBuildFresh(packages)).toThrow(
      /older than .*core\/src\/index\.ts; run pnpm build first/,
    );
    file("core/src/index.test.ts", 4000);
    file("core/dist/index.js", 3500);
    expect(() => checkBuildFresh(packages)).not.toThrow();
  });
});

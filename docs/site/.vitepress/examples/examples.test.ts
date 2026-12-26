import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkExamples, runExamples, staleBuilds, writeOutputs } from "./examples.ts";

const repository = resolve(import.meta.dirname, "../../../..");
const site = join(repository, "docs/site");
const orchestratorPages = join(site, "orchestrator");

/** A folder of examples to check, each given by name with its source and, when given, its output. */
function folderOf(files: Readonly<Record<string, string>>): string {
  const folder = mkdtempSync(join(tmpdir(), "ledgerlib-examples-test-"));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(folder, name), text);
  }
  return folder;
}

const printsHello = 'console.log("hello");\n';

describe("checkExamples", () => {
  it("accepts an example whose output file holds what it prints", async () => {
    const folder = folderOf({ "a.ts": printsHello, "a.out.txt": "hello\n" });
    expect(await checkExamples(folder, repository)).toEqual([]);
  });

  it("refuses an example with no output file, and an output file that is stale", async () => {
    const missing = folderOf({ "a.ts": printsHello });
    expect(await checkExamples(missing, repository)).toEqual([
      "a.ts: a.out.txt is missing; run pnpm examples:update.",
    ]);
    const stale = folderOf({ "a.ts": printsHello, "a.out.txt": "hello again\n" });
    expect(await checkExamples(stale, repository)).toEqual([
      "a.ts: a.out.txt differs from what it prints; run pnpm examples:update and read the diff.",
    ]);
  });

  it("refuses an output file that differs only by a final newline", async () => {
    const folder = folderOf({ "a.ts": 'process.stdout.write("hello");\n', "a.out.txt": "hello\n" });
    expect(await checkExamples(folder, repository)).toEqual([
      "a.ts: a.out.txt differs from what it prints; run pnpm examples:update and read the diff.",
    ]);
  });

  it("refuses an output file left with no example", async () => {
    const folder = folderOf({ "a.ts": printsHello, "a.out.txt": "hello\n", "b.out.txt": "x\n" });
    expect(await checkExamples(folder, repository)).toEqual([
      "b.out.txt: no example b.ts prints it.",
    ]);
  });

  it("refuses an example that fails or writes to standard error", async () => {
    const folder = folderOf({
      "fails.ts": "process.exitCode = 3;\n",
      "fails.out.txt": "an output the failing run did not print\n",
      "warns.ts": 'console.error("careful");\nconsole.log("hello");\n',
      "warns.out.txt": "hello\n",
    });
    expect(await checkExamples(folder, repository)).toEqual([
      "fails.ts: exits 3; an example exits 0.",
      "warns.ts: writes to standard error: careful",
    ]);
  });

  it("refuses an example that reads the clock, so no output depends on the day", async () => {
    for (const source of [
      "console.log(new Date().getFullYear() > 0);\n",
      "console.log(new Date( ).getFullYear() > 0);\n",
      "console.log(Date.now() > 0);\n",
    ]) {
      const folder = folderOf({ "a.ts": source, "a.out.txt": "true\n" });
      expect(await checkExamples(folder, repository)).toEqual([
        'a.ts: reads the clock; give it a fixed date, such as new Date("2024-03-01T00:00:00Z").',
      ]);
    }
    const fixed = folderOf({
      "a.ts": 'console.log(new Date("2024-03-01T00:00:00Z").toISOString());\n',
      "a.out.txt": "2024-03-01T00:00:00.000Z\n",
    });
    expect(await checkExamples(fixed, repository)).toEqual([]);
  });

  it("refuses an output that shows a path of the run's own folders or the repository", async () => {
    const folder = folderOf({
      "cwd.ts": "console.log(process.cwd());\n",
      "home.ts": "console.log(process.env.HOME);\n",
      "file.ts": "console.log(import.meta.filename);\n",
    });
    const refusals = await checkExamples(folder, repository);
    expect(refusals).toContain("cwd.ts: prints a path of the folder it ran in.");
    expect(refusals).toContain("home.ts: prints a path of the folder it ran in.");
    expect(refusals).toContain("file.ts: prints a path of the repository or a temporary folder.");
  });

  it("gives an example only the environment it names, whatever the caller's holds", async () => {
    // On macOS a process sets __CF_USER_TEXT_ENCODING in its own environment as it starts, with
    // nothing given it, so the names a run is given are those it holds without that one.
    const folder = folderOf({
      "names.ts":
        "console.log(Object.keys(process.env).filter((name) => name !== '__CF_USER_TEXT_ENCODING').toSorted().join(' '));\n",
    });
    const [run] = await runExamples(folder);
    expect(run?.stdout).toBe("HOME LANG LC_ALL NO_COLOR PATH TZ\n");
  });

  it("runs each example in a fresh copy of its folder's data, in a fixed environment", async () => {
    const folder = folderOf({
      "env.ts": [
        'import { readFileSync, writeFileSync } from "node:fs";',
        'console.log(readFileSync("home.journal", "utf8").trim());',
        'writeFileSync("home.journal", "changed\\n");',
        "console.log(process.env.TZ, process.env.LC_ALL, process.env.NO_COLOR);",
        "console.log(Intl.DateTimeFormat().resolvedOptions().timeZone);",
        "",
      ].join("\n"),
      "home.journal": "untouched\n",
    });
    const [run] = await runExamples(folder);
    expect(run?.stdout).toBe("untouched\nUTC C 1\nUTC\n");
    expect(readFileSync(join(folder, "home.journal"), "utf8")).toBe("untouched\n");
  });
});

describe("writeOutputs", () => {
  it("writes each example's output and removes an output with no example", async () => {
    const folder = folderOf({ "a.ts": printsHello, "a.out.txt": "old\n", "b.out.txt": "x\n" });
    expect(await writeOutputs(folder, repository)).toEqual([]);
    expect(readdirSync(folder).toSorted()).toEqual(["a.out.txt", "a.ts"]);
    expect(readFileSync(join(folder, "a.out.txt"), "utf8")).toBe("hello\n");
  });

  it("writes nothing while an example is refused", async () => {
    const folder = folderOf({ "a.ts": printsHello, "b.ts": "process.exitCode = 1;\n" });
    expect(await writeOutputs(folder, repository)).toEqual(["b.ts: exits 1; an example exits 0."]);
    expect(readdirSync(folder).toSorted()).toEqual(["a.ts", "b.ts"]);
  });
});

describe("staleBuilds", () => {
  it("names a package whose built entry is older than a source file", () => {
    const root = mkdtempSync(join(tmpdir(), "ledgerlib-examples-build-"));
    for (const name of ["fresh", "stale"]) {
      mkdirSync(join(root, "packages", name, "src", "deep"), { recursive: true });
      mkdirSync(join(root, "packages", name, "dist"), { recursive: true });
      writeFileSync(join(root, "packages", name, "src", "deep", "a.ts"), "");
      writeFileSync(join(root, "packages", name, "dist", "index.js"), "");
    }
    const old = new Date("2024-01-01T00:00:00Z");
    const later = new Date("2024-01-02T00:00:00Z");
    utimesSync(join(root, "packages/fresh/src/deep/a.ts"), old, old);
    utimesSync(join(root, "packages/fresh/dist/index.js"), later, later);
    utimesSync(join(root, "packages/stale/src/deep/a.ts"), later, later);
    utimesSync(join(root, "packages/stale/dist/index.js"), old, old);
    expect(staleBuilds(root, ["fresh", "stale"])).toEqual(["stale"]);
  });
});

describe("the orchestrator pages' examples", () => {
  const examples = join(orchestratorPages, "examples");

  it("are built against packages no older than their sources", () => {
    expect(
      staleBuilds(repository, ["core", "plugins", "store", "orchestrator", "fs-node"]),
    ).toEqual([]);
  });

  it("each print what their output file holds", async () => {
    expect(await checkExamples(examples, repository)).toEqual([]);
  });

  it("are each shown on a page, with their output, and every snippet a page shows exists", () => {
    // A snippet line names a file of the examples folder, with a language in braces after it if it
    // has one, such as `<<< ./examples/home.journal{text}`.
    const shown = new Set(
      readdirSync(orchestratorPages)
        .filter((name) => name.endsWith(".md"))
        .flatMap((name) =>
          [
            ...readFileSync(join(orchestratorPages, name), "utf8").matchAll(
              /^<<< \.\/examples\/([^\s{]+)(?:\{\w+\})?$/gm,
            ),
          ].map((match) => match[1] ?? ""),
        ),
    );
    const files = readdirSync(examples);
    const programs = files.filter((name) => /\.(?:ts|out\.txt)$/.test(name));
    expect(programs.length).toBeGreaterThan(0);
    expect(programs.filter((name) => !shown.has(name))).toEqual([]);
    expect([...shown].filter((name) => !files.includes(name))).toEqual([]);
  });
});

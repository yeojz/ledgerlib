import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, expect } from "vitest";
import { canonical, canonicalText } from "./canonical.js";
import { fixtures } from "./parity-journals.js";

/*
 * Saved outputs: what callers observe, recorded on main before the
 * object tree was removed and kept for good, so later changes are checked against it. Each test
 * file's outputs for fixtures and hand cases are saved in `<name>.json`: in full, except where
 * they would be large, which are saved as their SHA-256 instead. Those are every fixture's (160
 * fixtures under a dozen tests would be about 40 MB) and any other case whose output is over
 * `fullLimit` (a journal of very deep names gives 95 MB in one case).
 *
 * Record with `LEDGERLIB_RECORD_SAVED=1`, running the whole test file on main, never under CI.
 * A recording still compares with the committed files and prints what it changed.
 *
 * A run of a whole file fails when a saved case is not reached, so a test that is skipped or
 * deleted, or a check that is dropped, cannot pass silently. A run filtered with `-t` checks
 * only what it reaches. A hashed case that differs writes its output to a file under the
 * system's temporary directory and names it; `LEDGERLIB_SAVED_DUMP=<directory>` writes every
 * hashed case's output, so a run on main and one on a branch can be compared with `diff -r`.
 */

export { canonical };

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** The largest output, in bytes of compact JSON, saved in full; a larger one is saved as a hash. */
export const fullLimit = 8192;

/** The variable that turns recording on. */
export const recordVariable = "LEDGERLIB_RECORD_SAVED";

/** The variable naming a directory to write every hashed case's output to. */
export const dumpVariable = "LEDGERLIB_SAVED_DUMP";

export type SavedCases = { readonly cases: Readonly<Record<string, unknown>> };

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const width = 100;

/** JSON already made canonical, on one line with a space after each comma and colon. */
function flatText(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(flatText).join(", ")}]`;
  }
  const entries = Object.entries(value).map(
    ([key, each]) => `${JSON.stringify(key)}: ${flatText(each)}`,
  );
  return `{${entries.join(", ")}}`;
}

/** JSON already made canonical, laid out one value per line only where it does not fit the width. */
function layout(value: unknown, indent: string): string {
  const flat = flatText(value);
  if (indent.length + flat.length <= width || value === null || typeof value !== "object") {
    return flat;
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    return `[\n${value.map((each) => `${inner}${layout(each, inner)}`).join(",\n")}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return "{}";
  }
  const lines = entries.map(
    ([key, each]) => `${inner}${JSON.stringify(key)}: ${layout(each, inner)}`,
  );
  return `{\n${lines.join(",\n")}\n${indent}}`;
}

/** Pretty JSON with every key sorted and a final LF, as every saved file is written. */
export function savedText(value: unknown): string {
  return `${layout(canonical(value), "")}\n`;
}

/** What a full case is saved as: the output itself, or `sha256:` and its hash when it is large. */
export function savedForm(value: unknown, hashed: boolean): unknown {
  const compact = canonicalText(value);
  if (hashed || Buffer.byteLength(compact) > fullLimit) {
    return `sha256:${sha256(compact)}`;
  }
  return JSON.parse(compact) as unknown;
}

/** Whether a test is named after a fixture, whose outputs are saved as hashes. */
export function namesFixture(test: string): boolean {
  return fixtures.some((path) => test.includes(path));
}

/** Where a hashed case's output is written: a name made from its file and its key. */
export function dumpPath(directory: string, name: string, key: string): string {
  const readable = key.replaceAll(/[^\w.-]+/gu, "-").slice(0, 80);
  return join(directory, name, `${readable}-${sha256(key).slice(0, 12)}.json`);
}

function writeDump(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function sortedKeys(record: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(record).toSorted();
}

/** The keys a recording adds, removes and changes, against the committed file. */
export function recordingChanges(
  committed: Readonly<Record<string, unknown>> | undefined,
  recorded: Readonly<Record<string, unknown>>,
): {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
} {
  const before = committed ?? {};
  return {
    added: sortedKeys(recorded).filter((key) => !Object.hasOwn(before, key)),
    removed: sortedKeys(before).filter((key) => !Object.hasOwn(recorded, key)),
    changed: sortedKeys(recorded).filter(
      (key) =>
        Object.hasOwn(before, key) && canonicalText(before[key]) !== canonicalText(recorded[key]),
    ),
  };
}

/** The saved keys no test reached, which a whole-file run refuses. */
export function unreachedKeys(
  saved: Iterable<string>,
  reached: ReadonlySet<string>,
): readonly string[] {
  return [...saved].filter((key) => !reached.has(key)).toSorted();
}

/** Whether vitest runs only the tests whose names match a pattern, as `-t` asks. */
function filteredByName(): boolean {
  const worker = Reflect.get(globalThis, "__vitest_worker__") as
    | { readonly config?: { readonly testNamePattern?: unknown } }
    | undefined;
  return worker?.config?.testNamePattern !== undefined;
}

/** Refuses to record where a recording would be wrong or silent. */
export function recordingRefusal(
  environment: Readonly<Record<string, string | undefined>>,
): string | undefined {
  if (environment[recordVariable] !== "1") {
    return undefined;
  }
  if (environment["CI"] !== undefined && environment["CI"] !== "" && environment["CI"] !== "0") {
    return `${recordVariable} is set under CI; saved outputs are recorded locally on main only`;
  }
  if (environment["LEDGERLIB_PROPERTY_RUNS"] !== undefined) {
    return `${recordVariable} is set with LEDGERLIB_PROPERTY_RUNS; record at the gate's run count`;
  }
  return undefined;
}

function testName(): string {
  return expect.getState().currentTestName ?? "";
}

export type SavedOutputs = {
  /** Checks a value a caller observes against its saved output. */
  readonly expect: (value: unknown) => void;
};

function readJson<T>(path: string): T | undefined {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined;
}

/**
 * The saved outputs of one test file, kept in `directory` as `<name>.json`. Each call of
 * `expect` in a test is named by the test and its count within it, so a case keeps its name
 * while other cases are added or removed.
 */
export function savedOutputs(directory: string, name: string): SavedOutputs {
  const environment = process.env;
  const refusal = recordingRefusal(environment);
  if (refusal !== undefined) {
    throw new Error(refusal);
  }
  const recording = environment[recordVariable] === "1";
  const dumpDirectory = environment[dumpVariable];
  const casesPath = join(directory, `${name}.json`);
  const savedCases = readJson<SavedCases>(casesPath);
  const recordedCases: Record<string, unknown> = {};
  const counts = new Map<string, number>();
  const reachedCases = new Set<string>();
  let failed = false;

  const failureFile = (key: string, value: unknown): string =>
    writeDump(dumpPath(join(tmpdir(), "ledgerlib-saved-outputs"), name, key), savedText(value));

  afterEach(({ task }) => {
    if (task.result?.state === "fail") {
      failed = true;
    }
  });

  afterAll(() => {
    if (recording) {
      mkdirSync(directory, { recursive: true });
      if (Object.keys(recordedCases).length > 0) {
        const { added, removed, changed } = recordingChanges(savedCases?.cases, recordedCases);
        const named = [...changed, ...added, ...removed].slice(0, 5).map((key) => `"${key}"`);
        // A recording rewrites what the gate checks against, so it says what it changed.
        process.stderr.write(
          `${relative(repositoryRoot, casesPath)}: ${String(changed.length)} changed, ` +
            `${String(added.length)} added, ${String(removed.length)} removed` +
            (named.length === 0 ? "" : `: ${named.join(", ")}`) +
            "\n",
        );
        writeFileSync(casesPath, savedText({ cases: recordedCases }));
      }
      return;
    }
    // A failed test stops before its later cases, and a filtered run means to skip some.
    if (failed || filteredByName()) {
      return;
    }
    const unreached = unreachedKeys(Object.keys(savedCases?.cases ?? {}), reachedCases);
    if (unreached.length > 0) {
      throw new Error(
        `${String(unreached.length)} saved outputs of ${name} were not reached, so a test or ` +
          `a check of them is gone: ${unreached.map((key) => `"${key}"`).join(", ")}`,
      );
    }
  });

  return {
    expect(value) {
      const test = testName();
      const count = counts.get(test) ?? 0;
      counts.set(test, count + 1);
      const key = `${test} #${String(count)}`;
      reachedCases.add(key);
      const plain = savedForm(value, namesFixture(test));
      if (dumpDirectory !== undefined && typeof plain === "string" && plain.startsWith("sha256:")) {
        writeDump(dumpPath(dumpDirectory, name, key), savedText(value));
      }
      if (recording) {
        recordedCases[key] = plain;
        return;
      }
      expect(savedCases?.cases, `no saved outputs in ${dirname(casesPath)}`).toBeDefined();
      expect(Object.hasOwn(savedCases?.cases ?? {}, key), `no saved output for "${key}"`).toBe(
        true,
      );
      const saved = savedCases?.cases[key];
      if (typeof plain === "string" && plain.startsWith("sha256:") && plain !== saved) {
        expect.fail(
          `"${key}" differs from its saved hash; its output is in ${failureFile(key, value)}. ` +
            `Run the same test on main with ${dumpVariable}=<directory> to write main's beside it.`,
        );
      }
      expect(plain, key).toEqual(saved);
    },
  };
}

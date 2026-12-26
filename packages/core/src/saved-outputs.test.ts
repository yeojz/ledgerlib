import { describe, expect, it } from "vitest";
import {
  canonical,
  dumpPath,
  fullLimit,
  namesFixture,
  recordingChanges,
  recordingRefusal,
  recordVariable,
  savedForm,
  savedText,
  unreachedKeys,
} from "../test-support/saved-outputs.js";

describe("the saved outputs", () => {
  it("are never recorded under CI", () => {
    // A recording rewrites what the gate checks against, so it is never made where no one reads the diff.
    const environment = process.env;
    const underCi = ![undefined, "", "0"].includes(environment["CI"]);
    expect(underCi && environment[recordVariable] !== undefined).toBe(false);
    expect(recordingRefusal(environment)).toBeUndefined();
  });

  it("refuses to record under CI or at another run count", () => {
    expect(recordingRefusal({ [recordVariable]: "1", CI: "true" })).toMatch(/under CI/u);
    expect(recordingRefusal({ [recordVariable]: "1", LEDGERLIB_PROPERTY_RUNS: "5" })).toMatch(
      /run count/u,
    );
    expect(recordingRefusal({ [recordVariable]: "1" })).toBeUndefined();
    expect(recordingRefusal({ CI: "true" })).toBeUndefined();
  });

  it("writes plain data with sorted keys and tags what JSON cannot hold", () => {
    expect(canonical({ b: 1n, a: [undefined, -0, Number.NaN], c: undefined })).toEqual({
      a: [{ $undefined: true }, { $number: "-0" }, { $number: "NaN" }],
      b: { $bigint: "1" },
    });
    expect(Object.keys(canonical({ b: 1, a: 2 }) as object)).toEqual(["a", "b"]);
  });

  it("refuses anything that is not plain data, such as a view", () => {
    class View {
      readonly start = 0;
    }
    expect(() => canonical({ view: new View() })).toThrow(/not plain data/u);
    expect(() => canonical(new Map())).toThrow(/not plain data/u);
    expect(() => canonical(() => 0)).toThrow(/not plain data/u);
  });

  it("lays a file out the same way every time, one value per line only where it is wide", () => {
    const value = { short: [1, 2], long: ["x".repeat(60), "y".repeat(60)] };
    const text = savedText(value);
    expect(text).toBe(
      [
        "{",
        '  "long": [',
        `    "${"x".repeat(60)}",`,
        `    "${"y".repeat(60)}"`,
        "  ],",
        '  "short": [1, 2]',
        "}",
        "",
      ].join("\n"),
    );
    expect(savedText(JSON.parse(text))).toBe(text);
    expect(savedText({ text: "[ a, { b } ]" })).toBe('{"text": "[ a, { b } ]"}\n');
  });

  it("saves a large output, or any fixture's, as its hash", () => {
    expect(savedForm(["small"], false)).toEqual(["small"]);
    expect(savedForm(["small"], true)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(savedForm("x".repeat(fullLimit), false)).toMatch(/^sha256:/u);
    expect(savedForm({ b: 1, a: 2 }, true)).toBe(savedForm({ a: 2, b: 1 }, true));
    expect(
      namesFixture("x > for packages/core/fixtures/accepted/01-dates-and-status.journal alone"),
    ).toBe(true);
    expect(namesFixture("x > for a CRLF journal")).toBe(false);
  });

  it("names every saved case no test reached", () => {
    expect(unreachedKeys(["b #0", "a #0", "c #0"], new Set(["a #0"]))).toEqual(["b #0", "c #0"]);
    expect(unreachedKeys(["a #0"], new Set(["a #0", "z #0"]))).toEqual([]);
  });

  it("says what a recording adds, removes and changes", () => {
    expect(recordingChanges({ a: 1, b: [1], c: "x" }, { a: 1, b: [2], d: "y" })).toEqual({
      added: ["d"],
      removed: ["c"],
      changed: ["b"],
    });
    expect(recordingChanges(undefined, { a: { y: 1, x: 2 } }).added).toEqual(["a"]);
    expect(recordingChanges({ a: { x: 2, y: 1 } }, { a: { y: 1, x: 2 } }).changed).toEqual([]);
  });

  it("writes a hashed case's output to a file named after its key", () => {
    const path = dumpPath("dumps", "lots-views", "lots > for a/b.journal #0");
    expect(path).toMatch(/^dumps\/lots-views\/lots-for-a-b\.journal-0-[0-9a-f]{12}\.json$/u);
    expect(dumpPath("dumps", "lots-views", "lots > for a/b.journal #0")).toBe(path);
    expect(dumpPath("dumps", "lots-views", "lots > for a:b.journal #0")).not.toBe(path);
  });
});

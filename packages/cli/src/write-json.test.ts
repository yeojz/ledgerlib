import { describe, expect, it } from "vitest";
import { createJsonWriter, writeJson } from "./write-json.js";

function written(value: unknown, pieceLength?: number): { text: string; pieces: string[] } {
  const pieces: string[] = [];
  writeJson(value, (piece) => pieces.push(piece), pieceLength);
  return { text: pieces.join(""), pieces };
}

class Point {
  readonly x = 1;
  readonly y = [2, { z: "three" }];
}

const shared = { kept: [1, 2] };

class NumberTagged {
  readonly kept = 1;
  get [Symbol.toStringTag](): string {
    return "Number";
  }
}

const functionWithToJson = Object.assign(() => 1, { toJSON: () => "from a function" });

/** JSON.rawJSON, which the TypeScript library in use does not declare yet. */
function rawJson(text: string): unknown {
  return (JSON as unknown as { rawJSON: (text: string) => unknown }).rawJSON(text);
}

const highSurrogate = "\ud83d";
const lowSurrogate = "\ude00";
const pair = `${highSurrogate}${lowSurrogate}`;

// Values whose JSON.stringify(value, null, 2) the writer must give byte for byte.
const values: readonly [string, unknown][] = [
  ["null", null],
  ["true", true],
  ["a number", -12.5],
  ["a string", "plain"],
  ["an empty object", {}],
  ["an empty array", []],
  ["nested empties", { a: [], b: {}, c: [[], {}] }],
  ["an undefined property, left out", { a: undefined, b: 1 }],
  ["only undefined properties", { a: undefined }],
  ["undefined in an array, as null", [undefined, 1]],
  ["a function property, left out", { a: () => 1, b: 2 }],
  ["a function in an array, as null", [() => 1]],
  ["escapes", { text: 'a "quote"\\ and \n\t\u0001 control' }],
  ["a lone surrogate", { text: `x${highSurrogate}y${lowSurrogate}` }],
  ["a surrogate pair", { text: pair.repeat(5) }],
  [
    "a response",
    {
      ok: true,
      command: "register",
      output: "line one\nline two\n",
      rows: [
        {
          kind: "posting",
          uuid: null,
          amounts: [
            { commodity: "AAA", quantity: "1", fraction: { numerator: "1", denominator: "3" } },
          ],
          total: [],
        },
      ],
      diagnostics: [],
      journals: [{ name: "main", address: "a.journal" }],
    },
  ],
  ["a key needing escapes", { 'a"b\n': 1 }],
  ["numeric keys", { 2: "b", 1: "a", x: "c" }],
  ["non-finite numbers", [Number.NaN, Number.POSITIVE_INFINITY]],
  ["a date, through its toJSON", { at: new Date(Date.UTC(2024, 0, 2)) }],
  [
    "a plain object's toJSON, given its key, and left out when it answers undefined",
    {
      shown: { toJSON: (key: string) => `shown as ${key}` },
      gone: { toJSON: () => undefined },
      listed: [{ toJSON: (key: string) => ({ at: key }) }],
    },
  ],
  ["a toJSON answering a Date, which is not asked again", { at: { toJSON: () => new Date(0) } }],
  ["a class instance, as its own fields", { point: new Point() }],
  ["class instances in a list, indented", [new Point(), [new Point()]]],
  ["a map, as an empty object", { map: new Map([[1, 2]]) }],
  [
    "boxed primitives",
    {
      list: [new Number(3), new String("a\nb"), new Boolean(false)],
      text: new String("boxed"),
    },
  ],
  ["a symbol, left out of an object and null in a list", { a: Symbol("s"), b: [Symbol("t")] }],
  ["a toJSON at the top", { toJSON: () => ({ top: [1, { deep: true }] }) }],
  ["raw JSON", { raw: rawJson("1e1000"), list: [rawJson('"x"')] }],
  ["one object reached twice, not a cycle", { a: shared, b: [shared, shared] }],
  [
    "boxes with their own valueOf and toString, as JSON.stringify asks them",
    {
      number: Object.assign(Object(1), { valueOf: () => 5 }),
      text: Object.assign(Object("a"), { toString: () => "b" }),
    },
  ],
  ["a class instance whose tag says Number, as its own fields", { spoof: new NumberTagged() }],
  ["a list with no prototype", { list: Object.setPrototypeOf([1, [2]], null) as unknown }],
  ["a list with the prototype of an object", [Object.setPrototypeOf([3], Object.prototype)]],
  [
    "a function with a toJSON, in a list and as a field",
    { list: [functionWithToJson], field: functionWithToJson },
  ],
  ["a lone high surrogate before a pair", { text: `x${highSurrogate}${pair}y${highSurrogate}` }],
];

describe("writeJson", () => {
  for (const [name, value] of values) {
    it(`writes ${name} as JSON.stringify with two spaces does`, () => {
      expect(written(value).text).toBe(JSON.stringify(value, null, 2));
      expect(written(value, 3).text).toBe(JSON.stringify(value, null, 2));
      expect(written(value, 1).text).toBe(JSON.stringify(value, null, 2));
    });
  }

  it("writes a long string in pieces no longer than asked, plus its escapes", () => {
    const text = `${"abc\n".repeat(1000)}"end"`;
    const { text: json, pieces } = written({ output: text }, 64);
    expect(json).toBe(JSON.stringify({ output: text }, null, 2));
    expect(pieces.length).toBeGreaterThan(60);
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(4 * 64);
  });

  it("never cuts a surrogate pair between two pieces", () => {
    for (let offset = 0; offset < 8; offset += 1) {
      const text = `${"a".repeat(offset)}${pair.repeat(20)}`;
      for (const pieceLength of [1, 2, 3, 5, 7]) {
        expect(written(text, pieceLength).text).toBe(JSON.stringify(text, null, 2));
      }
    }
  });

  it("writes each row of a long list as a piece of its own, never the whole list at once", () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({ kind: "posting", index }));
    const { text, pieces } = written({ rows }, 1024);
    expect(text).toBe(JSON.stringify({ rows }, null, 2));
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThan(
      JSON.stringify({ rows }, null, 2).length / 10,
    );
  });

  it("refuses a cycle with a TypeError, as JSON.stringify does", () => {
    const loop: Record<string, unknown> = { name: "loop" };
    loop["self"] = { back: [loop] };
    const expected = (() => {
      try {
        JSON.stringify(loop);
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    expect(expected).toBeInstanceOf(TypeError);
    expect(() => written(loop)).toThrow(TypeError);
  });

  it("refuses a boxed bigint as JSON.stringify does", () => {
    const boxed: unknown = Object(1n);
    expect(() => JSON.stringify({ boxed })).toThrow(TypeError);
    expect(() => written({ boxed })).toThrow(TypeError);
  });

  it("refuses a bigint as JSON.stringify does", () => {
    expect(() => written({ a: 1n })).toThrow(TypeError);
  });
});

describe("createJsonWriter", () => {
  it("writes an answer from its pieces as JSON.stringify writes it whole, a value's toJSON asked with its key", () => {
    const keys: string[] = [];
    const dated = { toJSON: (key: string) => (keys.push(key), `dated ${key}`) };
    const answer = {
      text: "one\ntwo é 😀\n",
      rows: [dated, { amount: 1 }, undefined],
      last: dated,
    };
    const pieces: string[] = [];
    const writer = createJsonWriter((piece) => pieces.push(piece), 4);
    writer.text('{\n  "text": "');
    writer.stringContent("one\ntwo ");
    writer.stringContent("é 😀\n");
    writer.text('",\n  "rows": [\n    ');
    writer.value(dated, "    ", "0");
    writer.text(",\n    ");
    writer.value({ amount: 1 }, "    ", "1");
    writer.text(",\n    ");
    writer.value(undefined, "    ", "2");
    writer.text('\n  ],\n  "last": ');
    writer.value(dated, "  ", "last");
    writer.text("\n}");
    writer.flush();
    expect(pieces.join("")).toBe(JSON.stringify(answer, null, 2));
    expect(keys).toEqual(["0", "last", "0", "last"]);
  });
});

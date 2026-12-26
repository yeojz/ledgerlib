import { pieceEndOf } from "./text-pieces.js";

/** About one mebibyte of text per write, so no one string holds a whole answer. */
const defaultPieceLength = 1 << 20;

type ToJson = { readonly toJSON: (key: string) => unknown };

function hasToJson(value: object): value is ToJson {
  return typeof (value as Partial<ToJson>).toJSON === "function";
}

/** Whether JSON.stringify leaves a property with this value out, and writes it as null in an array. */
function isUnwritten(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

// As JSON.stringify does, a value's toJSON is asked first, a function's too, and its answer decides
// whether it is written at all.
function resolved(given: unknown, key: string): unknown {
  return (typeof given === "object" || typeof given === "function") &&
    given !== null &&
    hasToJson(given)
    ? given.toJSON(key)
    : given;
}

/** Whether `value` holds the slot `brand` reads: a built-in valueOf refuses any other value. */
function hasBrand(value: object, brand: (this: unknown) => unknown): boolean {
  try {
    brand.call(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Each kind of box, in the order JSON.stringify tries them: the valueOf that tells it by its slot,
 * and how JSON.stringify reads it, through the box's own valueOf or toString for a number or a
 * string, and from the slot for a boolean or a bigint.
 */
const boxes: readonly (readonly [(this: unknown) => unknown, (box: object) => unknown])[] = [
  [Number.prototype.valueOf, (box) => Number(box)],
  [String.prototype.valueOf, (box) => String(box)],
  [Boolean.prototype.valueOf, (box) => Boolean.prototype.valueOf.call(box)],
  [BigInt.prototype.valueOf, (box) => BigInt.prototype.valueOf.call(box)],
];

/** The primitive JSON.stringify writes for a boxed Number, String, Boolean or BigInt, from any realm. */
function unboxedOf(value: object): { readonly primitive: unknown } | undefined {
  for (const [brand, read] of boxes) {
    if (hasBrand(value, brand)) {
      return { primitive: read(value) };
    }
  }
  return undefined;
}

/** Whether `value` was made by JSON.rawJSON, whose text JSON.stringify writes as it is. */
function isRawJson(value: object): boolean {
  return (
    (JSON as unknown as { isRawJSON?: (value: unknown) => boolean }).isRawJSON?.(value) === true
  );
}

/**
 * Writes `value` as `JSON.stringify(value, null, 2)` would give it, byte for byte, in pieces of
 * about `pieceLength` characters: a long string is escaped a slice at a time, never cutting a
 * surrogate pair, and an array or object a member at a time. No replacer is taken.
 *
 * As JSON.stringify does, it asks each value's toJSON once, a function's too; writes an array by
 * its length and indices, whatever its prototype, and any other object, of whatever class, by its
 * own enumerable keys; unwraps a boxed primitive, told by its slot and read through its own valueOf
 * or toString; writes raw JSON as it is; and refuses a cycle and a bigint, boxed or not, with a
 * TypeError. One difference is left: JSON.stringify refuses before writing anything, and this
 * writer only once it reaches the value, after the pieces before it have been written. A proxy is
 * read through its traps, as JSON.stringify reads it, but is not otherwise tested.
 */
export function writeJson(
  value: unknown,
  write: (piece: string) => void,
  pieceLength = defaultPieceLength,
): void {
  const writer = createJsonWriter(write, pieceLength);
  writer.value(value, "");
  writer.flush();
}

/**
 * The pieces `writeJson` is made of, for an answer written in parts as it is asked for, such as a
 * register printed a page at a time: `text` puts JSON as it is, `value` a value as
 * `JSON.stringify(value, null, 2)` writes it at that indent, its toJSON asked with `key` as an
 * array's item or an object's member would be, and an unwritten value as null, `stringContent` a string's escaped
 * characters without its quotes, so a string can be written from several, and `flush` the rest.
 */
export type JsonWriter = {
  readonly text: (json: string) => void;
  readonly value: (value: unknown, indent: string, key?: string) => void;
  readonly stringContent: (text: string) => void;
  readonly flush: () => void;
};

export function createJsonWriter(
  write: (piece: string) => void,
  pieceLength = defaultPieceLength,
): JsonWriter {
  let buffer = "";
  const put = (text: string): void => {
    buffer += text;
    if (buffer.length >= pieceLength) {
      write(buffer);
      buffer = "";
    }
  };

  const ancestors = new Set<object>();

  // A slice never cuts a surrogate pair, so its escaped characters are the whole string's there.
  const putStringContent = (text: string): void => {
    let start = 0;
    while (start < text.length) {
      const end = pieceEndOf(text, start, pieceLength);
      put(JSON.stringify(text.slice(start, end)).slice(1, -1));
      start = end;
    }
  };

  const putString = (text: string): void => {
    if (text.length <= pieceLength) {
      put(JSON.stringify(text));
      return;
    }
    put('"');
    putStringContent(text);
    put('"');
  };

  const putValue = (current: unknown, indent: string): void => {
    if (typeof current === "string") {
      putString(current);
      return;
    }
    if (typeof current !== "object" || current === null) {
      put(JSON.stringify(current) ?? "null");
      return;
    }
    // Plain objects and arrays, all an answer holds, are never asked whether they are boxes or raw JSON.
    const prototype: unknown = Object.getPrototypeOf(current);
    if (prototype !== Object.prototype && prototype !== Array.prototype) {
      const unboxed = unboxedOf(current);
      if (unboxed !== undefined) {
        putValue(unboxed.primitive, indent);
        return;
      }
      if (isRawJson(current)) {
        put(JSON.stringify(current));
        return;
      }
    }
    if (ancestors.has(current)) {
      throw new TypeError("Converting circular structure to JSON");
    }
    ancestors.add(current);
    if (Array.isArray(current)) {
      putArray(current as readonly unknown[], indent);
    } else {
      putRecord(current as Record<string, unknown>, indent);
    }
    ancestors.delete(current);
  };

  const putArray = (array: readonly unknown[], indent: string): void => {
    if (array.length === 0) {
      put("[]");
      return;
    }
    const inner = `${indent}  `;
    put("[\n");
    // An index loop, not for-of: an array whose prototype is null or Object's has no iterator.
    for (let index = 0; index < array.length; index += 1) {
      put(index === 0 ? inner : `,\n${inner}`);
      const item = resolved(array[index], String(index));
      if (isUnwritten(item)) {
        put("null");
      } else {
        putValue(item, inner);
      }
    }
    put(`\n${indent}]`);
  };

  const putRecord = (record: Record<string, unknown>, indent: string): void => {
    const inner = `${indent}  `;
    let first = true;
    for (const name of Object.keys(record)) {
      const member = resolved(record[name], name);
      if (isUnwritten(member)) {
        continue;
      }
      put(first ? `{\n${inner}` : `,\n${inner}`);
      first = false;
      put(`${JSON.stringify(name)}: `);
      putValue(member, inner);
    }
    put(first ? "{}" : `\n${indent}}`);
  };

  return {
    text: put,
    value: (value, indent, key = "") => {
      const top = resolved(value, key);
      putValue(isUnwritten(top) ? undefined : top, indent);
    },
    stringContent: putStringContent,
    flush: () => {
      if (buffer !== "") {
        write(buffer);
        buffer = "";
      }
    },
  };
}

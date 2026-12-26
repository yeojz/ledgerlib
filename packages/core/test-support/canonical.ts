/*
 * The canonical form of plain data, shared by the saved outputs and the cross-revision run, so
 * both hash an output the same way whatever order its keys were made in. It imports nothing,
 * so the bench's run can load this file as it is.
 */

/** Keys in code-unit order, which every platform sorts alike, unlike a locale's order. */
function compareKeys(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * Plain data as JSON with every key sorted, so a saved file is stable. Bigints, undefined in
 * arrays and numbers JSON cannot hold are written as tagged objects; an object that is not
 * plain data, such as a view, refuses, because it would hold tables rather than an output.
 */
export function canonical(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (value === undefined) {
    return { $undefined: true };
  }
  if (typeof value === "bigint") {
    return { $bigint: String(value) };
  }
  if (typeof value === "number") {
    if (Object.is(value, -0)) {
      return { $number: "-0" };
    }
    return Number.isFinite(value) ? value : { $number: String(value) };
  }
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value === "object") {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`not plain data: ${Object.prototype.toString.call(value)}`);
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, each]) => each !== undefined)
      .toSorted(([a], [b]) => compareKeys(a, b));
    return Object.fromEntries(entries.map(([key, each]) => [key, canonical(each)]));
  }
  throw new TypeError(`not plain data: ${typeof value}`);
}

/** The canonical form as compact JSON text, which is what is hashed. */
export function canonicalText(value: unknown): string {
  return JSON.stringify(canonical(value));
}

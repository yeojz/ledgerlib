import { describe, expect, it } from "vitest";
import { createSortedSequence, partitionPoint } from "./sorted-sequence.js";
import type { SequenceEnd } from "./sorted-sequence.js";

type Entry = { readonly key: number; readonly label: string };

const byKey = (left: Entry, right: Entry): number => left.key - right.key;

function labels(entries: readonly Entry[]): string[] {
  return entries.map((entry) => entry.label);
}

describe("partitionPoint", () => {
  const values = [1, 3, 3, 5, 8];

  it("finds the first index past a value", () => {
    expect(partitionPoint(values.length, (index) => (values[index] ?? 0) > 3)).toBe(3);
  });

  it("returns zero when every index is past, and the length when none is", () => {
    expect(partitionPoint(values.length, () => true)).toBe(0);
    expect(partitionPoint(values.length, () => false)).toBe(5);
    expect(partitionPoint(0, () => true)).toBe(0);
  });
});

describe("a sorted sequence", () => {
  it("keeps items in order, and equal items in insertion order", () => {
    const sequence = createSortedSequence(byKey);
    for (const [key, label] of [
      [2, "b1"],
      [1, "a"],
      [2, "b2"],
      [3, "c"],
      [2, "b3"],
    ] as const) {
      sequence.insert({ key, label });
    }
    expect(labels(sequence.toArray())).toEqual(["a", "b1", "b2", "b3", "c"]);
    expect(sequence.peek("front")?.label).toBe("a");
    expect(sequence.peek("back")?.label).toBe("c");
    expect(sequence.size()).toBe(5);
  });

  it("replaces and removes at either end", () => {
    const sequence = createSortedSequence(byKey);
    sequence.replaceAll([
      { key: 1, label: "a" },
      { key: 2, label: "b" },
      { key: 3, label: "c" },
    ]);
    sequence.replace("front", { key: 1, label: "a2" });
    sequence.replace("back", { key: 3, label: "c2" });
    sequence.remove("front");
    expect(labels(sequence.toArray())).toEqual(["b", "c2"]);
    sequence.remove("back");
    sequence.remove("back");
    sequence.remove("back");
    expect(sequence.toArray()).toEqual([]);
    expect(sequence.size()).toBe(0);
    expect(sequence.peek("front")).toBeUndefined();
  });

  // Enough items to split blocks many times over, against a plain array kept in the same order.
  it("matches a plain sorted array through many inserts and removals", () => {
    const sequence = createSortedSequence(byKey);
    const expected: Entry[] = [];
    for (let index = 0; index < 20_000; index += 1) {
      const entry = { key: (index * 7919) % 101, label: `item ${index}` };
      sequence.insert(entry);
      expected.splice(expected.findLastIndex((other) => other.key <= entry.key) + 1, 0, entry);
      if (index % 3 === 0) {
        const end: SequenceEnd = index % 2 === 0 ? "front" : "back";
        sequence.remove(end);
        if (end === "front") {
          expected.shift();
        } else {
          expected.pop();
        }
      }
    }
    expect(labels(sequence.toArray())).toEqual(labels(expected));
    expect(sequence.size()).toBe(expected.length);
  });
});

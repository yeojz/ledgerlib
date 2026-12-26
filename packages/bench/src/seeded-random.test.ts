import { describe, expect, it } from "vitest";
import { createSeededRandom } from "./seeded-random.js";

function drawFloats(seed: number, count: number): readonly number[] {
  const random = createSeededRandom(seed);
  return Array.from({ length: count }, () => random.next());
}

describe("createSeededRandom", () => {
  it("repeats the same sequence for the same seed", () => {
    expect(drawFloats(42, 20)).toEqual(drawFloats(42, 20));
  });

  it("gives a different sequence for a different seed", () => {
    expect(drawFloats(42, 20)).not.toEqual(drawFloats(43, 20));
  });

  it("keeps floats in [0, 1)", () => {
    for (const value of drawFloats(7, 1000)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("keeps integers inside their limits and reaches both ends", () => {
    const random = createSeededRandom(1);
    const seen = new Set<number>();
    for (let draw = 0; draw < 500; draw += 1) {
      seen.add(random.integerBetween(3, 6));
    }
    expect([...seen].toSorted()).toEqual([3, 4, 5, 6]);
  });

  it("picks only from the list it is given", () => {
    const random = createSeededRandom(5);
    const fruit = ["apple", "pear", "plum"] as const;
    for (let draw = 0; draw < 100; draw += 1) {
      expect(fruit).toContain(random.pick(fruit));
    }
  });

  it("refuses to pick from an empty list", () => {
    expect(() => createSeededRandom(5).pick([])).toThrow(RangeError);
  });

  it("refuses a limit that is not a positive whole number", () => {
    expect(() => createSeededRandom(5).integerBelow(0)).toThrow(RangeError);
    expect(() => createSeededRandom(5).integerBelow(1.5)).toThrow(RangeError);
  });

  it("answers chance by its probability", () => {
    const random = createSeededRandom(9);
    expect(random.chance(0)).toBe(false);
    expect(random.chance(1)).toBe(true);
  });
});

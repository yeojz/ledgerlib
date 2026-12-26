export type SeededRandom = {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [0, limit). */
  integerBelow(limit: number): number;
  /** An integer in [low, high], both included. */
  integerBetween(low: number, high: number): number;
  pick<Item>(items: readonly Item[]): Item;
  chance(probability: number): boolean;
};

// mulberry32: a 32-bit generator small enough to read, with a fixed output for a fixed seed.
function createNextFloat(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSeededRandom(seed: number): SeededRandom {
  const next = createNextFloat(seed);
  const integerBelow = (limit: number): number => {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(`integerBelow needs a whole number of at least 1, got ${limit}.`);
    }
    return Math.floor(next() * limit);
  };
  return {
    next,
    integerBelow,
    integerBetween: (low, high) => low + integerBelow(high - low + 1),
    pick: (items) => {
      const item = items[integerBelow(items.length)];
      if (item === undefined) {
        throw new RangeError("pick needs a non-empty list.");
      }
      return item;
    },
    chance: (probability) => next() < probability,
  };
}

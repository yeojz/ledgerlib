import { describe, expect, it } from "vitest";
import { inSourceOrder } from "./source-order.js";

const at = (name: string, start: number) => ({ name, start, end: start + 1 });

describe("inSourceOrder", () => {
  it("interleaves two lists that are each in file order", () => {
    const directives = [at("price", 0), at("price", 30), at("price", 90)];
    const transactions = [at("opening", 10), at("grocery", 50)];
    expect([...inSourceOrder(directives, transactions)].map((entry) => entry.start)).toEqual([
      0, 10, 30, 50, 90,
    ]);
  });

  it("yields the other list whole when one is empty", () => {
    expect([...inSourceOrder([], [at("opening", 4), at("grocery", 8)])]).toEqual([
      at("opening", 4),
      at("grocery", 8),
    ]);
    expect([...inSourceOrder([at("price", 2)], [])]).toEqual([at("price", 2)]);
    expect([...inSourceOrder([], [])]).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { createKeyedTurns } from "./keyed-turns.js";

describe("createKeyedTurns", () => {
  it("starts a task for a key only after the task before it for that key has settled", async () => {
    const turns = createKeyedTurns();
    const events: string[] = [];
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const first = turns("a", async () => {
      events.push("first starts");
      await released;
      events.push("first ends");
      return 1;
    });
    const second = turns("a", () => {
      events.push("second starts");
      return Promise.resolve(2);
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["first starts"]);
    release();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(events).toEqual(["first starts", "first ends", "second starts"]);
  });

  it("lets tasks for different keys run together", async () => {
    const turns = createKeyedTurns();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const blocked = turns("a", async () => {
      await released;
      return "a";
    });
    expect(await turns("b", () => Promise.resolve("b"))).toBe("b");
    release();
    expect(await blocked).toBe("a");
  });

  it("runs the next task after one that failed, and still rejects the failed one", async () => {
    const turns = createKeyedTurns();
    const failed = turns("a", () => Promise.reject(new Error("full disk")));
    const next = turns("a", () => Promise.resolve("written"));
    await expect(failed).rejects.toThrow("full disk");
    expect(await next).toBe("written");
  });

  it("drops a key's entry once its chain drains, so the map holds only keys being written", async () => {
    const turns = createKeyedTurns();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const first = turns("a", () => released);
    const second = turns("a", () => Promise.resolve());
    const other = turns("b", () => Promise.reject(new Error("full disk")));
    expect(turns.keys()).toBe(2);
    await other.catch(() => undefined);
    release();
    await Promise.all([first, second]);
    // Draining runs on the chain's own settled tail, one turn of the microtask queue later.
    await Promise.resolve();
    await Promise.resolve();
    expect(turns.keys()).toBe(0);
  });
});

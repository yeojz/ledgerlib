import { describe, expect, it } from "vitest";
import { blockingSleep } from "./blocking-sleep.js";

describe("blockingSleep", () => {
  it("blocks for the time asked without using the processor", () => {
    const started = performance.now();
    const before = process.cpuUsage();
    blockingSleep(200);
    const used = process.cpuUsage(before);
    expect(performance.now() - started).toBeGreaterThanOrEqual(195);
    // Spinning for 200 ms would use about 200,000 microseconds; a sleep uses next to none.
    expect(used.user + used.system).toBeLessThan(50_000);
  });
});

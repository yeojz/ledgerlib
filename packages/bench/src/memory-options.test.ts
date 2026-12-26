import { expect, it } from "vitest";
import { parseMemoryOptions } from "./memory-options.js";

it("memory options select stages, workload and measurement mode", () => {
  expect(
    parseMemoryOptions([
      "--sizes",
      "10,20",
      "--workload",
      "simple",
      "--stages",
      "parse,rows",
      "--mode",
      "peak",
    ]),
  ).toEqual({
    sizes: [10, 20],
    workload: "simple",
    stages: ["parse", "rows"],
    mode: "peak",
    samples: 3,
    commodities: 100,
    pattern: undefined,
    timeoutMs: 120_000,
  });
});

it("profile and snapshot modes reject unsupported stage combinations", () => {
  expect(() => parseMemoryOptions(["--mode", "profile", "--stages", "baseline,host"])).toThrow(
    "supports only parse, rows and register stages.",
  );
  expect(() => parseMemoryOptions(["--mode", "snapshot", "--stages", "parse,rows"])).toThrow(
    "requires exactly one stage.",
  );
});

it("memory options reject duplicate sizes that would overwrite artifacts", () => {
  expect(() => parseMemoryOptions(["--sizes", "10,10"])).toThrow(
    "--sizes cannot contain duplicate transaction counts.",
  );
});

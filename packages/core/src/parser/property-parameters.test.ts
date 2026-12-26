import { describe, expect, it } from "vitest";
import { propertyParameters, propertySeed } from "../../test-support/property-parameters.js";

describe("propertyParameters", () => {
  it("runs 500 journals from the fixed seed when LEDGERLIB_PROPERTY_RUNS is not set", () => {
    expect(propertyParameters({})).toEqual({ seed: propertySeed, numRuns: 500 });
  });

  it("reads a positive whole number from LEDGERLIB_PROPERTY_RUNS", () => {
    expect(propertyParameters({ LEDGERLIB_PROPERTY_RUNS: "20000" })).toEqual({
      seed: propertySeed,
      numRuns: 20_000,
    });
  });

  it.each(["0", "-5", "1e3", "0x10", " 50 ", "12.5", ""])(
    "refuses LEDGERLIB_PROPERTY_RUNS=%j",
    (runs) => {
      expect(() => propertyParameters({ LEDGERLIB_PROPERTY_RUNS: runs })).toThrow(
        "LEDGERLIB_PROPERTY_RUNS must be a positive whole number",
      );
    },
  );
});

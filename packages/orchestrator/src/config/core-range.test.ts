import { describe, expect, it } from "vitest";
import { coreRangeIssue } from "./core-range.js";

describe("the refusal of a plugin package by its range for the core", () => {
  it("names the package, its range and the host's version", () => {
    expect(coreRangeIssue("@example.com/payees", "^1.0.0", "0.3.0")).toBe(
      'The package "@example.com/payees" is made for @ledgerlib/core "^1.0.0", and this ledgerlib is 0.3.0, outside that range. Install a version of the package made for 0.3.0, or a ledgerlib its range includes.',
    );
  });

  it.each([
    ["^0.3.0", "0.3.1"],
    ["^0.3.0 || ^1.0.0", "1.2.0"],
    [">=0.3.0 <0.5.0", "0.4.9"],
    ["0.3.x", "0.3.7"],
    ["^0.3.0-rc.1", "0.3.0-rc.2"],
  ])("finds nothing against %j, which includes %s", (range, version) => {
    expect(coreRangeIssue("@example.com/payees", range, version)).toBeUndefined();
  });

  it.each([
    ["^0.3.0", "0.4.0"],
    ["~0.3.0", "0.3.0-rc.1"],
    // As npm decides, a prerelease is outside a range that names no prerelease of its version.
    ["^0.3.0", "0.4.0-rc.1"],
  ])("refuses %j, which excludes %s", (range, version) => {
    expect(coreRangeIssue("@example.com/payees", range, version)).toContain("outside that range");
  });

  it.each(["latest", "workspace:*", "file:../core"])(
    "refuses %j, which is not a range",
    (range) => {
      expect(coreRangeIssue("@example.com/payees", range, "0.3.0")).toBe(
        `The package "@example.com/payees" names @ledgerlib/core ${JSON.stringify(range)} in its peerDependencies, which is not a version range. Write a range such as "^0.3.0".`,
      );
    },
  );

  it("finds nothing against any range while the host runs from its sources, which have no version", () => {
    expect(coreRangeIssue("@example.com/payees", "^9.0.0", "source")).toBeUndefined();
  });
});

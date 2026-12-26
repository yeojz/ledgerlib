import { describe, expect, it } from "vitest";
import * as configCoverageModule from "./config-coverage.js";
import { configCoverage } from "./config-coverage.js";

describe("the config inputs", () => {
  it("give each input one config file, as ledgerlib lines, that both revisions read", () => {
    for (const input of configCoverage()) {
      expect(Object.keys(input).toSorted()).toEqual(["config", "files", "name"]);
      const lines = input.config.split("\n").filter((line) => line.trim() !== "");
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line).toMatch(/^(?:#ledgerlib |;)/u);
      }
    }
  });

  it("name no revision, so a run needs none of the history before its base", () => {
    expect(Object.keys(configCoverageModule).toSorted()).toEqual([
      "configCoverage",
      "configFileName",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { describeVersionMismatch, detectLedger, parseCommodityNames } from "./ledger-runner.js";
import type { CommandRunner } from "./ledger-runner.js";

function missingCommand(): CommandRunner {
  return () => {
    throw Object.assign(new Error("spawnSync ledger ENOENT"), { code: "ENOENT" });
  };
}

const deniedCommand: CommandRunner = () => {
  throw Object.assign(new Error("permission denied"), { code: "EACCES" });
};

const versionReport: CommandRunner = () =>
  "Ledger 3.4.1-20251025, the command-line accounting tool\n";

describe("detectLedger", () => {
  it("reports ledger absent only for a missing command", () => {
    expect(detectLedger(missingCommand())).toEqual({ status: "absent" });
  });

  it("rethrows any other runner error", () => {
    expect(() => detectLedger(deniedCommand)).toThrow("permission denied");
  });

  it("fails on version output it cannot read", () => {
    expect(() => detectLedger(() => "something else entirely\n")).toThrow("version");
  });

  it("reads the version token from the first line", () => {
    expect(detectLedger(versionReport)).toEqual({ status: "present", version: "3.4.1-20251025" });
  });
});

describe("describeVersionMismatch", () => {
  it("is silent when the versions match", () => {
    expect(describeVersionMismatch("3.4.1-20251025", "3.4.1-20251025")).toBeUndefined();
  });

  it("tells the reader to re-verify and update the recorded version", () => {
    const message = describeVersionMismatch("3.5.0", "3.4.1-20251025");
    expect(message).toContain("3.5.0");
    expect(message).toContain("3.4.1-20251025");
    expect(message).toContain("ledger-version.json");
  });
});

describe("parseCommodityNames", () => {
  it("keeps the empty line that stands for the null commodity", () => {
    expect(parseCommodityNames("\nEUR\nUSD\n")).toEqual(["", "EUR", "USD"]);
  });

  it("returns nothing for no output", () => {
    expect(parseCommodityNames("")).toEqual([]);
  });
});

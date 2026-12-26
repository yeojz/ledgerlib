import { describe, expect, it } from "vitest";
import { serverSettings } from "./server-settings.js";

describe("serverSettings", () => {
  it("fills in what the mcp section leaves out", () => {
    expect(serverSettings({})).toEqual({
      timeoutSeconds: 30,
      extensions: [".journal", ".ledger"],
    });
  });

  it("takes what the mcp section sets", () => {
    expect(serverSettings({ timeout: 60, extensions: [".dat"] })).toEqual({
      timeoutSeconds: 60,
      extensions: [".dat"],
    });
  });
});

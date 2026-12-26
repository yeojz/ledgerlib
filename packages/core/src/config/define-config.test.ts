import { describe, expect, it } from "vitest";
import { definePlugin } from "../plugin/define-plugin.js";
import { defineConfig } from "./define-config.js";

describe("defineConfig", () => {
  it("returns the configuration it is given", () => {
    const config = {
      plugins: [definePlugin({ name: "accounts" })],
      rules: { "core/unclaimed-directive": "error" },
    } as const;
    expect(defineConfig(config)).toBe(config);
  });
});

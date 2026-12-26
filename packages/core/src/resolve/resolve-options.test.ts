import { describe, expect, it } from "vitest";
import type { Frontmatter } from "../frontmatter/frontmatter.js";
import { resolveOptions } from "./resolve-options.js";

const frontmatter: Frontmatter = {
  plugins: { prices: { from: ["market"] }, rates: { rate: "front" } },
  rules: {},
};

describe("resolveOptions", () => {
  it("prefers the caller's options for the plugin, whole and unmerged", () => {
    expect(resolveOptions("prices", { prices: { other: 1 } }, frontmatter)).toEqual({
      source: "config",
      options: { other: 1 },
    });
  });

  it("falls back to the journal's frontmatter options for that plugin", () => {
    expect(resolveOptions("rates", { prices: { from: [] } }, frontmatter)).toEqual({
      source: "frontmatter",
      options: { rate: "front" },
    });
    expect(resolveOptions("prices", undefined, frontmatter)).toEqual({
      source: "frontmatter",
      options: { from: ["market"] },
    });
  });

  it("returns frozen empty options from no source when neither lists the plugin", () => {
    const resolved = resolveOptions("fees", { prices: {} }, frontmatter);
    expect(resolved).toEqual({ source: "none", options: {} });
    expect(Object.isFrozen(resolved.options)).toBe(true);
  });

  it("reads only own properties", () => {
    expect(resolveOptions("toString", {}, { plugins: {}, rules: {} }).source).toBe("none");
    const inherited = Object.create({ prices: { from: [] } }) as Record<
      string,
      Readonly<Record<string, unknown>>
    >;
    expect(resolveOptions("prices", inherited, { plugins: {}, rules: {} }).source).toBe("none");
  });
});

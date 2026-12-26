import { describe, expect, it } from "vitest";
import { definePlugin } from "./define-plugin.js";

const annotate = (): void => {};

describe("definePlugin", () => {
  it("fills omitted collections with empty values", () => {
    expect(definePlugin({ name: "accounts" })).toEqual({
      name: "accounts",
      requires: [],
      directives: {},
      rules: {},
      reports: {},
    });
  });

  it("keeps what the definition supplies", () => {
    const plugin = definePlugin({
      name: "balance",
      requires: ["accounts"],
      rules: { unbalanced: { description: "Transaction does not balance", severity: "error" } },
      annotate,
    });
    expect(plugin.requires).toEqual(["accounts"]);
    expect(plugin.rules["unbalanced"]?.severity).toBe("error");
    expect(plugin.annotate).toBe(annotate);
    expect(plugin.directives).toEqual({});
  });
});

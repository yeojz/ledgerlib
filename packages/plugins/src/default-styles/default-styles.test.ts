import type { CommodityStyle } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { withDefaultStyles } from "./default-styles.js";

const styles: ReadonlyMap<string, CommodityStyle> = new Map([
  [
    "ACME",
    {
      commodity: "ACME",
      placement: "suffix",
      spaced: true,
      decimalMark: ".",
      groupMark: null,
      precision: 0,
    },
  ],
]);

describe("withDefaultStyles", () => {
  it("adds a prefix, unspaced, ungrouped, precision-0 style for a commodity that has none", () => {
    const result = withDefaultStyles(styles, ["ACME", "GBP", ""], ".");
    expect(result.get("GBP")).toEqual({
      commodity: "GBP",
      placement: "prefix",
      spaced: false,
      decimalMark: ".",
      groupMark: null,
      precision: 0,
    });
    expect(result.get("ACME")).toBe(styles.get("ACME"));
    expect(result.has("")).toBe(false);
  });

  it("gives the default style the journal's decimal mark, so a residual shown to its places reads in it", () => {
    expect(withDefaultStyles(styles, ["GBP"], ",").get("GBP")).toEqual({
      commodity: "GBP",
      placement: "prefix",
      spaced: false,
      decimalMark: ",",
      groupMark: null,
      precision: 0,
    });
  });

  it("does not change the styles it is given", () => {
    withDefaultStyles(styles, ["GBP"], ".");
    expect(styles.has("GBP")).toBe(false);
  });
});

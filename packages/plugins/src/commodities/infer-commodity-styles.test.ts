import type { CommodityStyle, NumberMarks } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { addsNothing, inferCommodityStyles, mergeStyles } from "./infer-commodity-styles.js";

const ungrouped: NumberMarks = { decimalMark: ".", groupMark: null };
const grouped: NumberMarks = { decimalMark: ".", groupMark: "," };
const commaGrouped: NumberMarks = { decimalMark: ",", groupMark: "." };
const commaUngrouped: NumberMarks = { decimalMark: ",", groupMark: null };

type StyleOverrides = Partial<Omit<CommodityStyle, keyof NumberMarks>> & {
  readonly marks?: NumberMarks;
};

const style = ({ marks = ungrouped, ...overrides }: StyleOverrides): CommodityStyle => ({
  commodity: "EUR",
  placement: "suffix",
  spaced: true,
  precision: 2,
  ...overrides,
  ...marks,
});

describe("inferCommodityStyles", () => {
  it("takes the maximum precision across observations", () => {
    const styles = inferCommodityStyles([style({ precision: 0 }), style({ precision: 3 })]);
    expect(styles.get("EUR")?.precision).toBe(3);
  });

  it("takes the group mark when any observation used one", () => {
    const styles = inferCommodityStyles([style({ marks: ungrouped }), style({ marks: grouped })]);
    expect(styles.get("EUR")?.groupMark).toBe(",");
  });

  it("marks spaced when any observation had a space", () => {
    const styles = inferCommodityStyles([style({ spaced: false }), style({ spaced: true })]);
    expect(styles.get("EUR")?.spaced).toBe(true);
  });

  it("places the commodity after the number when any observation did", () => {
    const styles = inferCommodityStyles([
      style({ commodity: "$", placement: "prefix" }),
      style({ commodity: "$", placement: "suffix" }),
    ]);
    expect(styles.get("$")?.placement).toBe("suffix");
  });

  it("keeps the larger precision when it was observed first", () => {
    const styles = inferCommodityStyles([style({ precision: 3 }), style({ precision: 0 })]);
    expect(styles.get("EUR")?.precision).toBe(3);
  });

  it("keeps the group mark when it was observed first", () => {
    const styles = inferCommodityStyles([style({ marks: grouped }), style({ marks: ungrouped })]);
    expect(styles.get("EUR")?.groupMark).toBe(",");
  });

  it("keeps spaced when it was observed first", () => {
    const styles = inferCommodityStyles([style({ spaced: true }), style({ spaced: false })]);
    expect(styles.get("EUR")?.spaced).toBe(true);
  });

  it("keeps suffix placement when it was observed first", () => {
    const styles = inferCommodityStyles([
      style({ placement: "suffix" }),
      style({ placement: "prefix" }),
    ]);
    expect(styles.get("EUR")?.placement).toBe("suffix");
  });

  it("keeps the first observation's decimal mark, and takes a group mark only with it", () => {
    const styles = inferCommodityStyles([
      style({ marks: commaUngrouped }),
      style({ marks: grouped }),
    ]);
    expect(styles.get("EUR")).toMatchObject({ decimalMark: ",", groupMark: null });
    const later = inferCommodityStyles([
      style({ marks: commaUngrouped }),
      style({ marks: grouped }),
      style({ marks: commaGrouped }),
    ]);
    expect(later.get("EUR")).toMatchObject({ decimalMark: ",", groupMark: "." });
  });

  it("gives amounts without a commodity no style", () => {
    const styles = inferCommodityStyles([style({ commodity: "", marks: grouped, precision: 3 })]);
    expect(styles.size).toBe(0);
  });

  it("keeps one style per commodity", () => {
    const styles = inferCommodityStyles([
      style({ commodity: "EUR" }),
      style({ commodity: "USD", placement: "prefix", spaced: false }),
    ]);
    expect([...styles.keys()]).toEqual(["EUR", "USD"]);
    expect(styles.get("USD")?.placement).toBe("prefix");
  });
});

describe("addsNothing", () => {
  it("holds exactly when merging gives the merged style back, for every combination", () => {
    const flags = [false, true];
    const precisions = [0, 1, 2, 3];
    const styles: CommodityStyle[] = [];
    for (const placement of ["prefix", "suffix"] as const) {
      for (const spaced of flags) {
        for (const groupMark of [null, ","] as const) {
          for (const precision of precisions) {
            styles.push({
              commodity: "EUR",
              placement,
              spaced,
              decimalMark: ".",
              groupMark,
              precision,
            });
          }
        }
      }
    }
    for (const earlier of styles) {
      for (const later of styles) {
        const nothing = addsNothing(
          earlier,
          later.placement === "prefix",
          later.spaced,
          later.groupMark !== null,
          later.precision,
        );
        expect(nothing, JSON.stringify([earlier, later])).toBe(
          JSON.stringify(mergeStyles(earlier, later)) === JSON.stringify(earlier),
        );
      }
    }
  });
});

import type { Amount, CommodityStyle } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { inferCommodityStyles } from "../commodities/infer-commodity-styles.js";
import { renderBalance } from "./render.js";
import type { AccountBalance } from "./summarise.js";

const usdStyle: CommodityStyle = {
  commodity: "USD",
  placement: "suffix",
  spaced: true,
  decimalMark: ".",
  groupMark: null,
  precision: 2,
};
const dollarStyle: CommodityStyle = {
  commodity: "$",
  placement: "prefix",
  spaced: false,
  decimalMark: ".",
  groupMark: null,
  precision: 2,
};
const coinStyle: CommodityStyle = {
  commodity: "金貨",
  placement: "suffix",
  spaced: true,
  decimalMark: ".",
  groupMark: null,
  precision: 0,
};
const styles = inferCommodityStyles([usdStyle, dollarStyle, coinStyle]);

const usd = (quantity: bigint): Amount => ({ quantity, scale: 2, commodity: "USD" });
const dollars = (quantity: bigint): Amount => ({ quantity, scale: 2, commodity: "$" });

const line = (label: string, depth: number, amounts: readonly Amount[]): AccountBalance => ({
  account: label,
  label,
  depth,
  amounts,
});

describe("renderBalance", () => {
  it("prints nothing for an empty summary", () => {
    expect(renderBalance({ accounts: [], total: [] }, styles, ".")).toBe("");
  });

  it("right-aligns amounts to 20 columns, then two spaces, two per depth, and the label", () => {
    const summary = {
      accounts: [line("Assets", 0, [usd(150n)]), line("Cash", 1, [usd(150n)])],
      total: [],
    };
    expect(renderBalance(summary, styles, ".")).toBe(
      [
        "            1.50 USD  Assets",
        "            1.50 USD    Cash",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("prints the label on the last of several commodity lines", () => {
    const summary = {
      accounts: [line("Assets", 0, [dollars(-100n), usd(250n)]), line("Cash", 1, [usd(250n)])],
      total: [],
    };
    expect(renderBalance(summary, styles, ".")).toBe(
      [
        "              $-1.00",
        "            2.50 USD  Assets",
        "            2.50 USD    Cash",
        "--------------------",
        "                   0",
        "",
      ].join("\n"),
    );
  });

  it("prints 0 for a line without amounts", () => {
    const summary = {
      accounts: [line("Bank", 0, []), line("Cash", 0, [usd(100n)])],
      total: [usd(100n)],
    };
    expect(renderBalance(summary, styles, ".")).toBe(
      [
        "                   0  Bank",
        "            1.00 USD  Cash",
        "--------------------",
        "            1.00 USD",
        "",
      ].join("\n"),
    );
  });

  it("omits the separator and total for a single line", () => {
    const summary = { accounts: [line("Bank", 0, [usd(100n)])], total: [usd(100n)] };
    expect(renderBalance(summary, styles, ".")).toBe("            1.00 USD  Bank\n");
  });

  it("lets an amount wider than 20 columns push the label right", () => {
    const wide: Amount = { quantity: -100000000000000n, scale: 2, commodity: "USD" };
    const summary = {
      accounts: [line("Bank", 0, [wide]), line("Cash", 0, [usd(100n)])],
      total: [],
    };
    expect(renderBalance(summary, styles, ".").split("\n")[0]).toBe("-1000000000000.00 USD  Bank");
  });

  it("pads amounts by display columns, so a wide commodity takes two columns a character", () => {
    const coins: Amount = { quantity: 12n, scale: 0, commodity: "金貨" };
    const summary = {
      accounts: [line("Jar", 0, [coins]), line("Cash", 0, [usd(100n)])],
      total: [coins],
    };
    expect(renderBalance(summary, styles, ".")).toBe(
      [
        "             12 金貨  Jar",
        "            1.00 USD  Cash",
        "--------------------",
        "             12 金貨",
        "",
      ].join("\n"),
    );
  });
});

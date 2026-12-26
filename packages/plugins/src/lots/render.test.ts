import { describe, expect, it } from "vitest";
import { runLots } from "../../test-support/lots-run.js";
import { commodityStylesKey } from "../commodities/commodities.js";
import { realisedGainTotals, renderLots } from "./render.js";

async function render(source: string): Promise<string> {
  const run = await runLots(source);
  return renderLots(
    { lots: run.openLots, disposals: run.disposals },
    run.result.use(commodityStylesKey),
    ".",
  );
}

describe("renderLots", () => {
  it("says so when there is nothing to show", async () => {
    expect(await render("")).toBe(
      "Open lots\n  No open lots.\n\nDisposals\n  No disposals.\n\nRealised gain\n  No realised gain.\n",
    );
  });

  it("rounds only for display, to the precision of the commodity", async () => {
    const text = await render(
      "2024-01-10 Buy\n  Assets:Broker  3 ACME @@ USD 10.00\n  Assets:Cash  USD -10.00\n",
    );
    expect(text).toBe(
      [
        "Open lots",
        "Assets:Broker  ACME",
        "  Lot date       Quantity          Lot price     Cost basis Note",
        "  2024-01-10       3 ACME           USD 3.33      USD 10.00",
        "",
        "Disposals",
        "  No disposals.",
        "",
        "Realised gain",
        "  No realised gain.",
        "",
      ].join("\n"),
    );
  });

  it("shows unknown basis and proceeds as words and leaves such disposals out of the total", async () => {
    const text = await render(
      [
        "account Assets:Broker  ; booking: fifo",
        "2024-01-10 Move in",
        "  Assets:Broker  5 ACME",
        "  Assets:Other",
        "",
        "2024-02-10 Move out",
        "  Assets:Broker  -5 ACME",
        "  Assets:Other",
        "",
      ].join("\n"),
    );
    expect(text).toContain(
      "2024-02-10 Assets:Broker             -5 ACME 2024-01-10        unknown        unknown        unknown",
    );
    expect(text).toContain("  Left out: 1 disposal with an unknown gain.");
  });

  it("shows a missing lot price as none, a fixated one as fixated, and the note", async () => {
    const text = await render(
      [
        "account Assets:Broker  ; booking: fifo",
        "2024-01-10 Move in",
        "  Assets:Broker  5 ACME",
        "  Assets:Other",
        "",
        "2024-01-11 Buy",
        "  Assets:Broker  2 ACME {=USD 12.50} (fixated lot)",
        "  Assets:Cash  USD -25.00",
        "",
      ].join("\n"),
    );
    expect(text).toContain("  2024-01-10       5 ACME               none        unknown");
    expect(text).toContain(
      "  2024-01-11       2 ACME  USD 12.50 fixated      USD 25.00 fixated lot",
    );
  });

  it("shows a commodity with no posted style as prefix with no decimals", async () => {
    const text = await render(
      "2024-01-10 Buy\n  Assets:Broker  2 ACME @ EUR 7.50\n  Assets:Cash\n",
    );
    expect(text).toContain("EUR8");
    expect(text).toContain("EUR15");
  });

  it("shows a short lot with a negative cost basis", async () => {
    const text = await render(
      "2024-01-10 Short\n  Assets:Broker  -2 ACME @ USD 20.00\n  Assets:Cash  USD 40.00\n",
    );
    expect(text).toContain("  2024-01-10      -2 ACME          USD 20.00     USD -40.00");
  });
});

describe("realisedGainTotals", () => {
  it("sums known gains per commodity in code-point order", async () => {
    const run = await runLots(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  10 ACME @ USD 20.00",
        "  Assets:Broker  10 BOLT @ EUR 5.00",
        "  Assets:Cash",
        "",
        "2024-02-10 Sell",
        "  Assets:Broker  -5 ACME @ USD 30.00",
        "  Assets:Broker  -5 BOLT @ EUR 6.00",
        "  Assets:Broker  -5 ACME @ USD 25.00",
        "  Assets:Cash",
        "",
      ].join("\n"),
    );
    const totals = realisedGainTotals(run.disposals).map(
      (total) => `${total.commodity} ${total.quantity.numerator}/${total.quantity.denominator}`,
    );
    expect(totals).toEqual(["EUR 5/1", "USD 75/1"]);
  });
});

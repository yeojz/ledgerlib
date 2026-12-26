import { createHost, definePlugin, parse } from "@ledgerlib/core";
import type { CommodityStyle, Plugin } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { instrumentsPlugin } from "../instruments/instruments.js";
import { lotsPlugin } from "../lots/lots.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { commodityStylesKey } from "./commodities.js";

// Four decimal places differ from every amount the journals below write, so
// output in that precision can only come from the provided styles.
function fourPlaces(commodity: string): CommodityStyle {
  return {
    commodity,
    placement: "prefix",
    spaced: true,
    decimalMark: ".",
    groupMark: ",",
    precision: 4,
  };
}

function stylesProvider(commodity: string): Plugin {
  return definePlugin({
    name: "commodities",
    annotate: ({ provide }) => {
      provide(commodityStylesKey, new Map([[commodity, fourPlaces(commodity)]]));
    },
  });
}

async function runWith(commodity: string, plugins: readonly Plugin[], source: string) {
  const host = createHost({ plugins: [stylesProvider(commodity), ...plugins] });
  return host.run(journalSetOf(parse(source)));
}

const rent = "2024-01-01 Rent\n  Expenses:Rent  USD 10\n  Assets:Bank:Checking\n";

const reportPlugins = [
  balancingPlugin,
  accountsPlugin,
  unresolvedJournalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
];

describe("plugins that print amounts read the commodity styles service", () => {
  it("balancing words an unbalanced transaction in the provided style", async () => {
    const result = await runWith(
      "USD",
      [balancingPlugin],
      "2024-01-01 Rent\n  Expenses:Rent  USD 10\n  Assets:Bank:Checking  USD -7\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by USD 3.0000.");
  });

  it("the balance report prints in the provided style", async () => {
    const result = await runWith("USD", [...reportPlugins, balancePlugin], rent);
    expect(result.report("balance", []).text).toContain("USD 10.0000");
  });

  it("the register report prints in the provided style", async () => {
    const result = await runWith("USD", [...reportPlugins, uuidPlugin, registerPlugin], rent);
    expect(result.report("register", []).text).toContain("USD 10.0000");
  });

  it("the lots report prints in the provided style", async () => {
    const result = await runWith(
      "USD",
      [accountsPlugin, balancingPlugin, lotsPlugin],
      "2024-01-10 Buy\n  Assets:Broker  2 ACME {USD 30}\n  Assets:Bank:Checking\n",
    );
    expect(result.report("lots", []).text).toContain("USD 60.0000");
  });

  it("the instruments report prints in the provided style", async () => {
    const result = await runWith(
      "SGD",
      [accountsPlugin, balancingPlugin, pricesPlugin, tagsPlugin, lotsPlugin, instrumentsPlugin],
      [
        "account Assets:Deposits:Term",
        "  ; instrument: deposit",
        "  ; maturity: 2026-07-15",
        "  ; rate: 3.5%",
        "  ; day-count: act/365",
        "  ; compounding: simple",
        "  ; payout: maturity",
        "",
        "2026-01-15 Place a deposit",
        "  Assets:Deposits:Term  SGD 10,000",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(result.report("instruments", ["--now", "2026-04-15"]).text).toContain("SGD 10,000.0000");
  });
});

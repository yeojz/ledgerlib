import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { balancePlugin } from "./balance.js";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
});

async function balanceOf(lines: readonly string[], args: readonly string[]): Promise<string> {
  const parsed = parse(lines.map((line) => `${line}\n`).join(""));
  return (await host.run(journalSetOf(parsed))).report("balance", args).text;
}

const asText = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

const sales = [
  "2024-01-01 Buy",
  "  Assets:Brokerage  10 ACME @ USD 20.00",
  "  Assets:Cash  USD -200.00",
  "",
  "2024-01-02 Buy",
  "  Assets:Brokerage  10 ACME @@ USD 300.00",
  "  Assets:Cash",
  "",
  "2024-02-01 Sell",
  "  Assets:Brokerage  -5 ACME @ USD 40.00",
  "  Assets:Cash  USD 200.00",
  "",
  "2024-02-02 Sell",
  "  Assets:Brokerage  -5 ACME {USD 20.00} @ USD 40.00",
  "  Assets:Cash  USD 200.00",
  "  Income:Gains  USD -100.00",
  "",
  "2024-02-10 Sell",
  "  Assets:Brokerage  -2 ACME {USD 30.00} [2024-02-10] @ USD 40.00",
  "  Assets:Cash  USD 80.00",
  "  Income:Gains",
];

// Expected output is that of `ledger bal -B` 3.4.1 on the same journal.
describe("balance with --basis", () => {
  it("reports what each posting weighs: its cost, or its lot price when that is in the cost's commodity", async () => {
    expect(await balanceOf(sales, ["-B"])).toBe(
      asText([
        "          USD 120.00  Assets",
        "          USD 140.00    Brokerage",
        "          USD -20.00    Cash",
        "         USD -120.00  Income:Gains",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("reads --basis as -B", async () => {
    expect(await balanceOf(sales, ["--basis"])).toBe(await balanceOf(sales, ["-B"]));
  });

  it("shows a commodity seen only in a cost with the default style", async () => {
    expect(
      await balanceOf(
        ["2024-01-01 Buy", "  Assets:Brokerage  10 ACME @ SGD 30.00", "  Assets:Cash"],
        ["-B"],
      ),
    ).toBe(
      asText([
        "                   0  Assets",
        "              SGD300    Brokerage",
        "             SGD-300    Cash",
        "--------------------",
        "                   0",
      ]),
    );
  });
});

describe("balance with --basis and a valuation", () => {
  const euros = [
    "P 2024-01-15 EUR USD 1.10",
    "P 2024-03-01 EUR USD 1.20",
    "",
    "2024-01-01 Buy",
    "  Assets:Brokerage  10 ACME @ EUR 10.00",
    "  Assets:Cash  EUR -100.00",
    "",
    "2024-02-01 Buy",
    "  Assets:Brokerage  10 ACME @ EUR 20.00",
    "  Assets:Cash  EUR -200.00",
  ];

  it("converts the weights into the exchange commodity", async () => {
    expect(await balanceOf(euros, ["-B", "-X", "USD", "--now", "2025-01-01"])).toBe(
      asText([
        "                   0  Assets",
        "              USD360    Brokerage",
        "             USD-360    Cash",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("ignores a fixed price, which belongs to the amount and not to its weight", async () => {
    const fixated = [
      "P 2024-06-01 USD SGD 1.40",
      "",
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=SGD 30.00} @ USD 20.00",
      "  Assets:Cash  USD -200.00",
    ];
    expect(await balanceOf(fixated, ["-B", "-X", "SGD", "--now", "2025-01-01"])).toBe(
      asText([
        "                   0  Assets",
        "              SGD280    Brokerage",
        "             SGD-280    Cash",
        "--------------------",
        "                   0",
      ]),
    );
  });
});

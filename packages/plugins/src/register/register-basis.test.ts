import { createHost, parse } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "./register.js";

const host = createHost({
  plugins: [
    commoditiesPlugin,
    balancingPlugin,
    accountsPlugin,
    unresolvedJournalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    uuidPlugin,
    registerPlugin,
  ],
});

function registerOf(lines: readonly string[], args: readonly string[]): Promise<string> {
  const parsed = parse(lines.map((line) => `${line}\n`).join(""));
  return host.run(journalSetOf(parsed)).then((result) => result.report("register", args).text);
}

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

// Expected text is the output of `ledger reg -y %Y-%m-%d -B` 3.4.1 on the same journal.
describe("register with --basis", () => {
  it("lists each posting's weight and the running total of weights", async () => {
    expect(await registerOf(sales, ["-B", "--", "Brokerage"])).toBe(
      [
        "2024-01-01 Buy                  Assets:Brokerage         USD 200.00   USD 200.00",
        "2024-01-02 Buy                  Assets:Brokerage         USD 300.00   USD 500.00",
        "2024-02-01 Sell                 Assets:Brokerage        USD -200.00   USD 300.00",
        "2024-02-02 Sell                 Assets:Brokerage        USD -100.00   USD 200.00",
        "2024-02-10 Sell                 Assets:Brokerage         USD -60.00   USD 140.00",
        "",
      ].join("\n"),
    );
  });

  it("shows a commodity seen only in a cost with the default style", async () => {
    expect(
      await registerOf(
        ["2024-01-01 Buy", "  Assets:Brokerage  10 ACME @ SGD 30.00", "  Assets:Cash"],
        ["--basis"],
      ),
    ).toBe(
      [
        "2024-01-01 Buy                  Assets:Brokerage             SGD300       SGD300",
        "                                Assets:Cash                 SGD-300            0",
        "",
      ].join("\n"),
    );
  });

  it("converts the weights into the exchange commodity at each row's date", async () => {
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
    expect(
      await registerOf(euros, ["-B", "-X", "USD", "--now", "2024-12-31", "--", "Brokerage"]),
    ).toBe(
      [
        "2024-01-01 Buy                  Assets:Brokerage         EUR 100.00   EUR 100.00",
        "2024-02-01 Buy                  Assets:Brokerage             USD220       USD330",
        "",
      ].join("\n"),
    );
  });
});

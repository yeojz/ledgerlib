import { createHost, parse } from "@ledgerlib/core";
import type { Plugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { tagsPlugin } from "../tags/tags.js";
import { ReportArgsError } from "../report-args/report-args-error.js";
import {
  journalReferencesTestPlugin,
  unresolvedJournalReferencesPlugin,
} from "../../test-support/journal-references.js";
import { balancePlugin } from "./balance.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

function hostWith(journalReferences: Plugin) {
  return createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferences,
      pricesPlugin,
      tagsPlugin,
      balancePlugin,
    ],
  });
}

async function balanceOf(
  sources: Readonly<Record<string, string>>,
  args: readonly string[],
  journalReferences: Plugin = unresolvedJournalReferencesPlugin,
): Promise<string> {
  const names = Object.keys(sources);
  const set = journalSetOf(
    new Map(names.map((name) => [name, parse(sources[name] ?? "")])),
    names[0] ?? "",
  );
  return (await hostWith(journalReferences).run(set)).report("balance", args).text;
}

const asText = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

const holdings = [
  "2024-01-01 Opening",
  "  Assets:Brokerage  10 ACME",
  "  Assets:Bank:Checking  $1,000.00",
  "  Equity:Opening",
  "",
  "2024-02-01 Opening euro",
  "  Assets:Bank:Euro  100.00 EUR",
  "  Equity:Opening",
  "",
  "P 2024-01-15 ACME $20.00",
  "P 2024-03-01 ACME $25.00",
  "P 2024/03/01 12:00:00 EUR $1.10",
];
const holdingsSource = asText(holdings);

const roundingSource = (postings: readonly string[]): string =>
  asText(["P 2024-01-01 ACME $0.40", "", "2024-01-02 Opening", ...postings, "  Equity:Opening"]);

// Each expected output is the byte-for-byte output of `ledger --now DATE bal ...` 3.4.1 on the same journal.
describe("balance at market value", () => {
  it("values every account's own totals at the commodities' latest prices with -V", async () => {
    expect(await balanceOf({ main: holdingsSource }, ["-V", "--now", "2025-01-01"])).toBe(
      asText([
        "           $1,360.00  Assets",
        "           $1,110.00    Bank",
        "           $1,000.00      Checking",
        "             $110.00      Euro",
        "             $250.00    Brokerage",
        "          $-1,360.00  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("converts everything into the exchange commodity with --exchange", async () => {
    expect(
      await balanceOf({ main: holdingsSource }, ["--exchange", "EUR", "--now", "2025-01-01"]),
    ).toBe(
      asText([
        "         1236.36 EUR  Assets",
        "         1009.09 EUR    Bank",
        "          909.09 EUR      Checking",
        "          100.00 EUR      Euro",
        "          227.27 EUR    Brokerage",
        "        -1236.36 EUR  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("values at --now, leaving a commodity with no price yet as it is", async () => {
    expect(await balanceOf({ main: holdingsSource }, ["--market", "--now", "2024-02-01"])).toBe(
      asText([
        "           $1,200.00",
        "          100.00 EUR  Assets",
        "           $1,000.00",
        "          100.00 EUR    Bank",
        "           $1,000.00      Checking",
        "          100.00 EUR      Euro",
        "             $200.00    Brokerage",
        "          $-1,200.00",
        "         -100.00 EUR  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("hides an account whose value is zero with nothing shown beneath it", async () => {
    const source = asText([
      "2024-01-01 Opening",
      "  Assets:Brokerage  10 ACME",
      "  Assets:Bank:Checking  $1,000.00",
      "  Equity:Opening",
      "",
      "P 2024-01-15 ACME $0",
    ]);
    expect(await balanceOf({ main: source }, ["-V", "--now", "2025-01-01"])).toBe(
      asText([
        "           $1,000.00  Assets:Bank:Checking",
        "          $-1,000.00  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  describe("a parent whose children each round to zero", () => {
    const valueAt = ["-V", "--now", "2025-01-01"];

    it("keeps the parent when its own value does not round to zero", async () => {
      expect(
        await balanceOf(
          { main: roundingSource(["  Assets:A  1 ACME", "  Assets:B  1 ACME"]) },
          valueAt,
        ),
      ).toBe(
        asText([
          "                  $1  Assets",
          "                 $-1  Equity:Opening",
          "--------------------",
          "                   0",
        ]),
      );
    });

    it("names the deepest parent that keeps a value, below parents that collapse into it", async () => {
      expect(
        await balanceOf(
          { main: roundingSource(["  Assets:X:A  1 ACME", "  Assets:X:B  1 ACME"]) },
          valueAt,
        ),
      ).toBe(
        asText([
          "                  $1  Assets:X",
          "                 $-1  Equity:Opening",
          "--------------------",
          "                   0",
        ]),
      );
    });

    it("still collapses a parent into its one shown child, as ledger does", async () => {
      expect(
        await balanceOf(
          { main: roundingSource(["  Assets:A  3 ACME", "  Assets:B  1 ACME"]) },
          valueAt,
        ),
      ).toBe(
        asText([
          "                  $1  Assets:A",
          "                 $-2  Equity:Opening",
          "--------------------",
          "                   0",
        ]),
      );
    });
  });

  it("prints a commodity seen only in prices without a space or group marks", async () => {
    const source = asText([
      "2024-01-01 Opening",
      "  Assets:Brokerage  10 ACME",
      "  Equity:Opening",
      "",
      "P 2024-01-15 ACME $20.00",
    ]);
    expect(await balanceOf({ main: source }, ["-V", "--now", "2025-01-01"])).toBe(
      asText([
        "                $200  Assets:Brokerage",
        "               $-200  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("leaves a commodity with no price as it is", async () => {
    const source = asText([
      "2024-01-01 Opening",
      "  Assets:Brokerage  10 ACME",
      "  Equity:Opening",
    ]);
    expect(await balanceOf({ main: source }, ["-V", "--now", "2025-01-01"])).toBe(
      asText([
        "             10 ACME  Assets:Brokerage",
        "            -10 ACME  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("reads prices from a price journal named in the frontmatter", async () => {
    const main = asText([
      '#ledgerlib option prices from ["market"]',
      "2024-01-01 Opening",
      "  Assets:Brokerage  10 ACME",
      "  Equity:Opening",
    ]);
    const market = asText(["P 2024-01-15 ACME $20.00"]);
    expect(await balanceOf({ main, market }, ["-V", "--now", "2025-01-01"])).toBe(
      asText([
        "                $200  Assets:Brokerage",
        "               $-200  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("values resolved journal postings as children of their local account", async () => {
    const source = asText([
      "2024-01-05 Contribution",
      "  Assets:Shared:Household  10 ACME",
      "    ; link: contribution",
      "  Assets:Brokerage  -4 ACME",
      "  Equity:Opening  -6 ACME",
      "",
      "P 2024-01-15 ACME $20.00",
    ]);
    const remoteAccounts = new Map([["contribution", "Equity:Contributions:Personal"]]);
    expect(
      await balanceOf(
        { main: source },
        ["-V", "--now", "2025-01-01"],
        journalReferencesTestPlugin(remoteAccounts),
      ),
    ).toBe(
      asText([
        "                $120  Assets",
        "                $-80    Brokerage",
        "                $200    Shared:Household:@:Equity:Contributions:Personal",
        "               $-120  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("rejects -V without --now", async () => {
    await expect(balanceOf({ main: holdingsSource }, ["-V"])).rejects.toThrow(ReportArgsError);
  });
});

const valuedArgs = (...flags: readonly string[]): readonly string[] => [
  ...flags,
  "--now",
  "2025-01-01",
];

// Each expected output is that of `ledger --now 2025-01-01 bal ...` 3.4.1 on the same journal.
describe("balance at market value with fixated prices", () => {
  const prices = ["", "P 2024-06-01 USD SGD 1.40", "P 2024-06-01 ACME USD 25.00"];
  const buyOf = (acme: string): string =>
    asText([
      "2024-01-01 Buy",
      `  Assets:Brokerage  ${acme}`,
      "  Assets:Cash  USD -200.00",
      ...prices,
    ]);
  const fixated = buyOf("10 ACME {=SGD 30.00} @ USD 20.00");

  it("values a fixed security at its fixed price with -V, in the fixed price's own commodity", async () => {
    expect(await balanceOf({ main: fixated }, valuedArgs("-V"))).toBe(
      asText([
        "              SGD300",
        "         USD -200.00  Assets",
        "              SGD300    Brokerage",
        "         USD -200.00    Cash",
        "--------------------",
        "              SGD300",
        "         USD -200.00",
      ]),
    );
  });

  it("values it the same under -X, converting everything else", async () => {
    expect(await balanceOf({ main: fixated }, valuedArgs("-X", "SGD"))).toBe(
      asText([
        "               SGD20  Assets",
        "              SGD300    Brokerage",
        "             SGD-280    Cash",
        "--------------------",
        "               SGD20",
      ]),
    );
  });

  it("values the same amount at market when it is not fixated", async () => {
    const plain = buyOf("10 ACME @ USD 20.00");
    expect(await balanceOf({ main: plain }, valuedArgs("-X", "SGD"))).toBe(
      asText([
        "               SGD70  Assets",
        "              SGD350    Brokerage",
        "             SGD-280    Cash",
        "--------------------",
        "               SGD70",
      ]),
    );
    expect(await balanceOf({ main: plain }, valuedArgs("-V"))).toBe(
      asText([
        "           USD 50.00  Assets",
        "          USD 250.00    Brokerage",
        "         USD -200.00    Cash",
        "--------------------",
        "           USD 50.00",
      ]),
    );
  });

  it("values a fixed currency leg at its fixed rate whatever the rate has moved to", async () => {
    const source = asText([
      "2024-01-01 Opening",
      "  Assets:Cash:USD  USD 200.00 {=SGD 1.30}",
      "  Equity:Opening  SGD -260.00",
      "",
      "P 2024-06-01 USD SGD 1.40",
    ]);
    expect(await balanceOf({ main: source }, valuedArgs("-X", "SGD"))).toBe(
      asText([
        "          SGD 260.00  Assets:Cash:USD",
        "         SGD -260.00  Equity:Opening",
        "--------------------",
        "                   0",
      ]),
    );
  });

  it("leaves a value fixed in USD as USD even when asked for SGD", async () => {
    const source = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00}",
      "  Equity:Opening  USD -200.00",
      "",
      "P 2024-06-01 USD SGD 1.40",
    ]);
    expect((await balanceOf({ main: source }, valuedArgs("-X", "SGD"))).split("\n")[0]).toBe(
      "          USD 200.00  Assets:Brokerage",
    );
  });

  it("keeps the fixated part of a commodity apart from the rest when valuing", async () => {
    const source = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00}",
      "  Equity:Opening  USD -200.00",
      "2024-01-02 Buy",
      "  Assets:Brokerage  2 ACME",
      "  Equity:Opening  USD -50.00",
      "P 2024-06-01 ACME USD 30.00",
    ]);
    expect(await balanceOf({ main: source }, valuedArgs("-V"))).toBe(
      asText([
        "          USD 260.00  Assets:Brokerage",
        "         USD -250.00  Equity:Opening",
        "--------------------",
        "           USD 10.00",
      ]),
    );
  });

  it("shows one merged amount per commodity when not valuing", async () => {
    const source = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00}",
      "  Equity:Opening  USD -200.00",
      "2024-01-02 Buy",
      "  Assets:Brokerage  2 ACME",
      "  Equity:Opening  USD -50.00",
    ]);
    expect(await balanceOf({ main: source }, [])).toBe(
      asText([
        "             12 ACME  Assets:Brokerage",
        "         USD -250.00  Equity:Opening",
        "--------------------",
        "             12 ACME",
        "         USD -250.00",
      ]),
    );
  });

  it("values each posting at its own fixation through buys and sales", async () => {
    const source = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00} @ USD 20.00",
      "  Assets:Cash  USD -200.00",
      "2024-01-02 Buy",
      "  Assets:Brokerage  5 ACME @ USD 21.00",
      "  Assets:Cash  USD -105.00",
      "2024-01-03 Sell",
      "  Assets:Brokerage  -3 ACME @ USD 22.00",
      "  Assets:Cash  USD 66.00",
      "P 2024-06-01 ACME USD 30.00",
    ]);
    expect(await balanceOf({ main: source }, valuedArgs("-V"))).toBe(
      asText([
        "           USD 21.00  Assets",
        "          USD 260.00    Brokerage",
        "         USD -239.00    Cash",
        "--------------------",
        "           USD 21.00",
      ]),
    );
  });

  it("values a total price fixed per unit exactly", async () => {
    const source = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  3 ACME @@ =USD 100.00",
      "  Assets:Cash  USD -100.00",
      "P 2024-06-01 ACME USD 30.00",
    ]);
    expect(await balanceOf({ main: source }, valuedArgs("-V"))).toBe(
      asText([
        "                   0  Assets",
        "          USD 100.00    Brokerage",
        "         USD -100.00    Cash",
        "--------------------",
        "                   0",
      ]),
    );
  });
});

// Expected output is that of `ledger --now 2025-01-01 bal -V` 3.4.1 on the same journal.
describe("balance at market value with fixated and unfixed amounts of one commodity", () => {
  it("values the fixated part at its fixed price and the rest at market", async () => {
    const mixed = asText([
      "2024-01-01 Buy",
      "  Assets:Brokerage  10 ACME {=USD 20.00} @ USD 20.00",
      "  Assets:Cash  USD -200.00",
      "",
      "2024-01-02 Buy",
      "  Assets:Brokerage  5 ACME @ USD 21.00",
      "  Assets:Cash  USD -105.00",
      "",
      "2024-01-03 Sell",
      "  Assets:Brokerage  -3 ACME @ USD 22.00",
      "  Assets:Cash  USD 66.00",
      "",
      "P 2024-06-01 ACME USD 30.00",
    ]);
    expect(await balanceOf({ main: mixed }, valuedArgs("-V"))).toBe(
      asText([
        "           USD 21.00  Assets",
        "          USD 260.00    Brokerage",
        "         USD -239.00    Cash",
        "--------------------",
        "           USD 21.00",
      ]),
    );
  });
});

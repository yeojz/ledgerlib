import { createHost, parse } from "@ledgerlib/core";
import type { ParseResult } from "@ledgerlib/core";
import { tagsPlugin } from "../tags/tags.js";
import { uuidPlugin } from "../uuid/uuid.js";
import { describe, expect, it } from "vitest";
import { journalReferencesTestPlugin } from "../../test-support/journal-references.js";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancePlugin } from "../balance/balance.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { pricesPlugin } from "../prices/prices.js";
import { registerPlugin } from "../register/register.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

const remoteAccounts = new Map([
  ["from-personal", "Equity:Personal"],
  ["from-household", "Equity:Household"],
]);

function journalLinking(link: string, amount: string): ParseResult {
  return parse(
    [
      "2024-01-05 Contribution",
      `  Assets:Shared:Household  ${amount}`,
      `    ; link: ${link}`,
      "  Equity:Opening",
      "",
    ].join("\n"),
  );
}

async function reportsFocusedOn(focus: "personal" | "household"): Promise<{
  readonly balance: string;
  readonly register: string;
}> {
  const result = await createHost({
    plugins: [
      commoditiesPlugin,
      balancingPlugin,
      accountsPlugin,
      journalReferencesTestPlugin(remoteAccounts),
      pricesPlugin,
      balancePlugin,
      tagsPlugin,
      uuidPlugin,
      registerPlugin,
    ],
  }).run(
    journalSetOf(
      new Map([
        ["personal", journalLinking("from-personal", "100 SGD")],
        ["household", journalLinking("from-household", "70 SGD")],
      ]),
      focus,
    ),
  );
  return {
    balance: result.report("balance", []).text,
    register: result.report("register", []).text,
  };
}

describe("the reports of a journal set", () => {
  it("resolve the postings of the focus journal with the service of the focus journal", async () => {
    const { balance, register } = await reportsFocusedOn("personal");
    expect(balance).toContain("100 SGD  Assets:Shared:Household:@:Equity:Personal\n");
    expect(register).toContain("As:Sh:Ho:@:Eq:Personal");
  });

  it("follow the focus when it is another journal of the set", async () => {
    const { balance, register } = await reportsFocusedOn("household");
    expect(balance).toContain("70 SGD  Assets:Shared:Household:@:Equity:Household\n");
    expect(register).toContain("..:@:Equity:Household");
  });
});

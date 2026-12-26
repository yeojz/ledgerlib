import type { Amount, Config, PostingView, RunResult } from "@ledgerlib/core";
import { createHost, journalTablesKey, parse, periodicTransactionsOf } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { balancedAmountsKey, balancingPlugin, filledAmountsKey } from "./balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

type Outcome = {
  readonly source: string;
  readonly result: RunResult;
  readonly postings: readonly PostingView[];
};

async function run(source: string, rules: Config["rules"] = {}): Promise<Outcome> {
  const parsed = parse(source);
  const result = await createHost({
    plugins: [commoditiesPlugin, balancingPlugin],
    rules,
  }).run(journalSetOf(parsed));
  const postings = parsed.tables.transactions.flatMap((transaction) => transaction.postings);
  return { source, result, postings };
}

function amountsOfPosting(outcome: Outcome, index: number): readonly Amount[] {
  const posting = outcome.postings[index];
  if (posting === undefined) {
    throw new Error(`no posting at ${index}`);
  }
  return outcome.result.use(balancedAmountsKey).amountsOf(posting);
}

const usd = (quantity: bigint, scale: number): Amount => ({
  quantity,
  scale,
  commodity: "USD",
});
const eur = (quantity: bigint, scale: number): Amount => ({
  quantity,
  scale,
  commodity: "EUR",
});

describe("balancingPlugin identity", () => {
  it("is named balancing and requires commodities", () => {
    expect(balancingPlugin.name).toBe("balancing");
    expect(balancingPlugin.requires).toEqual(["commodities"]);
  });
});

describe("balancingPlugin fill", () => {
  it("reports no diagnostics for a written two-posting transaction", async () => {
    const outcome = await run("2024-01-01 Rent\n  Expenses:Rent  10 USD\n  Assets:Bank  -10 USD\n");
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 0)).toEqual([usd(10n, 0)]);
    expect(amountsOfPosting(outcome, 1)).toEqual([usd(-10n, 0)]);
  });

  it("fills the elided posting with the negated sum", async () => {
    const outcome = await run("2024-01-01 Rent\n  Expenses:Rent  10 USD\n  Assets:Bank\n");
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 1)).toEqual([usd(-10n, 0)]);
    const elided = outcome.postings[1];
    if (elided === undefined) {
      throw new Error("missing posting");
    }
    expect(outcome.result.annotation(elided, filledAmountsKey)).toEqual([usd(-10n, 0)]);
  });

  it("fills one amount per commodity in first-appearance order", async () => {
    const outcome = await run(
      "2024-01-01 Exchange\n  Assets:Dollar  10 USD\n  Assets:Euro  5 EUR\n  Assets:Euro  3 EUR\n  Equity:Opening\n",
    );
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 3)).toEqual([usd(-10n, 0), eur(-8n, 0)]);
  });

  it("keeps the largest scale among the amounts of a commodity", async () => {
    const outcome = await run(
      "2024-01-01 Rent\n  Expenses:Rent  10.5 USD\n  Expenses:Fees  0.25 USD\n  Assets:Bank\n",
    );
    expect(amountsOfPosting(outcome, 2)).toEqual([usd(-1075n, 2)]);
  });

  it("returns the written amount for a written posting", async () => {
    const outcome = await run("2024-01-01 Rent\n  Expenses:Rent  10.50 USD\n  Assets:Bank\n");
    expect(amountsOfPosting(outcome, 0)).toEqual([usd(1050n, 2)]);
  });

  it("returns an empty list when the other amounts already sum to zero", async () => {
    const outcome = await run(
      "2024-01-01 Round trip\n  Assets:A  10 USD\n  Assets:B  -10 USD\n  Equity:Fill\n",
    );
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 2)).toEqual([]);
  });

  it("returns an empty list for a lone elided posting", async () => {
    const outcome = await run("2024-01-01 Note\n    Assets:A\n");
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 0)).toEqual([]);
  });

  it("treats amounts of different scale as equal when they cancel", async () => {
    const written = await run("2024-01-01 Scale\n  Assets:A  1.0 USD\n  Assets:B  -1.00 USD\n");
    expect(written.result.diagnostics).toEqual([]);
    const elided = await run(
      "2024-01-01 Scale\n  Assets:A  1.0 USD\n  Assets:B  -1.00 USD\n  Equity:Fill\n",
    );
    expect(amountsOfPosting(elided, 2)).toEqual([]);
  });
});

describe("balancing/multiple-elided", () => {
  const source = "2024-01-01 Split\n  Assets:A  10 USD\n  Assets:B\n  Assets:C\n";

  it("reports once, at the second elided posting", async () => {
    const { result } = await run(source);
    expect(result.diagnostics).toHaveLength(1);
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe("balancing/multiple-elided");
    expect(diagnostic?.severity).toBe("error");
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end).trimEnd()).toBe("  Assets:C");
    expect(diagnostic?.message).toContain("This posting and an earlier one");
  });

  it("fills nothing for that transaction", async () => {
    const outcome = await run(source);
    expect(amountsOfPosting(outcome, 1)).toEqual([]);
    expect(amountsOfPosting(outcome, 2)).toEqual([]);
  });

  it("reports only multiple-elided beside zero amounts in two commodities", async () => {
    const outcome = await run(
      "2024-01-01 Split\n  Assets:USD  0 USD\n  Assets:EUR  0 EUR\n  Assets:A\n  Assets:B\n",
    );

    expect(outcome.result.diagnostics.map(({ code }) => code)).toEqual([
      "balancing/multiple-elided",
    ]);
    expect(amountsOfPosting(outcome, 2)).toEqual([]);
    expect(amountsOfPosting(outcome, 3)).toEqual([]);
  });

  it("reports multiple-elided before a lot-price error and fills neither posting", async () => {
    const lotSource =
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME {USD 20.00}\n  Assets:Cash\n  Assets:Fees\n";
    const outcome = await run(lotSource);

    expect(outcome.result.diagnostics.map(({ code }) => code)).toEqual([
      "balancing/multiple-elided",
      "balancing/elided-against-lot-price",
    ]);
    expect(
      outcome.result.diagnostics.map(({ span }) => lotSource.slice(span.start, span.end).trimEnd()),
    ).toEqual(["  Assets:Fees", "  Assets:Cash"]);
    expect(amountsOfPosting(outcome, 1)).toEqual([]);
    expect(amountsOfPosting(outcome, 2)).toEqual([]);
  });
});

// Measured on ledger 3.4.1: a remainder of exactly two commodities, one positive and
// one negative, is read by ledger as a cost between them, so the transaction balances there.
describe("balancing/implied-cost", () => {
  it("reports a remainder in two commodities of opposite sign, which ledger reads as a cost", async () => {
    const { result } = await run(
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME\n  Assets:Bank  -200 USD\n",
    );
    expect(result.diagnostics.map(({ code, severity }) => `${code}:${severity}`)).toEqual([
      "balancing/implied-cost:error",
    ]);
    expect(result.diagnostics[0]?.message).toBe(
      "The postings are off by 10 ACME, -200 USD, which ledger reads as a cost between the two commodities and ledgerlib does not. Write the cost on the posting it belongs to, such as 10 ACME @@ 200 USD, or change an amount.",
    );
  });

  it.each([
    ["a bare amount written first", "  Assets:A  10\n  Assets:B  -200 USD\n"],
    ["a bare amount written first, owed", "  Assets:A  -10\n  Assets:B  200 USD\n"],
    ["a third commodity of zero", "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  0 EUR\n"],
    [
      "two commodities of zero",
      "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  0 EUR\n  Assets:D  0 GBP\n",
    ],
    // The order of the two is that of their first written amounts, a zero amount included.
    [
      "a bare amount first, after a zero of a third commodity",
      "  Assets:A  0 ACME\n  Assets:B  10\n  Assets:C  -200 USD\n",
    ],
    [
      "a bare amount first, before a zero of the other commodity",
      "  Assets:A  10\n  Assets:B  0 USD\n  Assets:C  -200 USD\n",
    ],
    ["a bare zero written first", "  Assets:A  0\n  Assets:B  -200 USD\n  Assets:C  10\n"],
  ])("reports %s, which ledger reads as a cost too", async (_, postings) => {
    const { result } = await run(`2024-01-01 Buy\n${postings}`);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/implied-cost"]);
  });

  it("writes the residuals and the cost in a decimal comma journal's marks", async () => {
    const { result } = await run(
      "--decimal-comma\n\n2024-01-01 Buy\n  Assets:Brokerage  10,5 ACME\n  Assets:Bank  -200,25 USD\n",
    );
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/implied-cost"]);
    expect(result.diagnostics[0]?.message).toContain(
      "off by 10,5 ACME; -200,25 USD, which ledger reads as a cost",
    );
    expect(result.diagnostics[0]?.message).toContain("such as 10,5 ACME @@ 200,25 USD");
    // An amount without a commodity takes the journal's mark, having no style of its own.
    const bare = await run(
      "--decimal-comma\n\n2024-01-01 Buy\n  Assets:Brokerage  10,5\n  Assets:Bank  -200,25 USD\n",
    );
    expect(bare.result.diagnostics[0]?.message).toContain("such as 10,5 @@ 200,25 USD");
  });

  it("names the cost from the positive side whichever commodity comes first", async () => {
    const { result } = await run(
      "2024-01-01 Buy\n  Assets:Bank  -200 USD\n  Assets:Brokerage  10 ACME\n",
    );
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/implied-cost"]);
    expect(result.diagnostics[0]?.message).toContain("such as 10 ACME @@ 200 USD");
  });

  it("reports a lot price in another commodity, which weighs the lot and sets no cost", async () => {
    const { result } = await run(
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME {EUR 20}\n  Assets:Bank  -200 USD\n",
    );
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/implied-cost"]);
  });

  it("reports it with more postings, once the remainder is two commodities of opposite sign", async () => {
    const { result } = await run(
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME\n  Assets:Bank  -200 USD\n  Assets:Cash  5 USD\n",
    );
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/implied-cost"]);
  });

  it.each([
    ["two commodities of the same sign", "  Assets:A  10 ACME\n  Assets:B  200 USD\n"],
    ["three commodities", "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  -5 EUR\n"],
    ["one commodity left after a cost", "  Assets:A  10 ACME @ USD 20\n  Assets:B  -190 USD\n"],
    ["two commodities beside a cost", "  Assets:A  10 ACME @ USD 20.00\n  Assets:B  -9 ACME\n"],
    [
      "a commodity beside an amount with none written after it",
      "  Assets:A  2 ACME\n  Assets:B  -40\n",
    ],
    ["a commodity, then a bare amount", "  Assets:A  -200 USD\n  Assets:B  10\n"],
    [
      "a zero of the other commodity before a bare amount",
      "  Assets:A  0 USD\n  Assets:B  10\n  Assets:C  -200 USD\n",
    ],
    ["a bare zero written second", "  Assets:A  -200 USD\n  Assets:B  0\n  Assets:C  10\n"],
    [
      "a third commodity among the amounts that cancels out",
      "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  5 EUR\n  Assets:D  -5 EUR\n",
    ],
    [
      "a third commodity that cancels, beside two of one commodity",
      "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  5 EUR\n  Assets:D  -5 EUR\n  Assets:E  1 ACME\n",
    ],
    [
      "four commodities among the amounts with a lot price",
      "  Assets:A  10 ACME {20 USD}\n  Assets:B  -200 USD\n  Assets:C  5 EUR\n  Assets:D  -10 GBP\n",
    ],
    [
      "two commodities beside a zero cost of another posting",
      "  Assets:A  10 ACME\n  Assets:B  -200 USD\n  Assets:C  1 BETA @ USD 0\n",
    ],
  ])("leaves %s to balancing/unbalanced, which ledger refuses", async (_, postings) => {
    const { result } = await run(`2024-01-01 Mixed\n${postings}`);
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["balancing/unbalanced"]);
  });
});

describe("balancing/unbalanced", () => {
  it("names the residual of a single commodity", async () => {
    const { result } = await run(
      "2024-01-01 Rent\n  Expenses:Rent  10.00 USD\n  Assets:Bank  -9.50 USD\n",
    );
    expect(result.diagnostics).toHaveLength(1);
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe("balancing/unbalanced");
    expect(diagnostic?.severity).toBe("error");
    expect(diagnostic?.message).toContain("0.50 USD");
    expect(diagnostic?.message).toContain("Change an amount");
  });

  it("names every commodity that is off, in first-appearance order", async () => {
    const { result } = await run(
      "2024-01-01 Mixed\n  Assets:A  10 USD\n  Assets:B  -5 USD\n  Assets:C  3 EUR\n  Assets:D  -3 EUR\n  Assets:E  2 EUR\n",
    );
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.message).toContain("5 USD");
    expect(diagnostic?.message).toContain("2 EUR");
    expect(diagnostic?.message.indexOf("5 USD")).toBeLessThan(
      diagnostic?.message.indexOf("2 EUR") ?? -1,
    );
  });

  it("separates the residuals of a full-stop journal with a comma", async () => {
    const { result } = await run(
      "2024-01-01 Mixed\n  Assets:A  10.50 EUR\n  Assets:B  -10.00 EUR\n  Assets:C  2 USD\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by 0.50 EUR, 2 USD.");
  });

  it("separates the residuals of a decimal comma journal with a semicolon, as its amounts hold commas", async () => {
    const { result } = await run(
      "--decimal-comma\n2024-01-01 Mixed\n  Assets:A  10,50 EUR\n  Assets:B  -10,00 EUR\n  Assets:C  2 USD\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by 0,50 EUR; 2 USD.");
  });

  it("names a residual without a commodity in a decimal comma journal's mark", async () => {
    const { result } = await run(
      "--decimal-comma\n2024-01-01 Rent\n  Expenses:Rent  10,00\n  Assets:Bank  -9,50\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by 0,5.");
  });

  it("shows a commodity seen only in a cost to its residual's places in a decimal comma journal's mark", async () => {
    const { result } = await run(
      "--decimal-comma\n2024-01-01 Swap\n  Assets:Broker  10 ABC @ 1,25 XYZ\n  Assets:Broker  -5 DEF @ 2,49 XYZ\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by XYZ0,05.");
  });

  it("leaves out a commodity that cancels", async () => {
    const { result } = await run(
      "2024-01-01 Mixed\n  Assets:A  10 USD\n  Assets:B  -5 USD\n  Assets:C  3 EUR\n  Assets:D  -3 EUR\n",
    );
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.message).toContain("5 USD");
    expect(diagnostic?.message).not.toContain("EUR");
  });

  it("shows the exact residual when a declared format would round it to zero", async () => {
    const { result } = await run(
      "commodity EUR\n  format 1.00 EUR\n\n2024-01-01 Check\n  Assets:A  1.001 EUR\n  Equity:B  -1.000 EUR\n",
    );
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/unbalanced",
    ]);
    expect(result.diagnostics[0]?.message).toContain("off by 0.001 EUR.");
  });

  it("shows the exact residual when a declared format would round it to another amount", async () => {
    const { result } = await run(
      "commodity EUR\n  format 1.00 EUR\n\n2024-01-01 Check\n  Assets:A  1.014 EUR\n  Equity:B  -1.000 EUR\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by 0.014 EUR.");
  });

  it("keeps the declared style when it shows the residual exactly", async () => {
    const { result } = await run(
      "commodity EUR\n  format EUR 1,000.000\n\n2024-01-01 Check\n  Assets:A  1500.1 EUR\n  Equity:B  -1.000 EUR\n",
    );
    expect(result.diagnostics[0]?.message).toContain("off by EUR 1,499.100.");
  });

  it("compares exactly rather than at display precision", async () => {
    const { result } = await run(
      "2024-01-01 Close\n  Assets:A  1.005 EUR\n  Assets:B  -1.00 EUR\n",
    );
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/unbalanced",
    ]);
  });

  it("reports a single posting that has an amount", async () => {
    const { result } = await run("2024-01-01 Lonely\n  Assets:A  10 USD\n");
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/unbalanced",
    ]);
  });

  it("accepts a header-only transaction", async () => {
    const { result } = await run("2024-01-01 Empty\n");
    expect(result.diagnostics).toEqual([]);
  });

  it("does not report a transaction that has an elided posting", async () => {
    const { result } = await run("2024-01-01 Rent\n  Expenses:Rent  10 USD\n  Assets:Bank\n");
    expect(result.diagnostics).toEqual([]);
  });

  it("honours a severity override", async () => {
    const { result } = await run(
      "2024-01-01 Rent\n  Expenses:Rent  10 USD\n  Assets:Bank  -9 USD\n",
      {
        "balancing/unbalanced": "warning",
      },
    );
    expect(result.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(["warning"]);
  });
});

const codesOf = async (source: string): Promise<readonly string[]> =>
  (await run(source)).result.diagnostics.map((diagnostic) => diagnostic.code);

describe("balancing/unfillable", () => {
  it("reports zero amounts in two commodities beside a posting without an amount", async () => {
    const source = "2024-01-01 Zeros\n  Assets:A  0 USD\n  Assets:B  0 EUR\n  Assets:C\n";
    const { result } = await run(source);
    expect(result.diagnostics).toHaveLength(1);
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe("balancing/unfillable");
    expect(diagnostic?.severity).toBe("error");
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end).trimEnd()).toBe("  Assets:C");
    expect(diagnostic?.message).toContain(
      "Write the amount on this posting, or remove the zero amount",
    );
  });

  it("reports a cancelled commodity followed by a zero in another", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  5 USD\n  Assets:B  -5 USD\n  Assets:C  0 EUR\n  Assets:D\n",
      ),
    ).toEqual(["balancing/unfillable"]);
  });

  it("reports a zero without a commodity beside a cancelled commodity", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  5 USD\n  Assets:B  -5 USD\n  Assets:C  0\n  Assets:D\n",
      ),
    ).toEqual(["balancing/unfillable"]);
  });

  it("checks the weight when a nonzero amount has a zero unit cost", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  4 ACME @ USD 0.00\n  Assets:B  2 BETA @ EUR 0.00\n  Assets:C\n",
      ),
    ).toEqual(["balancing/unfillable"]);
  });

  // Deliberate difference: ledger 3.4.1 accepts this order but rejects the zero written last;
  // we reject every order so the result does not depend on posting order.
  it("rejects a zero in the middle of a cancelling pair", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  5 USD\n  Assets:B  0 EUR\n  Assets:C  -5 USD\n  Assets:D\n",
      ),
    ).toEqual(["balancing/unfillable"]);
  });

  // Deliberate difference: ledger 3.4.1 accepts this order but rejects the zero written last;
  // we reject every order so the result does not depend on posting order.
  it("rejects a zero written before a cancelling pair", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  0 EUR\n  Assets:B  5 USD\n  Assets:C  -5 USD\n  Assets:D\n",
      ),
    ).toEqual(["balancing/unfillable"]);
  });

  it("accepts zeros in one commodity", async () => {
    expect(
      await codesOf("2024-01-01 Zeros\n  Assets:A  0 USD\n  Assets:B  0 USD\n  Assets:C\n"),
    ).toEqual([]);
  });

  it("accepts a cancelling pair in one commodity", async () => {
    expect(
      await codesOf("2024-01-01 Pair\n  Assets:A  5 USD\n  Assets:B  -5 USD\n  Assets:C\n"),
    ).toEqual([]);
  });

  it("accepts a zero in a second commodity when the first has something to fill", async () => {
    expect(
      await codesOf("2024-01-01 Fill\n  Assets:A  5 USD\n  Assets:B  0 EUR\n  Assets:C\n"),
    ).toEqual([]);
  });

  it("accepts two commodities that each cancel", async () => {
    expect(
      await codesOf(
        "2024-01-01 Pairs\n  Assets:A  5 USD\n  Assets:B  -5 USD\n  Assets:C  3 EUR\n  Assets:D  -3 EUR\n  Assets:E\n",
      ),
    ).toEqual([]);
  });

  it("does not report a transaction with every amount written", async () => {
    expect(await codesOf("2024-01-01 Zeros\n  Assets:A  0 USD\n  Assets:B  0 EUR\n")).toEqual([]);
  });
});

function weightsOfPosting(outcome: Outcome, index: number): readonly Amount[] {
  const posting = outcome.postings[index];
  if (posting === undefined) {
    throw new Error(`no posting at ${index}`);
  }
  return outcome.result.use(balancedAmountsKey).weightsOf(posting);
}

describe("balancing by weight", () => {
  it("fills an elided posting with the negated cost", async () => {
    const outcome = await run(
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME @ USD 20.00\n  Assets:Cash\n",
    );
    expect(outcome.result.diagnostics).toEqual([]);
    expect(amountsOfPosting(outcome, 0)).toEqual([{ quantity: 10n, scale: 0, commodity: "ACME" }]);
    expect(weightsOfPosting(outcome, 0)).toEqual([usd(20000n, 2)]);
    expect(amountsOfPosting(outcome, 1)).toEqual([usd(-20000n, 2)]);
  });

  it("balances a sale annotated with its basis against cash and a gain", async () => {
    const { result } = await run(
      "2024-01-01 Sell\n  Assets:Brokerage  -5 ACME {USD 20.00} @ USD 40.00\n  Assets:Cash  USD 200.00\n  Income:Gains  USD -100.00\n",
    );
    expect(result.diagnostics).toEqual([]);
  });

  it("reports the residual of a sale whose gain is not written", async () => {
    const { result } = await run(
      "2024-01-01 Sell\n  Assets:Brokerage  -5 ACME {USD 20.00} @ USD 40.00\n  Assets:Cash  USD 200.00\n",
    );
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/unbalanced",
    ]);
    expect(result.diagnostics[0]?.message).toContain("USD 100.00");
  });

  it("reports a residual in a commodity that only a cost mentions, in ledger's default style", async () => {
    const { result } = await run(
      "2024-01-01 Buy\n  Assets:Brokerage  10 ACME @ USD 20.00\n  Assets:Spare  -9 ACME\n",
    );
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/unbalanced",
    ]);
    expect(result.diagnostics[0]?.message).toContain("USD200");
    expect(result.diagnostics[0]?.message).toContain("-9 ACME");
  });

  it("does not report unfillable when the weights leave something to fill", async () => {
    expect(
      await codesOf(
        "2024-01-01 Mixed\n  Assets:A  10 ACME @ USD 20.00\n  Assets:B  0 EUR\n  Assets:C\n",
      ),
    ).toEqual([]);
  });
});

describe("balancing/elided-against-lot-price", () => {
  const source = "2024-01-01 Buy\n  Assets:Brokerage  10 ACME {USD 20.00}\n  Assets:Cash\n";

  it("reports the elided posting and fills nothing", async () => {
    const outcome = await run(source);
    const { diagnostics } = outcome.result;
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "balancing/elided-against-lot-price",
    ]);
    expect(diagnostics[0]?.severity).toBe("error");
    expect(source.slice(diagnostics[0]?.span.start, diagnostics[0]?.span.end).trimEnd()).toBe(
      "  Assets:Cash",
    );
    expect(diagnostics[0]?.message).toContain("add a cost");
    expect(amountsOfPosting(outcome, 1)).toEqual([]);
  });

  it("accepts a lot price that has a cost", async () => {
    expect(
      await codesOf(
        "2024-01-01 Sell\n  Assets:Brokerage  -5 ACME {USD 20.00} @ USD 40.00\n  Assets:Cash\n",
      ),
    ).toEqual([]);
  });

  it("accepts a lot price when no posting is elided", async () => {
    expect(
      await codesOf(
        "2024-01-01 Buy\n  Assets:Brokerage  10 ACME {USD 20.00}\n  Assets:Cash  USD -200.00\n",
      ),
    ).toEqual([]);
  });
});

// Observed on ledger 3.4.1: a periodic transaction must balance as a transaction does, and may
// leave out the amount of one posting only, whether or not a budget report reads it.
const spanText = (source: string, span: { start: number; end: number } | undefined) =>
  span === undefined ? undefined : source.slice(span.start, span.end);

describe("balancing periodic transactions", () => {
  it("accepts one that balances, or leaves out one amount", async () => {
    expect(await codesOf("~ monthly\n  Expenses:Food  100 SGD\n  Assets:Cash  -100 SGD\n")).toEqual(
      [],
    );
    expect(await codesOf("~ monthly\n  Expenses:Food  100 SGD\n  Assets:Cash\n")).toEqual([]);
  });

  it("reports one that does not balance, on the whole entry, as for a transaction", async () => {
    const source = "~ monthly\n  Expenses:Food  100.00 SGD\n  Assets:Cash  -90.00 SGD\n";
    const { result } = await run(source);
    expect(result.diagnostics.map((found) => [found.code, found.message])).toEqual([
      [
        "balancing/unbalanced",
        "The postings do not add up to zero; they are off by 10.00 SGD. Change an amount, or leave one posting without an amount so it takes up the difference.",
      ],
    ]);
    expect(spanText(source, result.diagnostics[0]?.span)).toBe(source);
  });

  it("reports one with a single posting and an amount", async () => {
    expect(await codesOf("~ monthly\n  Expenses:Food  100 SGD\n")).toEqual([
      "balancing/unbalanced",
    ]);
  });

  it("reports a second posting without an amount, at that posting", async () => {
    const source = "~ monthly\n  Expenses:Food  100 SGD\n  Assets:Cash\n  Assets:Bank\n";
    const { result } = await run(source);
    expect(result.diagnostics.map((found) => found.code)).toEqual(["balancing/multiple-elided"]);
    expect(spanText(source, result.diagnostics[0]?.span)).toBe("  Assets:Bank\n");
  });

  it("reports one whose zero amounts leave nothing to fill", async () => {
    expect(await codesOf("~ monthly\n  Assets:A  0 USD\n  Assets:B  0 EUR\n  Assets:C\n")).toEqual([
      "balancing/unfillable",
    ]);
  });

  // Ledger 3.4.1 records no cost or price from a periodic transaction off in two commodities, one
  // each way, and budgets it as ledgerlib does with the rule loosened, so it is no implied cost.
  it("leaves one off in two commodities, one each way, to balancing/unbalanced, which a config may lower", async () => {
    const source = "~ monthly\n  Expenses:Shares  10 ACME\n  Assets:Bank  -200 USD\n";
    expect(await codesOf(source)).toEqual(["balancing/unbalanced"]);
    const { result } = await run(source, { "balancing/unbalanced": "warning" });
    expect(result.diagnostics.map(({ code, severity }) => `${code}:${severity}`)).toEqual([
      "balancing/unbalanced:warning",
    ]);
    const off = await run(source, { "balancing/unbalanced": "off" });
    expect(off.result.diagnostics).toEqual([]);
  });

  it("checks each periodic transaction beside the transactions, in file order", async () => {
    const source = [
      "~ monthly",
      "  Expenses:Food  1 SGD",
      "",
      "2024-01-01 Example",
      "  Expenses:Food  1 SGD",
      "",
      "~ yearly",
      "  Expenses:Gifts  1 SGD",
      "",
    ].join("\n");
    const { result } = await run(source);
    expect(result.diagnostics.map((found) => found.span.start)).toEqual([
      0,
      source.indexOf("2024-01-01"),
      source.indexOf("~ yearly"),
    ]);
  });
});

// A periodic posting's fill comes from the balanced amounts plugin service, worked out from its own
// periodic transaction, since periodic postings take no plugin columns.
const periodicPostingsOf = (outcome: Outcome) =>
  periodicTransactionsOf(outcome.result.use(journalTablesKey)).flatMap(
    (periodic) => periodic.postings,
  );

/** Every fill of a run's periodic and transaction postings, read in the order given. */
const readFills = (outcome: Outcome, order: "periodic first" | "transaction first") => {
  const service = outcome.result.use(balancedAmountsKey);
  const periodic = () => periodicPostingsOf(outcome).map((posting) => service.amountsOf(posting));
  const transactions = () => outcome.postings.map((posting) => service.amountsOf(posting));
  return order === "periodic first"
    ? { periodic: periodic(), transactions: transactions() }
    : { transactions: transactions(), periodic: periodic() };
};

describe("balanced amounts of periodic postings", () => {
  it("fills a periodic posting from its own entry, though a transaction posting has its row", async () => {
    const source = [
      "2024-01-01 Example",
      "  Assets:Cash  -5 SGD",
      "  Expenses:Food",
      "",
      "~ monthly",
      "  Assets:Cash  -100 USD",
      "  Expenses:Food",
      "",
    ].join("\n");
    const outcome = await run(source);
    const service = outcome.result.use(balancedAmountsKey);
    const [periodicWritten, periodicElided] = periodicPostingsOf(outcome);
    // Row 1 of each posting table is its entry's elided posting.
    expect(periodicElided?.row).toBe(outcome.postings[1]?.row);
    expect(amountsOfPosting(outcome, 1)).toEqual([{ quantity: 5n, scale: 0, commodity: "SGD" }]);
    expect(periodicElided && service.amountsOf(periodicElided)).toEqual([
      { quantity: 100n, scale: 0, commodity: "USD" },
    ]);
    expect(periodicElided && service.weightsOf(periodicElided)).toEqual([
      { quantity: 100n, scale: 0, commodity: "USD" },
    ]);
    expect(periodicWritten && service.amountsOf(periodicWritten)).toEqual([
      { quantity: -100n, scale: 0, commodity: "USD" },
    ]);
  });

  it("refuses to read a posting column at a periodic posting, past a cast", async () => {
    const outcome = await run("~ monthly\n  Assets:Cash  -100 SGD\n  Expenses:Food\n");
    const [, elided] = periodicPostingsOf(outcome);
    expect(() =>
      outcome.result.annotation(elided as unknown as PostingView, filledAmountsKey),
    ).toThrow(/not this periodic-posting view/u);
  });

  it("fills nothing where the entry has two postings without an amount, or a lot price", async () => {
    for (const source of [
      "~ monthly\n  Assets:Cash  -100 SGD\n  Expenses:Food\n  Expenses:Rent\n",
      "~ monthly\n  Assets:Brokerage  5 ACME {10 SGD}\n  Assets:Cash\n",
    ]) {
      const outcome = await run(source);
      const service = outcome.result.use(balancedAmountsKey);
      const elided = periodicPostingsOf(outcome).filter((posting) => posting.amount === undefined);
      expect(elided.map((posting) => service.amountsOf(posting))).toEqual(elided.map(() => []));
    }
  });

  it("reports a periodic posting beside a lot price without reading the service", async () => {
    expect(
      await codesOf("~ monthly\n  Assets:Brokerage  5 ACME {10 SGD}\n  Assets:Cash\n"),
    ).toEqual(["balancing/elided-against-lot-price"]);
  });

  it("fills an amount of more than 15 digits exactly", async () => {
    const outcome = await run(
      "~ monthly\n  Expenses:Food  1234567890123456.78 SGD\n  Assets:Cash\n",
    );
    const [, elided] = periodicPostingsOf(outcome);
    expect(outcome.result.diagnostics).toEqual([]);
    expect(elided && outcome.result.use(balancedAmountsKey).amountsOf(elided)).toEqual([
      { quantity: -123456789012345678n, scale: 2, commodity: "SGD" },
    ]);
  });

  it("gives the same fills whichever posting is read first", async () => {
    const source = [
      "~ monthly",
      "  Assets:Cash  -100 SGD",
      "  Expenses:Food",
      "",
      "2024-01-01 Example",
      "  Assets:Cash  -1234567890123456.78 USD",
      "  Expenses:Rent",
      "",
      "~ yearly",
      "  Assets:Cash  -7 EUR",
      "  Expenses:Gifts",
      "",
    ].join("\n");
    const first = await run(source);
    const second = await run(source);
    const one = readFills(first, "periodic first");
    const other = readFills(second, "transaction first");
    expect(one.periodic).toEqual(other.periodic);
    expect(one.transactions).toEqual(other.transactions);
    expect(one.periodic[1]).toEqual([{ quantity: 100n, scale: 0, commodity: "SGD" }]);
    expect(one.periodic[3]).toEqual([{ quantity: 7n, scale: 0, commodity: "EUR" }]);
  });

  it("fills another journal's periodic posting from that journal's own entry", async () => {
    const home = parse("~ monthly\n  Assets:Cash  -100 SGD\n  Expenses:Food\n");
    const work = parse("~ monthly\n  Assets:Cash  -3 EUR\n  Expenses:Food\n");
    const result = await createHost({ plugins: [commoditiesPlugin, balancingPlugin] }).run({
      journals: new Map([
        ["home", home.tables],
        ["work", work.tables],
      ]),
      focus: "home",
    });
    const homeService = result.use(balancedAmountsKey);
    const [, workElided] = periodicTransactionsOf(work.tables)[0]?.postings ?? [];
    const [, homeElided] = periodicTransactionsOf(home.tables)[0]?.postings ?? [];
    expect(homeElided && homeService.amountsOf(homeElided)).toEqual([
      { quantity: 100n, scale: 0, commodity: "SGD" },
    ]);
    expect(workElided && homeService.amountsOf(workElided)).toEqual([
      { quantity: 3n, scale: 0, commodity: "EUR" },
    ]);
  });
});

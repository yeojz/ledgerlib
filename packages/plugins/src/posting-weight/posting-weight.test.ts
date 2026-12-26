import type { Amount, PostingView } from "@ledgerlib/core";
import { parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { fixationOf, unitCostOf, weightOf } from "./posting-weight.js";

function postingOf(written: string): PostingView {
  const [transaction] = parse(`2024-01-01 Trade\n  Assets:Brokerage  ${written}\n`).tables
    .transactions;
  const posting = transaction?.postings[0];
  if (posting === undefined) {
    throw new Error(`no posting parsed from ${written}`);
  }
  return posting;
}

const amount = (commodity: string, quantity: bigint, scale: number): Amount => ({
  quantity,
  scale,
  commodity,
});

describe("weightOf", () => {
  it("weighs a unit cost as quantity times price", () => {
    expect(weightOf(postingOf("10 ACME @ USD 21.00"))).toEqual(amount("USD", 21000n, 2));
  });

  it("weighs a total cost as the price", () => {
    expect(weightOf(postingOf("10 ACME @@ USD 300.00"))).toEqual(amount("USD", 30000n, 2));
  });

  it("gives a total cost the sign of the amount", () => {
    expect(weightOf(postingOf("-5 ACME @@ USD 200.00"))).toEqual(amount("USD", -20000n, 2));
  });

  it("prefers a lot price in the cost's commodity over the cost", () => {
    expect(weightOf(postingOf("10 ACME {USD 20.00} @ USD 21.00"))).toEqual(
      amount("USD", 20000n, 2),
    );
  });

  it("weighs a sale annotated with its basis at the basis", () => {
    expect(weightOf(postingOf("-5 ACME {USD 20.00} @ USD 40.00"))).toEqual(
      amount("USD", -10000n, 2),
    );
  });

  it("prefers the cost over a lot price in another commodity", () => {
    expect(weightOf(postingOf("10 ACME {SGD 30.00} @ USD 20.00"))).toEqual(
      amount("USD", 20000n, 2),
    );
  });

  it("prefers the cost over a fixated lot price in another commodity", () => {
    expect(weightOf(postingOf("10 ACME {=SGD 30.00} @ USD 20.00"))).toEqual(
      amount("USD", 20000n, 2),
    );
  });

  it("weighs a lot price without a cost as quantity times lot price", () => {
    expect(weightOf(postingOf("10 ACME {USD 20.00}"))).toEqual(amount("USD", 20000n, 2));
  });

  it("weighs a fixated lot price on a cash amount in the lot price's commodity", () => {
    expect(weightOf(postingOf("USD 200.00 {=SGD 1.30}"))).toEqual(amount("SGD", 2600000n, 4));
  });

  it("weighs a plain amount as itself", () => {
    expect(weightOf(postingOf("10 ACME"))).toEqual(amount("ACME", 10n, 0));
  });
});

describe("unitCostOf", () => {
  it("is the price for an @ cost", () => {
    expect(unitCostOf(postingOf("10 ACME @ USD 21.00"))).toEqual({
      commodity: "USD",
      perUnit: { numerator: 21n, denominator: 1n },
    });
  });

  it("divides an @@ cost by the quantity", () => {
    expect(unitCostOf(postingOf("-4 ACME @@ USD 100.00"))).toEqual({
      commodity: "USD",
      perUnit: { numerator: 25n, denominator: 1n },
    });
  });

  it("is undefined without a cost", () => {
    expect(unitCostOf(postingOf("10 ACME {USD 20.00}"))).toBeUndefined();
  });
});

describe("fixationOf", () => {
  it("keeps a total cost's per-unit price exact", () => {
    expect(fixationOf(postingOf("3 ACME @@ =USD 100.00"))).toEqual({
      commodity: "USD",
      perUnit: { numerator: 100n, denominator: 3n },
    });
  });

  it("fixes a fixated lot price", () => {
    expect(fixationOf(postingOf("10 ACME {=USD 20.00}"))).toEqual({
      commodity: "USD",
      perUnit: { numerator: 20n, denominator: 1n },
    });
  });

  it("fixes a fixated unit cost", () => {
    expect(fixationOf(postingOf("10 ACME @ =USD 20.00"))).toEqual({
      commodity: "USD",
      perUnit: { numerator: 20n, denominator: 1n },
    });
  });

  it("fixes nothing for a plain cost", () => {
    expect(fixationOf(postingOf("10 ACME @ USD 20.00"))).toBeUndefined();
  });

  it("fixes nothing for a plain lot price", () => {
    expect(fixationOf(postingOf("10 ACME {USD 20.00}"))).toBeUndefined();
  });
});

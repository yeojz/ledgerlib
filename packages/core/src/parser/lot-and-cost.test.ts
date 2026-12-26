import { describe, expect, it } from "vitest";
import type { PostingView } from "../tables/views.js";
import {
  codesAndTexts,
  entryKindsOf,
  onlyTransaction,
  readChecked,
} from "../../test-support/read-checked.js";

const journalOf = (written: string): string =>
  `2024-01-05 Shop\n  Assets:Brokerage  ${written}\n  Assets:Cash\n`;

function firstPosting(source: string): PostingView {
  const { tables, diagnostics } = readChecked(source);
  expect(diagnostics).toEqual([]);
  const [posting] = onlyTransaction(tables).postings;
  if (posting === undefined) {
    throw new Error("expected a posting");
  }
  return posting;
}

const postingOf = (written: string): PostingView => firstPosting(journalOf(written));

const priceOf = (posting: PostingView) => {
  const price = posting.lot?.price;
  return price === undefined
    ? undefined
    : { value: price.amount.value, fixated: price.fixated, text: price.amount.text };
};

describe("lot and cost extent", () => {
  it("ends a lot annotation before the note that follows it", () => {
    const line = "  Assets:Brokerage  10 ACME {USD 20.00} ; note\n";
    const posting = firstPosting(`2024-01-05 Shop\n${line}  Assets:Cash\n`);
    expect(posting.text).toBe(line);
    expect(posting.amount?.text).toBe("10 ACME");
    expect(priceOf(posting)?.text).toBe("USD 20.00");
    expect(posting.cost).toBeUndefined();
    expect(posting.comments.map((comment) => comment.text)).toEqual(["; note"]);
  });

  it.each([
    ["newline", "  Assets:Brokerage  10 ACME\n"],
    ["end of file", "  Assets:Brokerage  10 ACME"],
  ])("reads no lot or cost from an empty tail before %s", (_name, line) => {
    const posting = firstPosting(`2024-01-05 Shop\n${line}`);
    expect(posting.text).toBe(line);
    expect(posting.amount?.text).toBe("10 ACME");
    expect(posting.lot).toBeUndefined();
    expect(posting.cost).toBeUndefined();
  });

  it("reports the unread text after a lot and cost", () => {
    const source = journalOf("10 ACME {USD 20.00} @ USD 21.00 stray");
    const { tables, diagnostics } = readChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid"]);
    expect(codesAndTexts(source, diagnostics)).toEqual([["syntax/unexpected-text", "stray"]]);
  });
});

describe("lot price", () => {
  it.each([
    ["10 ACME {USD 20.00}", false],
    ["10 ACME { USD 20.00 }", false],
    ["10 ACME {USD20.00}", false],
    ["10 ACME{USD 20.00}", false],
    ["10 ACME\t{USD 20.00}", false],
    ["10 ACME {20.00 USD}", false],
    ["10 ACME {=USD 20.00}", true],
    ["10 ACME {= USD 20.00}", true],
    ["10 ACME { = USD 20.00 }", true],
  ])("reads %j", (written, fixated) => {
    const posting = postingOf(written);
    expect(priceOf(posting)).toMatchObject({
      value: { quantity: 2000n, scale: 2, commodity: "USD" },
      fixated,
    });
    expect(posting.cost).toBeUndefined();
    expect(posting.amount?.value).toEqual({ quantity: 10n, scale: 0, commodity: "ACME" });
  });

  it("keeps the written text of the price amount", () => {
    expect(priceOf(postingOf("10 ACME {= USD 20.00}"))?.text).toBe("USD 20.00");
  });
});

describe("lot date", () => {
  it.each([
    ["10 ACME [2024-02-03]", { year: 2024, month: 2, day: 3 }],
    ["10 ACME [2024/02/03]", { year: 2024, month: 2, day: 3 }],
    ["10 ACME[2024-02-03]", { year: 2024, month: 2, day: 3 }],
    ["10 ACME\t[2024-02-29]", { year: 2024, month: 2, day: 29 }],
  ])("reads %j", (written, date) => {
    expect(postingOf(written).lot).toEqual({ date });
  });
});

describe("lot note", () => {
  it.each([
    ["10 ACME (first lot)", "first lot"],
    ["10 ACME (a; b)", "a; b"],
    ["10 ACME ()", ""],
    ["10 ACME (  padded  )", "  padded  "],
    ["10 ACME(tight)", "tight"],
    ["10 ACME (x@y)", "x@y"],
    ["10 ACME (a (b)", "a (b"],
    ["10 ACME ( @x)", " @x"],
  ])("reads %j", (written, note) => {
    expect(postingOf(written).lot).toEqual({ note });
  });
});

describe("lot note after a commodity-only amount", () => {
  it("reads a note after 10 USD as a lot note", () => {
    const posting = postingOf("10 USD (lunch)");
    expect(posting.amount?.value).toEqual({ quantity: 10n, scale: 0, commodity: "USD" });
    expect(posting.lot).toEqual({ note: "lunch" });
  });
});

describe("cost", () => {
  it.each([
    ["10 ACME @ USD 20.00", "unit", false],
    ["10 ACME @USD 20.00", "unit", false],
    ["10 ACME@USD 20.00", "unit", false],
    ["10 ACME\t@\tUSD 20.00", "unit", false],
    ["10 ACME @ 20.00 USD", "unit", false],
    ["10 ACME @@ USD 20.00", "total", false],
    ["10 ACME @@USD 20.00", "total", false],
    ["10 ACME @ =USD 20.00", "unit", true],
    ["10 ACME @ = USD 20.00", "unit", true],
    ["10 ACME @=USD 20.00", "unit", true],
    ["10 ACME @@=USD 20.00", "total", true],
    ["10 ACME @@ = USD 20.00", "total", true],
  ])("reads %j", (written, kind, fixated) => {
    const posting = postingOf(written);
    expect(posting.cost).toMatchObject({
      kind,
      fixated,
      amount: { value: { quantity: 2000n, scale: 2, commodity: "USD" } },
    });
    expect(posting.lot).toBeUndefined();
  });

  it("accepts a zero cost", () => {
    expect(postingOf("10 ACME @ USD 0").cost?.amount.value.quantity).toBe(0n);
  });

  it("reads a cost on a negative amount", () => {
    expect(postingOf("-10 ACME @ USD 5").cost?.kind).toBe("unit");
  });
});

describe("lot annotation with a cost", () => {
  it.each([
    "10 ACME {USD 20} [2024-01-01] (n) @ USD 21",
    "10 ACME (n) [2024-01-01] {USD 20} @ USD 21",
    "10 ACME [2024-01-01]{USD 20}(n)@USD 21",
    "10 ACME  {USD 20}\t[2024-01-01]  (n)  @@  USD 210",
  ])("reads every field of %j", (written) => {
    const posting = postingOf(written);
    expect(posting.lot).toMatchObject({
      price: { fixated: false, amount: { value: { commodity: "USD", quantity: 20n } } },
      date: { year: 2024, month: 1, day: 1 },
      note: "n",
    });
    expect(posting.cost?.amount.value.commodity).toBe("USD");
  });

  it("accepts a fixated lot price with a fixated cost", () => {
    const posting = postingOf("10 ACME {=USD 20} @ =USD 20");
    expect(posting.lot?.price?.fixated).toBe(true);
    expect(posting.cost?.fixated).toBe(true);
  });

  it("accepts a cost and a lot price in different commodities", () => {
    const posting = postingOf("-10 ACME {USD 20} @ EUR 18");
    expect(posting.lot?.price?.amount.value.commodity).toBe("USD");
    expect(posting.cost?.amount.value.commodity).toBe("EUR");
  });

  it("keeps the note that follows the fields", () => {
    const posting = postingOf("10 ACME {USD 20} @ USD 21 ; bought: monthly");
    expect(posting.comments.map((comment) => comment.body)).toEqual(["bought: monthly"]);
    expect(posting.metadata).toEqual([
      expect.objectContaining({ key: "bought", value: "monthly" }),
    ]);
  });

  it("keeps a note without blanks before it", () => {
    expect(postingOf("10 ACME @ USD 21;why").comments.map((comment) => comment.body)).toEqual([
      "why",
    ]);
  });

  it("reads the source ranges of the price amounts", () => {
    const source = journalOf("10 ACME {= USD 20} @@ USD 210");
    const posting = firstPosting(source);
    const slice = (span?: { start: number; end: number }) =>
      span === undefined ? undefined : source.slice(span.start, span.end);
    expect(slice(posting.amount)).toBe("10 ACME");
    expect(slice(posting.lot?.price?.amount)).toBe("USD 20");
    expect(slice(posting.cost?.amount)).toBe("USD 210");
  });
});

describe("round trip of lot annotations and costs", () => {
  it.each([
    "10 ACME {USD 20.00} @ USD 21.00",
    "10 ACME  \t{ = USD 20.00 }  \t[2024-01-01]\t(n)\t@@\t=\tUSD 210  ",
    "10 ACME[2024-01-01]{USD 20}(n)@USD 21",
    "10 ACME @ USD 21 ; why",
    "10 ACME @ USD 21\t; why",
    "10 ACME @ USD 21; why",
    "10 ACME (note ; with semicolon) ; real note",
  ])("keeps %j as the transaction's text", (written) => {
    const source = journalOf(written);
    const { tables, diagnostics } = readChecked(source);
    expect(diagnostics).toEqual([]);
    expect(onlyTransaction(tables).text).toBe(source);
  });

  it("reads a CRLF journal with its text unchanged", () => {
    const source =
      "2024-01-05 Shop\r\n  Assets:Brokerage  10 ACME {USD 20} @ USD 21 ; x\r\n  Assets:Cash\r\n";
    expect(firstPosting(source).cost?.kind).toBe("unit");
  });

  it("reads a final line without a newline with its text unchanged", () => {
    const source = "2024-01-05 Shop\n  Assets:Cash  -10 ACME @ USD 21\n  Assets:Brokerage";
    expect(firstPosting(source).cost?.kind).toBe("unit");
  });
});

describe("unclosed forms at the end of the journal", () => {
  it.each([
    ["10 ACME {{", "syntax/unsupported", "{{"],
    ["10 ACME @ USD", "syntax/missing-price", "@ USD"],
    ["10 ACME {USD}", "syntax/missing-price", "{USD}"],
    ["10 ACME [2024-01-01 ; c", "syntax/unclosed-lot-annotation", "[2024-01-01"],
    ["10 ACME (open", "syntax/unclosed-lot-annotation", "(open"],
  ])("reports %j once, with and without a newline or CRLF", (written, code, spanText) => {
    const body = `2024-01-05 Shop\n  Assets:Cash  -10 ACME\n  Assets:Brokerage  ${written}`;
    for (const source of [body, `${body}\n`, body.replaceAll("\n", "\r\n")]) {
      const { tables, diagnostics } = readChecked(source);
      expect(entryKindsOf(tables)).toEqual(["invalid"]);
      expect(codesAndTexts(source, diagnostics)).toEqual([[code, spanText]]);
    }
  });
});

describe("rejected lot annotations and costs", () => {
  type Case = readonly [written: string, code: string, spanText: string];
  const rejected: readonly Case[] = [
    ["10 ACME {USD 20} {USD 21}", "syntax/duplicate-lot-annotation", "{USD 21}"],
    ["10 ACME {USD 20}{=USD 21}", "syntax/duplicate-lot-annotation", "{=USD 21}"],
    ["10 ACME [2024-01-01] [2024-01-02]", "syntax/duplicate-lot-annotation", "[2024-01-02]"],
    ["10 ACME (a) (b)", "syntax/duplicate-lot-annotation", "(b)"],
    ["10 ACME {}", "syntax/missing-price", "{}"],
    ["10 ACME {=}", "syntax/missing-price", "{=}"],
    ["10 ACME { }", "syntax/missing-price", "{ }"],
    ["10 ACME @", "syntax/missing-price", "@"],
    ["10 ACME @@", "syntax/missing-price", "@@"],
    ["10 ACME @ =", "syntax/missing-price", "@ ="],
    ["10 ACME @ USD", "syntax/missing-price", "@ USD"],
    ["10 ACME @ USD ; c", "syntax/missing-price", "@ USD"],
    ["10 ACME {USD 5 6}", "syntax/unexpected-text", "6}"],
    ["10 ACME @@ = USD", "syntax/missing-price", "@@ = USD"],
    ["10 ACME @ xyz", "syntax/missing-price", "@ xyz"],
    ["10 ACME {USD}", "syntax/missing-price", "{USD}"],
    ["10 ACME { = USD }", "syntax/missing-price", "{ = USD }"],
    ["10 ACME @ USD -20", "syntax/invalid-cost", "USD -20"],
    ["10 ACME @ -USD 20", "syntax/invalid-cost", "-USD 20"],
    ["10 ACME @@ -20 USD", "syntax/invalid-cost", "-20 USD"],
    ["10 ACME @ 20 ACME", "syntax/invalid-cost", "20 ACME"],
    ["10 ACME @@ ACME 200", "syntax/invalid-cost", "ACME 200"],
    ["10 ACME @ USD 20 @ USD 21", "syntax/unexpected-text", "@ USD 21"],
    ["10 ACME @ USD 20 foo", "syntax/unexpected-text", "foo"],
    ["10 ACME @ USD 20 USD 5", "syntax/unexpected-text", "USD 5"],
    ["10 ACME @ USD 20 = USD 30", "syntax/unexpected-text", "= USD 30"],
    ["10 ACME {USD 20}}", "syntax/unexpected-text", "}"],
    ["10 ACME {USD 20 [2024-01-01]}", "syntax/unexpected-text", "[2024-01-01]}"],
    ["10 ACME {USD 20 USD 5}", "syntax/unexpected-text", "USD 5}"],
    ["10 ACME (@ foo)", "syntax/invalid-lot-note", "(@ foo)"],
    ["10 ACME (@foo)", "syntax/invalid-lot-note", "(@foo)"],
    ["10 ACME [2024-02-30]", "syntax/invalid-date", "[2024-02-30]"],
    ["10 ACME [2024-1-1]", "syntax/invalid-date", "[2024-1-1]"],
    ["10 ACME [1399-01-01]", "syntax/invalid-date", "[1399-01-01]"],
    ["10 ACME []", "syntax/invalid-date", "[]"],
    ["10 ACME {USD 20", "syntax/unclosed-lot-annotation", "{USD 20"],
    ["10 ACME [2024-01-01", "syntax/unclosed-lot-annotation", "[2024-01-01"],
    ["10 ACME (open", "syntax/unclosed-lot-annotation", "(open"],
    ["10 ACME {USD 20 ; c}", "syntax/unclosed-lot-annotation", "{USD 20"],
    ["10 ACME [2024-01-01 ; c", "syntax/unclosed-lot-annotation", "[2024-01-01"],
    ["10 ACME {{", "syntax/unsupported", "{{"],
    ["10 ACME {{USD 20", "syntax/unsupported", "{{USD 20"],
    ["10 ACME {{USD 20}", "syntax/unsupported", "{{USD 20}"],
    ["10 ACME ((x)", "syntax/unsupported", "((x)"],
    ["10 ACME ( @) USD 5", "syntax/unsupported", "( @)"],
    ["10 ACME (\t@@\t) USD 5", "syntax/unsupported", "(\t@@\t)"],
    ["10 ACME {{USD 200}}", "syntax/unsupported", "{{USD 200}}"],
    ["10 ACME {{=USD 200}}", "syntax/unsupported", "{{=USD 200}}"],
    ["10 ACME (@) USD 5", "syntax/unsupported", "(@)"],
    ["10 ACME (@@) USD 5", "syntax/unsupported", "(@@)"],
    ["10 ACME ((USD 5))", "syntax/unsupported", "((USD 5))"],
    ["10 ACME {USD 20} ((USD 5))", "syntax/unsupported", "((USD 5))"],
    ["10 ACME @ USD 20 {USD 5}", "syntax/unsupported", "{USD 5}"],
    ["10 ACME @ USD 20 [2024-01-01]", "syntax/unsupported", "[2024-01-01]"],
    ["10 ACME @ USD 20 (n)", "syntax/unsupported", "(n)"],
    ["10 ACME {20}", "syntax/unsupported", "20"],
    ["10 ACME @ 20", "syntax/unsupported", "20"],
    ["10 ACME @@ 200", "syntax/unsupported", "200"],
    ["10 ACME {-USD 20}", "syntax/unsupported", "-USD 20"],
    ["10 ACME {=USD -20}", "syntax/unsupported", "USD -20"],
    ["10 ACME {ACME 20}", "syntax/unsupported", "ACME 20"],
    ["10 ACME {20 ACME}", "syntax/unsupported", "20 ACME"],
    ["10 ACME {USD 20} @ =USD 21", "syntax/unsupported", "@ =USD 21"],
    ["10 {USD 20}", "syntax/unsupported", "{USD 20}"],
    ["10 @ USD 20", "syntax/unsupported", "@ USD 20"],
    ["10 @@ =USD 20", "syntax/unsupported", "@@ =USD 20"],
    ["10 [2024-01-01]", "syntax/unsupported", "[2024-01-01]"],
    ["10 (note)", "syntax/unsupported", "(note)"],
  ];

  it.each(rejected)("rejects %j with %s at %j", (written, code, spanText) => {
    const source = journalOf(written);
    const { tables, diagnostics } = readChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid"]);
    expect(codesAndTexts(source, diagnostics)).toEqual([[code, spanText]]);
  });

  it.each([
    "Assets:Cash  @ USD 5",
    "Assets:Cash  @@ USD 5",
    "Assets:Cash  {USD 5}",
    "Assets:Cash  [2024-01-01]",
    "Assets:Cash  (note)",
  ])("keeps a posting with no amount and %j an error", (line) => {
    const source = `2024-01-05 Shop\n  ${line}\n  Assets:Brokerage  10 ACME\n`;
    const { diagnostics } = readChecked(source);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["syntax/unexpected-text"]);
  });

  it("turns only the bad transaction invalid", () => {
    const good = "2024-01-06 Good\n  Assets:Brokerage  10 ACME @ USD 20\n  Assets:Cash\n";
    const source = `${journalOf("10 ACME {}")}\n${good}`;
    const { tables } = readChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid", "transaction"]);
  });
});

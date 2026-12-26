import { parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { readInstrumentTerms } from "./terms.js";
import type { TermsReading } from "./terms.js";

const account = "Assets:Deposits:Term";

const interestTags = [
  "instrument: deposit",
  "maturity: 2027-06-30",
  "day-count: act/365",
  "rate: 3.50%",
  "compounding: simple",
  "payout: maturity",
];

const billTags = [
  "instrument: bill",
  "maturity: 2027-06-30",
  "day-count: act/360",
  "face: SGD 1,000.00",
];

type Read = {
  readonly source: string;
  readonly reading: TermsReading | undefined;
};

function read(tags: readonly string[]): Read {
  const source = [`account ${account}`, ...tags.map((tag) => `  ; ${tag}`), ""].join("\n");
  const [declaration] = parse(source).tables.directives("account");
  if (declaration === undefined) {
    throw new Error("the test journal has no account directive");
  }
  return { source, reading: readInstrumentTerms(account, declaration) };
}

/** The terms of an account declared in a journal with ledger's `--decimal-comma` line. */
function readDeclared(tags: readonly string[]): Read {
  const source = [
    "--decimal-comma",
    `account ${account}`,
    ...tags.map((tag) => `  ; ${tag}`),
    "",
  ].join("\n");
  const [declaration] = parse(source).tables.directives("account");
  if (declaration === undefined) {
    throw new Error("the test journal has no account directive");
  }
  return { source, reading: readInstrumentTerms(account, declaration) };
}

function messagesOf({ reading }: Read): readonly string[] {
  return (reading?.issues ?? []).map((issue) => issue.message);
}

function replacing(tags: readonly string[], key: string, replacement: readonly string[]): string[] {
  return tags.flatMap((tag) => (tag.startsWith(`${key}:`) ? replacement : [tag]));
}

function without(tags: readonly string[], key: string): string[] {
  return replacing(tags, key, []);
}

function issuesOf({ source, reading }: Read): { rule: string; text: string }[] {
  return (reading?.issues ?? []).map((issue) => ({
    rule: issue.rule,
    text: source.slice(issue.span.start, issue.span.end),
  }));
}

describe("readInstrumentTerms", () => {
  it("returns undefined for an account without an instrument tag", () => {
    expect(read(["maturity: 2027-06-30", "booking: fifo"]).reading).toBeUndefined();
  });

  it("returns undefined for an account with no tags", () => {
    expect(read([]).reading).toBeUndefined();
  });

  describe("a deposit", () => {
    it("reads one undated rate, exactly", () => {
      expect(read(interestTags).reading).toEqual({
        terms: {
          kind: "deposit",
          maturity: { year: 2027, month: 6, day: 30 },
          dayCount: "act/365",
          compounding: "simple",
          payout: "maturity",
          rates: [{ from: undefined, rate: { numerator: 7n, denominator: 200n } }],
        },
        issues: [],
      });
    });

    it("reads dated rates in ascending order and ignores other tags", () => {
      const tags = replacing(interestTags, "rate", [
        "rate: 2026-01-01 2.75%",
        "rate: 2026-09-01 3%",
        "note: fixed for a year",
      ]);
      const terms = read(tags).reading?.terms;
      expect(terms?.kind === "deposit" ? terms.rates : undefined).toEqual([
        { from: { year: 2026, month: 1, day: 1 }, rate: { numerator: 11n, denominator: 400n } },
        { from: { year: 2026, month: 9, day: 1 }, rate: { numerator: 3n, denominator: 100n } },
      ]);
    });

    it("accepts compounding with a payout at maturity", () => {
      const tags = replacing(interestTags, "compounding", ["compounding: monthly"]);
      const terms = read(tags).reading?.terms;
      expect(terms?.kind === "deposit" ? terms.compounding : undefined).toBe("monthly");
    });

    it("accepts a periodic payout without compounding", () => {
      const tags = replacing(interestTags, "payout", ["payout: quarterly"]);
      expect(read(tags).reading?.issues).toEqual([]);
    });

    it("rejects interest that is paid out and also compounds", () => {
      const tags = replacing(
        replacing(interestTags, "compounding", ["compounding: annual"]),
        "payout",
        ["payout: monthly"],
      );
      const result = read(tags);
      expect(result.reading?.terms).toBeUndefined();
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "payout: monthly" }]);
    });

    it("rejects a face tag", () => {
      const result = read([...interestTags, "face: SGD 1,000.00"]);
      expect(result.reading?.terms).toBeUndefined();
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "face: SGD 1,000.00" }]);
    });

    it.each(["maturity", "day-count", "rate", "compounding", "payout"])(
      "reports a missing %s on the declaration",
      (key) => {
        const result = read(without(interestTags, key));
        expect(result.reading?.terms).toBeUndefined();
        expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: result.source }]);
        expect(result.reading?.issues[0]?.message).toContain(`no ${key} tag`);
      },
    );

    it.each(["maturity", "day-count", "compounding", "payout"])(
      "reports a repeated %s on the repeat",
      (key) => {
        const original = interestTags.find((tag) => tag.startsWith(`${key}:`)) ?? "";
        const result = read([...interestTags, original]);
        expect(result.reading?.terms).toBeUndefined();
        expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: original }]);
      },
    );

    it.each([
      ["maturity", "maturity: 2027-02-30"],
      ["maturity", "maturity: next June"],
      ["day-count", "day-count: act/366"],
      ["compounding", "compounding: daily"],
      ["payout", "payout: never"],
    ])("rejects an unreadable %s", (key, tag) => {
      const result = read(replacing(interestTags, key, [tag]));
      expect(result.reading?.terms).toBeUndefined();
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: tag }]);
    });

    it.each(["3.5", "-3.50%", "+3.50%", "3.%", ".5%", "3,5%", "3.50 %", "abc%", "1 2 3%"])(
      "rejects the rate %j",
      (value) => {
        const tag = `rate: ${value}`;
        const result = read(replacing(interestTags, "rate", [tag]));
        expect(result.reading?.terms).toBeUndefined();
        expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: tag }]);
      },
    );

    it("rejects two undated rates on the second", () => {
      const result = read(replacing(interestTags, "rate", ["rate: 3%", "rate: 4%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 4%" }]);
    });

    it("rejects an undated rate mixed with a dated one", () => {
      const result = read(replacing(interestTags, "rate", ["rate: 2026-01-01 3%", "rate: 4%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 4%" }]);
    });

    it("rejects dated rates out of order or on the same date", () => {
      const outOfOrder = read(
        replacing(interestTags, "rate", ["rate: 2026-09-01 3%", "rate: 2026-01-01 2%"]),
      );
      expect(issuesOf(outOfOrder)).toEqual([
        { rule: "invalid-terms", text: "rate: 2026-01-01 2%" },
      ]);
      const sameDate = read(
        replacing(interestTags, "rate", ["rate: 2026-01-01 3%", "rate: 2026-01-01 2%"]),
      );
      expect(issuesOf(sameDate)).toEqual([{ rule: "invalid-terms", text: "rate: 2026-01-01 2%" }]);
    });

    it("rejects a dated rate that is not before maturity", () => {
      const result = read(replacing(interestTags, "rate", ["rate: 2027-06-30 3%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 2027-06-30 3%" }]);
    });

    it("rejects a rate date that is not a date", () => {
      const result = read(replacing(interestTags, "rate", ["rate: 2026-02-30 3%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 2026-02-30 3%" }]);
    });

    it("reports every issue it finds, each on its own tag", () => {
      const result = read([
        "instrument: deposit",
        "maturity: soon",
        "day-count: act/366",
        "rate: 3.50%",
        "compounding: simple",
      ]);
      expect(issuesOf(result)).toEqual([
        { rule: "invalid-terms", text: "maturity: soon" },
        { rule: "invalid-terms", text: "day-count: act/366" },
        { rule: "invalid-terms", text: result.source },
      ]);
    });
  });

  describe("a bond", () => {
    it("reads the same terms as a deposit with its own kind", () => {
      const tags = replacing(interestTags, "instrument", ["instrument: bond"]);
      expect(read(tags).reading?.terms?.kind).toBe("bond");
    });

    it("rejects a face tag", () => {
      const tags = replacing(interestTags, "instrument", ["instrument: bond"]);
      expect(issuesOf(read([...tags, "face: SGD 100"]))).toEqual([
        { rule: "invalid-terms", text: "face: SGD 100" },
      ]);
    });
  });

  describe("in a decimal comma journal", () => {
    it("reads a rate with a comma before its decimals", () => {
      const terms = readDeclared(replacing(interestTags, "rate", ["rate: 3,50%"])).reading?.terms;
      expect(terms?.kind === "deposit" ? terms.rates : undefined).toEqual([
        { from: undefined, rate: { numerator: 7n, denominator: 200n } },
      ]);
    });

    it("reads a dated rate with a comma before its decimals", () => {
      const tags = replacing(interestTags, "rate", ["rate: 2027-01-01 2,75%"]);
      const terms = readDeclared(tags).reading?.terms;
      expect(terms?.kind === "deposit" ? terms.rates : undefined).toEqual([
        { from: { year: 2027, month: 1, day: 1 }, rate: { numerator: 11n, denominator: 400n } },
      ]);
    });

    it("refuses a rate with a full stop before its decimals, and shows the rate in the journal's mark", () => {
      const result = readDeclared(replacing(interestTags, "rate", ["rate: 3.50%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 3.50%" }]);
      expect(messagesOf(result)[0]).toContain("Write rate: 3,50%, or rate: 2027-01-01 2,75%");
    });

    it("shows a missing rate's example in the journal's mark", () => {
      expect(messagesOf(readDeclared(without(interestTags, "rate")))[0]).toContain(
        "Add rate: 3,50%, or rate: 2027-01-01 2,75%",
      );
    });

    it("shows a missing or unreadable face's example in the journal's mark", () => {
      expect(messagesOf(readDeclared(without(billTags, "face")))[0]).toContain(
        "Add face: SGD 1.000,00",
      );
      expect(
        messagesOf(readDeclared(replacing(billTags, "face", ["face: SGD 1,000.00"])))[0],
      ).toContain("Write face: SGD 1.000,00, the amount one unit repays");
    });
  });

  describe("in a full-stop journal", () => {
    it("refuses a rate with a comma before its decimals", () => {
      const result = read(replacing(interestTags, "rate", ["rate: 3,50%"]));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "rate: 3,50%" }]);
      expect(messagesOf(result)[0]).toContain("Write rate: 3.50%, or rate: 2027-01-01 2.75%");
    });
  });

  describe("a bill", () => {
    it("reads its face as an exact unit price", () => {
      expect(read(billTags).reading).toEqual({
        terms: {
          kind: "bill",
          maturity: { year: 2027, month: 6, day: 30 },
          dayCount: "act/360",
          face: { commodity: "SGD", perUnit: { numerator: 1000n, denominator: 1n } },
        },
        issues: [],
      });
    });

    it("reads its face in the journal's decimal comma", () => {
      const tags = replacing(billTags, "face", ["face: 1.000,50 SGD"]);
      const source = [
        "--decimal-comma",
        `account ${account}`,
        ...tags.map((tag) => `  ; ${tag}`),
        "",
      ].join("\n");
      const [declaration] = parse(source).tables.directives("account");
      if (declaration === undefined) {
        throw new Error("the test journal has no account directive");
      }
      const terms = readInstrumentTerms(account, declaration)?.terms;
      expect(terms?.kind === "bill" ? terms.face : undefined).toEqual({
        commodity: "SGD",
        perUnit: { numerator: 2001n, denominator: 2n },
      });
    });

    it("reads a suffix commodity and a fractional face", () => {
      const tags = replacing(billTags, "face", ["face: 99.50 SGD"]);
      const terms = read(tags).reading?.terms;
      expect(terms?.kind === "bill" ? terms.face : undefined).toEqual({
        commodity: "SGD",
        perUnit: { numerator: 199n, denominator: 2n },
      });
    });

    it.each(["rate: 3.50%", "compounding: simple", "payout: maturity"])(
      "rejects the %s tag",
      (tag) => {
        const result = read([...billTags, tag]);
        expect(result.reading?.terms).toBeUndefined();
        expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: tag }]);
      },
    );

    it("reports a missing face on the declaration", () => {
      const result = read(without(billTags, "face"));
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: result.source }]);
    });

    it("reports a repeated face on the repeat", () => {
      const result = read([...billTags, "face: SGD 500.00"]);
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "face: SGD 500.00" }]);
    });

    it.each(["1000", "SGD 0", "SGD -5", "SGD", "SGD 1,000 extra", "SGD 1 SGD 2"])(
      "rejects the face %j",
      (value) => {
        const tag = `face: ${value}`;
        const result = read(replacing(billTags, "face", [tag]));
        expect(result.reading?.terms).toBeUndefined();
        expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: tag }]);
      },
    );
  });

  describe("the kind", () => {
    it("reports an unknown kind on its tag and reads nothing else", () => {
      const tags = ["instrument: annuity", "maturity: nonsense"];
      const result = read(tags);
      expect(result.reading?.terms).toBeUndefined();
      expect(issuesOf(result)).toEqual([{ rule: "unknown-kind", text: "instrument: annuity" }]);
    });

    it("reports a repeated instrument tag on the repeat", () => {
      const result = read([...interestTags, "instrument: bill"]);
      expect(result.reading?.terms).toBeUndefined();
      expect(issuesOf(result)).toEqual([{ rule: "invalid-terms", text: "instrument: bill" }]);
    });
  });

  describe("messages", () => {
    it("name the account and the tag, and say what to write and that the account is not read", () => {
      const message = read(replacing(interestTags, "day-count", ["day-count: act/366"])).reading
        ?.issues[0]?.message;
      expect(message).toBe(
        'The account "Assets:Deposits:Term" tags day-count "act/366", which is not one of act/365, act/360 or 30/360. Write day-count: followed by one of act/365, act/360 or 30/360; until then the account is not read as an instrument.',
      );
    });
  });

  describe("messages about a missing choice", () => {
    it("say to write the tag followed by one of the choices", () => {
      expect(read(without(interestTags, "payout")).reading?.issues[0]?.message).toBe(
        'The account "Assets:Deposits:Term" has an instrument tag but no payout tag. Add payout: followed by one of maturity, annual, semiannual, quarterly or monthly; until then the account is not read as an instrument.',
      );
    });

    it("say the same of an unknown kind", () => {
      expect(read(["instrument: annuity"]).reading?.issues[0]?.message).toBe(
        'The account "Assets:Deposits:Term" tags instrument "annuity", which is not a kind of instrument. Write instrument: followed by one of deposit, bill or bond; until then the account is not read as an instrument.',
      );
    });
  });

  it("ignores blanks around a tag value, as the core trims them", () => {
    const tags = replacing(interestTags, "maturity", ["maturity:    2027-06-30   "]);
    expect(read(tags).reading?.issues).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  AccountPatternError,
  createAccountMatcher,
  createPayeeMatcher,
} from "./account-pattern.js";

const checking = "Assets:Bank:Checking";

function refusal(patterns: readonly string[]): AccountPatternError {
  try {
    createAccountMatcher(patterns);
  } catch (error) {
    if (error instanceof AccountPatternError) {
      return error;
    }
    throw error;
  }
  throw new Error(`Expected ${JSON.stringify(patterns)} to be refused`);
}

describe("createAccountMatcher", () => {
  it("searches a pattern anywhere in the full account name", () => {
    expect(createAccountMatcher(["checking"])(checking)).toBe(true);
    expect(createAccountMatcher(["bank:check"])(checking)).toBe(true);
    expect(createAccountMatcher(["as.*ch"])(checking)).toBe(true);
    expect(createAccountMatcher(["savings"])(checking)).toBe(false);
  });

  it("honours the start and end anchors", () => {
    expect(createAccountMatcher(["^assets:bank"])(checking)).toBe(true);
    expect(createAccountMatcher(["^bank"])(checking)).toBe(false);
    expect(createAccountMatcher(["checking$"])(checking)).toBe(true);
    expect(createAccountMatcher(["bank$"])(checking)).toBe(false);
  });

  it("ignores case in both directions", () => {
    expect(createAccountMatcher(["CHECK"])(checking)).toBe(true);
    expect(createAccountMatcher(["checking"])("ASSETS:BANK:CHECKING")).toBe(true);
  });

  it("matches an account when any pattern matches", () => {
    const matcher = createAccountMatcher(["savings", "^expenses"]);
    expect(matcher("Assets:Bank:Savings")).toBe(true);
    expect(matcher("Expenses:Food")).toBe(true);
    expect(matcher(checking)).toBe(false);
  });

  it("matches every account when there are no patterns", () => {
    const matcher = createAccountMatcher([]);
    expect(matcher(checking)).toBe(true);
    expect(matcher("Equity:Opening")).toBe(true);
  });

  it("accepts a word that merely contains a query word", () => {
    expect(createAccountMatcher(["notes"])("Expenses:Notes")).toBe(true);
    expect(createAccountMatcher(["Fortune"])("Assets:Fortune")).toBe(true);
    expect(createAccountMatcher(["format"])("Expenses:Format")).toBe(true);
  });

  it("reads a | as or between the patterns on each side of it", () => {
    const matcher = createAccountMatcher(["food|rent"]);
    expect(matcher("Expenses:Rent")).toBe(true);
    expect(matcher("Assets:Cash")).toBe(false);
  });

  it.each([
    ["Food|", 'has nothing after a "|"'],
    ["Food||Rent", 'has nothing after a "|"'],
    ["Food|@Rail", "only account patterns are supported"],
    ["Food|payee", "only account patterns are supported"],
    ["Food|%x", "only account patterns are supported"],
    ["Food\\|Rent", 'Ledger reads every "|" as or, even after a backslash'],
    ["Fo[|]od", "is not a valid account pattern"],
  ])("reads each side of a | as ledger does, so it refuses %s", (pattern, message) => {
    const error = refusal([pattern]);
    expect(error.pattern).toBe(pattern);
    expect(error.message).toContain(message);
  });

  it.each([
    ["Food| Transport", "Expenses:Transport", true],
    ["Food|\tTransport", "Expenses:Transport", true],
    [" Food", "Expenses:Food", true],
    ["Food |Transport", "Expenses:Food", false],
    ["Food|Transport ", "Expenses:Transport", false],
  ])("drops the whitespace ledger skips before each term of %j", (pattern, account, matches) => {
    expect(createAccountMatcher([pattern])(account)).toBe(matches);
  });

  it("refuses a side of a | that is only whitespace", () => {
    expect(refusal(["Food| "]).message).toContain('has nothing after a "|"');
  });

  it.each([" ", "\t"])("refuses the pattern %j as empty", (pattern) => {
    expect(refusal([pattern]).message).toContain("An account pattern is empty");
  });

  it("keeps a vertical tab or form feed, which ledger does not skip", () => {
    expect(createAccountMatcher(["\fFood"])("Expenses:Food")).toBe(false);
    expect(refusal(["\v@Rail"]).message).toContain('Ledger reads "@" in <vertical tab>@Rail');
  });

  it("can be called repeatedly with the same answer", () => {
    const matcher = createAccountMatcher(["bank"]);
    expect(matcher(checking)).toBe(true);
    expect(matcher(checking)).toBe(true);
  });
});

// These tables mirror how ledger reads a pattern argument before matching, observed on ledger 3.4.1:
// one level of backslash escaping is removed, and parentheses and ampersands are query syntax anywhere.
describe("argument reading", () => {
  const accounts = ["Expenses:A.B", "Expenses:AxB", "Expenses:Ab(c)", "Equity:X"];

  it.each([
    ["A\\.B", ["Expenses:A.B", "Expenses:AxB"]],
    ["A\\\\.B", ["Expenses:A.B"]],
    ["a\\d", []],
    ["x|a\\.", ["Expenses:A.B", "Expenses:AxB", "Expenses:Ab(c)", "Equity:X"]],
  ])("reads %s as matching %j", (pattern, expected) => {
    const matcher = createAccountMatcher([pattern]);
    expect(accounts.filter(matcher)).toEqual(expected);
  });

  it("refuses a pattern ending in a lone backslash", () => {
    const error = refusal(["A\\"]);
    expect(error).toBeInstanceOf(AccountPatternError);
    expect(error.pattern).toBe("A\\");
    expect(error.message).toContain("nothing to escape");
  });

  it("matches a literal backslash with the sequence the refusal recommends", () => {
    const recommended = /to match one backslash write four: (\\+)\./.exec(
      refusal(["A\\"]).message,
    )?.[1];
    if (recommended === undefined) {
      throw new Error("The refusal message does not recommend a backslash sequence");
    }
    expect(createAccountMatcher([`A${recommended}B`])("Expenses:A\\B")).toBe(true);
    expect(createAccountMatcher(["A\\\\B"])("Expenses:A\\B")).toBe(false);
  });

  it.each(["ab(c", "b(c)", "ab)c", "food&rent"])(
    "refuses %s because it holds a query symbol",
    (pattern) => {
      const error = refusal([pattern]);
      expect(error).toBeInstanceOf(AccountPatternError);
      expect(error.pattern).toBe(pattern);
      expect(error.message).toContain("only account patterns are supported");
    },
  );

  it.each([
    ["Food@Rail", "@", "Food.Rail"],
    ["Food!Rail", "!", "Food.Rail"],
    ["Food=x", "=", "Food.x"],
    ["Food%x", "%", "Food.x"],
    ["Food#x", "#", "Food.x"],
    ["Food/x", "/", "Food.x"],
    ["Food@", "@", "Food."],
    ["Food\\@Rail", "@", "Food\\.Rail"],
    ["Food|Tr@Rail", "@", "Food|Tr.Rail"],
    ["Fo@o!d", "@", "Fo.o.d"],
  ])("refuses %s because ledger splits the word at its %s", (pattern, symbol, instead) => {
    const error = refusal([pattern]);
    expect(error.pattern).toBe(pattern);
    expect(error.message).toBe(
      `Ledger reads "${symbol}" in ${pattern} as starting another query term, even after a backslash or inside [ ], so it cannot match a "${symbol}" in an account name. Write "." in its place to match any one character, as in ${instead}.`,
    );
  });

  it.each([
    ["Fo[@]od", "@"],
    ["Fo[!@]od", "!"],
    ["[a-z]+@Rail", "@"],
  ])("refuses %s without a replacement, because a dot inside [ ] is literal", (pattern, symbol) => {
    expect(refusal([pattern]).message).toBe(
      `Ledger reads "${symbol}" in ${pattern} as starting another query term, even after a backslash or inside [ ], so it cannot match a "${symbol}" in an account name. Write "." in its place to match any one character, and, where the symbol is inside a [ ], in place of the whole [ ].`,
    );
  });

  it.each([
    ["Savings@:Gift", "Savings.:Gift"],
    ["Savings:@Gift", "Savings:.Gift"],
    ["Savings:@:Gift!x", "Savings:@:Gift.x"],
    ["Savings:@", "Savings:."],
  ])("refuses %s, whose @ is not a whole segment", (pattern, instead) => {
    expect(refusal([pattern]).message).toContain(`as in ${instead}.`);
  });

  it("reads a segment @ as the resolved display marker", () => {
    const matches = createAccountMatcher(["Savings:@:Gift", ":@:Equity"]);
    expect(matches("Assets:Savings:@:Gift:Pool")).toBe(true);
    expect(matches("Assets:Pool:@:Equity")).toBe(true);
    expect(matches("Assets:Savings:Gift")).toBe(false);
  });

  it.each([
    ["Food@Rail", "Expenses:Food@Rail"],
    ["Food=x", "Expenses:Food=x"],
    ["Food\\@Rail", "Expenses:Food@Rail"],
    ["Food\\\\@Rail", "Expenses:Food@Rail"],
    ["Food\\\\\\@Rail", "Expenses:Food@Rail"],
    ["Food\\\\\\\\@Rail", "Expenses:Food\\@Rail"],
    ["Food\\\\\\\\\\\\@Rail", "Expenses:Food\\@Rail"],
    ["Food|Tr@Rail", "Expenses:Tr@Rail"],
    ["Fo@o!d", "Expenses:Fo@o!d"],
    ["Savings:@:Gift!x", "Assets:Savings:@:Gift!x"],
  ])("recommends for %s a pattern that matches %s", (pattern, account) => {
    const recommended = / as in (.+)\.$/u.exec(refusal([pattern]).message)?.[1];
    if (recommended === undefined) {
      throw new Error(`The refusal of ${pattern} recommends no pattern`);
    }
    expect(createAccountMatcher([recommended])(account)).toBe(true);
  });
});

describe("refused patterns", () => {
  const queryWords = [
    "not",
    "and",
    "or",
    "payee",
    "desc",
    "code",
    "note",
    "tag",
    "meta",
    "expr",
    "show",
    "only",
    "bold",
    "for",
    "since",
    "until",
  ];

  it.each(queryWords)("refuses the query word %s", (word) => {
    const error = refusal([word]);
    expect(error).toBeInstanceOf(AccountPatternError);
    expect(error.pattern).toBe(word);
    expect(error.message).toContain(`"${word}"`);
    expect(error.message).toContain("only account patterns are supported");
  });

  it("refuses a query word whatever its case", () => {
    const upper = refusal(["PAYEE"]);
    expect(upper).toBeInstanceOf(AccountPatternError);
    expect(upper.pattern).toBe("PAYEE");
    expect(upper.message).toContain("only account patterns are supported");
    const mixed = refusal(["Since"]);
    expect(mixed).toBeInstanceOf(AccountPatternError);
    expect(mixed.pattern).toBe("Since");
    expect(mixed.message).toContain("only account patterns are supported");
  });

  it.each([
    "@acme",
    "%acme",
    "=acme",
    "#acme",
    "/acme",
    "(acme",
    ")acme",
    "!acme",
    "&acme",
    "|acme",
  ])("refuses the pattern %s that starts with a query symbol", (pattern) => {
    const error = refusal([pattern]);
    expect(error.pattern).toBe(pattern);
    expect(error.message).toContain(`"${pattern}"`);
    expect(error.message).toContain("only account patterns are supported");
  });

  it("refuses the empty pattern", () => {
    const error = refusal([""]);
    expect(error).toBeInstanceOf(AccountPatternError);
    expect(error.pattern).toBe("");
    expect(error.message).toContain("empty");
  });

  it("refuses a pattern that is not a valid regular expression", () => {
    const error = refusal(["["]);
    expect(error).toBeInstanceOf(AccountPatternError);
    expect(error.name).toBe("AccountPatternError");
    expect(error.pattern).toBe("[");
    expect(error.message).toContain(`"["`);
    expect(error.message).toContain("backslash");
  });

  it("reports the first refused pattern", () => {
    const invalidFirst = refusal(["checking", "[", "payee"]);
    expect(invalidFirst).toBeInstanceOf(AccountPatternError);
    expect(invalidFirst.pattern).toBe("[");
    const queryWordFirst = refusal(["checking", "payee", "["]);
    expect(queryWordFirst).toBeInstanceOf(AccountPatternError);
    expect(queryWordFirst.pattern).toBe("payee");
  });
});

describe("createPayeeMatcher", () => {
  it("searches the payee case-insensitively by the account pattern rules", () => {
    const matches = createPayeeMatcher(["^example c", "rail"]);
    expect(matches("Example Cafe")).toBe(true);
    expect(matches("Example Rail")).toBe(true);
    expect(matches("Example Grocer")).toBe(false);
  });

  it("names payees in its messages", () => {
    expect(() => createPayeeMatcher([""])).toThrow(
      "A payee pattern is empty. Remove it, or type part of a payee such as grocer.",
    );
    expect(() => createPayeeMatcher(["not"])).toThrow(
      "only payee patterns are supported. Remove it, or match the payee instead.",
    );
  });

  it("refuses a payee pattern that is only whitespace as empty", () => {
    expect(() => createPayeeMatcher([" "])).toThrow("A payee pattern is empty");
  });

  it("refuses a query symbol in the middle of a payee pattern", () => {
    expect(() => createPayeeMatcher(["Cafe@Rail"])).toThrow(
      'Ledger reads "@" in Cafe@Rail as starting another query term, even after a backslash or inside [ ], so it cannot match a "@" in a payee. Write "." in its place to match any one character, as in Cafe.Rail.',
    );
  });

  it("refuses the resolved display marker, which has standing only in account names", () => {
    expect(() => createPayeeMatcher(["Shop:@:x"])).toThrow(
      'Ledger reads "@" in Shop:@:x as starting another query term, even after a backslash or inside [ ], so it cannot match a "@" in a payee. Write "." in its place to match any one character, as in Shop:.:x.',
    );
  });

  it("refuses a | because ledger reads what follows it as an account pattern", () => {
    expect(() => createPayeeMatcher(["Grocer|Rail"])).toThrow(
      '"Grocer|Rail" has a "|", which ledger reads as starting an account pattern, not another payee. Give each payee pattern on its own: Grocer, Rail.',
    );
  });
});

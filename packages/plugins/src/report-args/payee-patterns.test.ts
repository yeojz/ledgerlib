import { describe, expect, it } from "vitest";
import { ReportArgsError } from "./report-args-error.js";
import { joinPatternWords, splitPayeePatterns } from "./payee-patterns.js";

describe("splitPayeePatterns", () => {
  it.each([
    [[], [], []],
    [["Food", "Rail"], ["Food", "Rail"], []],
    [["@Grocer", "@Cafe"], [], ["Grocer", "Cafe"]],
    [["Food", "and", "@Grocer"], ["Food"], ["Grocer"]],
    [["@Grocer", "and", "Food"], ["Food"], ["Grocer"]],
    [["AND", "x"], ["AND", "x"], []],
    [
      ["(", "Food", "Transport", ")", "and", "(", "@Shop", "@Cafe", ")"],
      ["Food", "Transport"],
      ["Shop", "Cafe"],
    ],
    [["(", "Food", "Transport", ")", "and", "@Shop"], ["Food", "Transport"], ["Shop"]],
    [["Food", "and", "(", "@Shop", "@Cafe", ")"], ["Food"], ["Shop", "Cafe"]],
    [
      ["(", "@Shop", "@Cafe", ")", "and", "(", "Food", "Transport", ")"],
      ["Food", "Transport"],
      ["Shop", "Cafe"],
    ],
    [["(", "Food", ")", "and", "@Shop"], ["Food"], ["Shop"]],
    [
      ["(Food", "Transport)", "and", "(@Shop", "@Cafe)"],
      ["Food", "Transport"],
      ["Shop", "Cafe"],
    ],
    [["(Food)", "and", "@Shop"], ["Food"], ["Shop"]],
    [["Food|Transport"], ["Food|Transport"], []],
    [[" @Grocer"], [], ["Grocer"]],
    [["@ Grocer"], [], ["Grocer"]],
    [["Transport", "and", "( @Rail)"], ["Transport"], ["Rail"]],
    [["(\tFood", "Transport)", "and", "@Rail"], ["Food", "Transport"], ["Rail"]],
    [["\v@Rail"], ["\v@Rail"], []],
    [["(Food| Transport)", "and", "@Rail"], ["Food| Transport"], ["Rail"]],
    [["(", "Food|Transport", ")", "and", "@Shop"], ["Food|Transport"], ["Shop"]],
    [["@Shop", "and", "(Food|Transport)"], ["Food|Transport"], ["Shop"]],
    [
      ["(Food", "Transport", ")", "and", "(", "@Shop", "@Cafe)"],
      ["Food", "Transport"],
      ["Shop", "Cafe"],
    ],
    [["Food\\)", "Rail"], ["Food\\)", "Rail"], []],
    [["@(Shop", "@Cafe"], [], ["(Shop", "Cafe"]],
  ])("splits %j into accounts and payees", (words, accounts, payees) => {
    expect(splitPayeePatterns(words)).toEqual({ accounts, payees });
  });

  it.each([
    [["Food", "@Rail"], "reads Food @Rail as postings to Food or paid to Rail"],
    [["Food", "and", "Dining"], 'Put "and" between account patterns and payee patterns'],
    [["and", "@Rail"], 'Put "and" between account patterns and payee patterns'],
    [["Food", "and", "@Rail", "and", "@Cafe"], '"and" can be given only once'],
    [
      ["Food", "Transport", "and", "@Shop"],
      'Ledger reads "and" as joining only Transport and @Shop, the patterns beside it, and reads the others as alternatives. Put brackets around the patterns on each side, as in ( Food Transport ) and @Shop.',
    ],
    [
      ["Food", "and", "@Shop", "@Cafe"],
      "Put brackets around the patterns on each side, as in Food and ( @Shop @Cafe ).",
    ],
    [
      ["@Shop", "@Cafe", "and", "Food"],
      'Ledger reads "and" as joining only @Cafe and Food, the patterns beside it',
    ],
    [
      ["@Grocer", "and", "Food", "Dining"],
      "Put brackets around the patterns on each side, as in @Grocer and ( Food Dining ).",
    ],
    [
      ["(", "Food", "@Shop", ")", "and", "@Cafe"],
      'Put "and" between account patterns and payee patterns',
    ],
    [["Food)", "and", "@Shop"], "Put one pair of brackets around the patterns on one side"],
    [
      ["((Food", "Transport))", "and", "@Shop"],
      "Put one pair of brackets around the patterns on one side",
    ],
    [
      ["(", "Food", "Transport", ")"],
      'Brackets are read only around the patterns on one side of "and"',
    ],
    [
      ["(", "Food", ")", "(", "@Shop", ")"],
      'Brackets are read only around the patterns on one side of "and"',
    ],
    [
      ["(", "(", "Food", ")", ")", "and", "@Shop"],
      "Put one pair of brackets around the patterns on one side",
    ],
    [
      ["(", "Food", "and", "@Shop", ")"],
      "Put one pair of brackets around the patterns on one side",
    ],
    [["(", ")", "and", "@Shop"], "Put one pair of brackets around the patterns on one side"],
    [["(", "Food", "and", "@Shop"], "Put one pair of brackets around the patterns on one side"],
    [
      ["Food|Transport", "and", "@Shop"],
      'Ledger reads "|" beside "and" as or around the whole query, not within Food|Transport. Put brackets around it, as in ( Food|Transport ) and @Shop.',
    ],
    [
      ["@Shop", "and", "Food|Transport"],
      "Put brackets around it, as in @Shop and ( Food|Transport ).",
    ],
    [
      ["@Grocer|Rail"],
      'Ledger reads "|" in @Grocer|Rail as starting an account pattern, not another payee. Write each payee pattern as its own word, as in @Grocer @Rail.',
    ],
    [["@Grocer|@Rail"], "Write each payee pattern as its own word, as in @Grocer @Rail."],
    [
      ["@Grocer| @Rail"],
      'Ledger reads "|" in @Grocer| @Rail as or around the whole query, not within one payee pattern. Write each payee pattern as its own word, as in @Grocer @Rail.',
    ],
    [
      ["@(Grocer|Rail)"],
      'Ledger reads "|" in @(Grocer|Rail) as or between query terms, not within one payee pattern. Write each payee pattern as its own word, as in @Grocer @Rail.',
    ],
    [["@Grocer|"], "Write each payee pattern as its own word, as in @Grocer."],
    [["@|Rail"], "Write each payee pattern as its own word, as in @Rail."],
    [
      ["Food", "and", "(@Grocer|Rail)"],
      'Ledger reads "|" in (@Grocer|Rail) as starting an account pattern',
    ],
    [
      ["(", "Food", "Transport", ")", "and", "(", "@Grocer|Rail", "@Cafe", ")"],
      "Write each payee pattern as its own word, as in @Grocer @Rail.",
    ],
  ])("refuses %j", (words, message) => {
    expect(() => splitPayeePatterns(words)).toThrow(ReportArgsError);
    expect(() => splitPayeePatterns(words)).toThrow(message);
  });
});

describe("splitPayeePatterns with a query symbol in the middle of a payee word", () => {
  it.each([
    [["@Cafe@Rail"], "@", "@Cafe@Rail", "@Cafe.Rail"],
    [["@ Cafe!Rail"], "!", "@ Cafe!Rail", "@ Cafe.Rail"],
    [["Food", "and", "@Shop:@:x"], "@", "@Shop:@:x", "@Shop:.:x"],
  ])("refuses %j quoting the word as written", (words, symbol, written, instead) => {
    expect(() => splitPayeePatterns(words)).toThrow(ReportArgsError);
    expect(() => splitPayeePatterns(words)).toThrow(
      `Ledger reads "${symbol}" in ${written} as starting another query term, even after a backslash or inside [ ], so it cannot match a "${symbol}" in a payee. Write "." in its place to match any one character, as in ${instead}.`,
    );
  });
});

describe("joinPatternWords", () => {
  it.each([
    [[], [], []],
    [["Food", "Rail"], [], ["Food", "Rail"]],
    [[], ["Shop", "Cafe"], ["@Shop", "@Cafe"]],
    [["Food"], ["Shop"], ["Food", "and", "@Shop"]],
    [["Food|Transport"], ["Shop"], ["(", "Food|Transport", ")", "and", "@Shop"]],
    [["Food|Transport"], [], ["Food|Transport"]],
    [["Food", "Transport"], ["Shop"], ["(", "Food", "Transport", ")", "and", "@Shop"]],
    [["Food"], ["Shop", "Cafe"], ["Food", "and", "(", "@Shop", "@Cafe", ")"]],
    [
      ["Food", "Transport"],
      ["Shop", "Cafe"],
      ["(", "Food", "Transport", ")", "and", "(", "@Shop", "@Cafe", ")"],
    ],
  ])("writes %j and %j as %j, which splits back", (accounts, payees, words) => {
    expect(joinPatternWords({ accounts, payees })).toEqual(words);
    expect(splitPayeePatterns(words)).toEqual({ accounts, payees });
  });

  it("reads back without the whitespace ledger skips before a pattern", () => {
    const words = joinPatternWords({ accounts: [" Food"], payees: [" Grocer"] });
    expect(splitPayeePatterns(words)).toEqual({ accounts: ["Food"], payees: ["Grocer"] });
  });
});

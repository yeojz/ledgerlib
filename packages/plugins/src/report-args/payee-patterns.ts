import {
  alternativesOf,
  hasAlternatives,
  isQueryText,
  midWordMessage,
  withoutLeadingWhitespace,
} from "../account-pattern/account-pattern.js";
import { ReportArgsError } from "./report-args-error.js";

export type SplitPatterns = {
  readonly accounts: readonly string[];
  readonly payees: readonly string[];
};

const payeePrefix = "@";
const conjunction = "and";
const openBracket = "(";
const closeBracket = ")";

function isPayeeWord(word: string): boolean {
  return word.startsWith(payeePrefix);
}

function isBracket(word: string): boolean {
  return word === openBracket || word === closeBracket;
}

// Ledger splits a bracket off the word it is written against, and skips whitespace before each token it splits
// off. An escaped bracket is left in the word, where the pattern reader refuses it, because ledger reads `Food\)`
// as a broken regular expression.
function separateBrackets(word: string): readonly string[] {
  const token = withoutLeadingWhitespace(word);
  if (token.length > 1 && token.startsWith(openBracket)) {
    return [openBracket, ...separateBrackets(token.slice(1))];
  }
  if (token.length > 1 && token.endsWith(closeBracket) && !token.endsWith(`\\${closeBracket}`)) {
    return [...separateBrackets(token.slice(0, -1)), closeBracket];
  }
  return [token];
}

function joinWithAnd(left: readonly string[], right: readonly string[]): string {
  return `Put "and" between account patterns and payee patterns, as in ${left[0] ?? "Food"} and ${right[0] ?? "@Grocer"}.`;
}

function uniformGroup(words: readonly string[]): "accounts" | "payees" | undefined {
  if (words.length === 0) {
    return undefined;
  }
  const payees = words.filter(isPayeeWord).length;
  if (payees === 0) {
    return "accounts";
  }
  return payees === words.length ? "payees" : undefined;
}

// What ledger reads a payee word as matching: the text after the "@", without the whitespace it skips there.
function payeeTextOf(word: string): string {
  return withoutLeadingWhitespace(word.slice(payeePrefix.length));
}

// Ledger starts a new query term at a symbol within a payee word, so the word is quoted as the person wrote it.
// Query text such as "@@Rail" is left for the pattern reader, whose refusal comes first for the same pattern.
// A word that throws a ReportArgsError here is a request issue, as the "|" refusals are.
function refuseQuerySymbols(word: string): void {
  const text = payeeTextOf(word);
  if (isQueryText(text)) {
    return;
  }
  const message = midWordMessage(text, "payee", word.slice(0, word.length - text.length));
  if (message !== undefined) {
    throw new ReportArgsError(message);
  }
}

function checkedPayeesOf(words: readonly string[]): readonly string[] {
  for (const word of words) {
    refuseQuerySymbols(word);
  }
  return words.map(payeeTextOf);
}

const oneBracketPair = `Put one pair of brackets around the patterns on one side of "and", as in ( Food Transport ) and @Shop.`;

// One side of "and": a lone pattern, several patterns, or a pattern group in one pair of brackets.
function sidePatterns(side: readonly string[]): {
  readonly patterns: readonly string[];
  readonly grouped: boolean;
} {
  if (!side.some(isBracket)) {
    return { patterns: side, grouped: false };
  }
  const inner = side.slice(1, -1);
  if (
    side[0] !== openBracket ||
    side.at(-1) !== closeBracket ||
    inner.length === 0 ||
    inner.some(isBracket)
  ) {
    throw new ReportArgsError(oneBracketPair);
  }
  return { patterns: inner, grouped: true };
}

// Ledger's "|" is or around the whole query, so beside "and" a pattern with one is read only inside brackets.
function bracketed(patterns: readonly string[]): readonly string[] {
  return patterns.length > 1 || patterns.some(hasAlternatives)
    ? [openBracket, ...patterns, closeBracket]
    : patterns;
}

function isWholeTerm(term: string): boolean {
  return (
    term.replace(payeePrefix, "") !== "" &&
    !term.includes(openBracket) &&
    !term.includes(closeBracket)
  );
}

function readingOf(written: string, terms: readonly string[]): string {
  if (!terms.every(isWholeTerm)) {
    return `Ledger reads "|" in ${written} as or between query terms, not within one payee pattern.`;
  }
  return terms.every(isPayeeWord)
    ? `Ledger reads "|" in ${written} as or around the whole query, not within one payee pattern.`
    : `Ledger reads "|" in ${written} as starting an account pattern, not another payee.`;
}

// Ledger reads what follows a "|" in a payee pattern as an account pattern unless it starts with "@" again.
function refusePayeeAlternatives(given: readonly string[], words: readonly string[]): void {
  const payee = words.find((word) => isPayeeWord(word) && hasAlternatives(word));
  if (payee === undefined) {
    return;
  }
  const written = given.find((word) => word.includes(payee)) ?? payee;
  const terms = alternativesOf(payee);
  const separate = terms
    .map((term) => withoutLeadingWhitespace(term.replace(/^[@(]+/u, "")).replace(/\)+$/u, ""))
    .filter((term) => term !== "")
    .map((term) => `${payeePrefix}${term}`);
  throw new ReportArgsError(
    `${readingOf(written, terms)} Write each payee pattern as its own word, as in ${separate.length === 0 ? "@Grocer @Rail" : separate.join(" ")}.`,
  );
}

function exampleOf(left: readonly string[], right: readonly string[]): string {
  return [...bracketed(left), conjunction, ...bracketed(right)].join(" ");
}

/**
 * Splits report patterns into account patterns and payee patterns, written `@PATTERN` as ledger writes them.
 * Ledger reads account and payee patterns side by side as either one matching, so a mix is refused unless one
 * `and` joins account patterns to payee patterns, which ledger reads as both matching. Ledger's `and` binds only
 * the two words beside it, so several patterns on one side are read only inside brackets, which ledger reads as
 * any one of them matching.
 */
export function splitPayeePatterns(given: readonly string[]): SplitPatterns {
  const words = given.flatMap(separateBrackets);
  refusePayeeAlternatives(given, words);
  const joins = words.filter((word) => word === conjunction).length;
  if (joins > 1) {
    throw new ReportArgsError(
      `"and" can be given only once, between account patterns and payee patterns. Remove the others.`,
    );
  }
  if (words.length === 0) {
    return { accounts: [], payees: [] };
  }
  if (joins === 0) {
    if (words.some(isBracket)) {
      throw new ReportArgsError(
        `Brackets are read only around the patterns on one side of "and", as in ( Food Transport ) and @Shop. Leave them out otherwise.`,
      );
    }
    const group = uniformGroup(words);
    if (group === undefined) {
      const account = words.find((word) => !isPayeeWord(word)) ?? "";
      const payee = words.find(isPayeeWord) ?? "";
      throw new ReportArgsError(
        `Ledger reads ${account} ${payee} as postings to ${account} or paid to ${payee.slice(payeePrefix.length)}. ${joinWithAnd([account], [payee])}`,
      );
    }
    return group === "payees"
      ? { accounts: [], payees: checkedPayeesOf(words) }
      : { accounts: words, payees: [] };
  }
  const at = words.indexOf(conjunction);
  const left = sidePatterns(words.slice(0, at));
  const right = sidePatterns(words.slice(at + 1));
  const leftGroup = uniformGroup(left.patterns);
  const rightGroup = uniformGroup(right.patterns);
  if (leftGroup === undefined || rightGroup === undefined || leftGroup === rightGroup) {
    throw new ReportArgsError(
      joinWithAnd(
        left.patterns.filter((word) => !isPayeeWord(word)),
        right.patterns.filter(isPayeeWord),
      ),
    );
  }
  const ungroupedAlternative = [left, right].find(
    (side) => !side.grouped && side.patterns.length === 1 && side.patterns.some(hasAlternatives),
  );
  if (ungroupedAlternative !== undefined) {
    const example = exampleOf(left.patterns, right.patterns);
    throw new ReportArgsError(
      `Ledger reads "|" beside "and" as or around the whole query, not within ${ungroupedAlternative.patterns.join("")}. Put brackets around it, as in ${example}.`,
    );
  }
  if (
    (!left.grouped && left.patterns.length > 1) ||
    (!right.grouped && right.patterns.length > 1)
  ) {
    const pair = `${left.patterns.at(-1) ?? ""} and ${right.patterns[0] ?? ""}`;
    const example = exampleOf(left.patterns, right.patterns);
    throw new ReportArgsError(
      `Ledger reads "and" as joining only ${pair}, the patterns beside it, and reads the others as alternatives. Put brackets around the patterns on each side, as in ${example}.`,
    );
  }
  return leftGroup === "accounts"
    ? { accounts: left.patterns, payees: checkedPayeesOf(right.patterns) }
    : { accounts: right.patterns, payees: checkedPayeesOf(left.patterns) };
}

/**
 * Writes account and payee patterns as words that `splitPayeePatterns` reads back to patterns that match the same:
 * any account, paid to any payee. Whitespace ledger skips before a pattern is not kept.
 */
export function joinPatternWords({ accounts, payees }: SplitPatterns): readonly string[] {
  const payeeWords = payees.map((payee) => `${payeePrefix}${payee}`);
  if (accounts.length === 0 || payeeWords.length === 0) {
    return [...accounts, ...payeeWords];
  }
  return [...bracketed(accounts), conjunction, ...bracketed(payeeWords)];
}

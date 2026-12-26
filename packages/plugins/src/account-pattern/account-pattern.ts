export type AccountMatcher = (account: string) => boolean;

/** Whether a transaction's payee matches. */
export type PayeeMatcher = (payee: string) => boolean;

type PatternKind = {
  readonly noun: "account" | "payee";
  readonly empty: string;
  readonly matchInstead: string;
  readonly named: string;
  // Ledger reads a "|" as or between two query terms, and a term without "@" is an account pattern.
  readonly alternatives: "read" | "refused";
  // The resolved display marker ":@:" appears only in account names, so only an account pattern
  // reads it as text; ledger starts a new term at its "@" in either.
  readonly resolvedMarker: "read" | "refused";
};

const accountKind: PatternKind = {
  noun: "account",
  empty:
    "An account pattern is empty. Remove it, or type part of an account name such as checking.",
  matchInstead: "the account name",
  named: "an account name",
  alternatives: "read",
  resolvedMarker: "read",
};

const payeeKind: PatternKind = {
  noun: "payee",
  empty: "A payee pattern is empty. Remove it, or type part of a payee such as grocer.",
  matchInstead: "the payee",
  named: "a payee",
  alternatives: "refused",
  resolvedMarker: "refused",
};

const kinds = { account: accountKind, payee: payeeKind };

export class AccountPatternError extends Error {
  readonly pattern: string;

  constructor(pattern: string, message: string) {
    super(message);
    this.name = "AccountPatternError";
    this.pattern = pattern;
  }
}

// Ledger reads these as its query language; refusing them beats silently matching them as account text.
const queryWords: ReadonlySet<string> = new Set([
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
]);

// Ledger treats these as query grouping and conjunction anywhere in an argument, not only at the start.
const queryAnywhere: readonly string[] = ["(", ")", "&"];

// Ledger also starts a new query term at these within a word, even after a backslash or inside a character class.
const queryWithinWord: readonly string[] = ["@", "%", "=", "#", "/", "!"];

const queryPrefixes: readonly string[] = [...queryWithinWord, "(", ")", "&", "|"];

const resolvedMarker = ":@:";

// A segment "@" is the resolved display marker, which ledgerlib reads as account text.
function isQueryWithinWord(pattern: string, index: number, kind: PatternKind): boolean {
  const character = pattern.charAt(index);
  return (
    queryWithinWord.includes(character) &&
    !(
      kind.resolvedMarker === "read" &&
      character === "@" &&
      pattern.slice(index - 1, index + 2) === resolvedMarker
    )
  );
}

// Ledger removes one level of backslash escaping before it compiles the expression.
function removeOneEscapeLevel(pattern: string): string {
  let result = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern.charAt(index);
    if (character !== "\\") {
      result += character;
      continue;
    }
    index += 1;
    if (index >= pattern.length) {
      throw new AccountPatternError(
        pattern,
        `"${pattern}" ends in a backslash that has nothing to escape. Remove it, or to match one backslash write four: \\\\\\\\.`,
      );
    }
    result += pattern.charAt(index);
  }
  return result;
}

const alternativeSeparator = "|";

/** Whether ledger reads the pattern as several query terms joined by its or. */
export function hasAlternatives(pattern: string): boolean {
  return pattern.includes(alternativeSeparator);
}

/** The text ledger reads a query term as: it skips space, tab, LF and CR before a term, and keeps them after. */
export function withoutLeadingWhitespace(term: string): string {
  return term.replace(/^[ \t\n\r]+/u, "");
}

/** The query terms ledger reads a pattern as, split at each "|". */
export function alternativesOf(pattern: string): readonly string[] {
  return pattern.split(alternativeSeparator).map(withoutLeadingWhitespace);
}

function indicesOf(text: string): readonly number[] {
  return Array.from({ length: text.length }, (_unused, index) => index);
}

function isQuerySyntax(term: string): boolean {
  return (
    queryWords.has(term.toLowerCase()) ||
    queryAnywhere.some((symbol) => term.includes(symbol)) ||
    queryPrefixes.some((prefix) => term.startsWith(prefix))
  );
}

// After one level of escaping is removed, a run of n backslashes leaves floor(n / 2), so a dot written after the
// run is escaped in the expression when that is odd; dropping two backslashes keeps the dot a wildcard.
function withUnescapedEnd(written: string): string {
  const backslashes = written.length - written.replace(/\\+$/u, "").length;
  return Math.floor(backslashes / 2) % 2 === 1 ? written.slice(0, -2) : written;
}

// A vertical tab or form feed is invisible, so a message that quotes a pattern names it.
function visibly(text: string): string {
  return text.replaceAll("\v", "<vertical tab>").replaceAll("\f", "<form feed>");
}

// The pattern with each query symbol that starts a term within a word written as a dot.
function withDotsForQuerySymbols(pattern: string, kind: PatternKind): string {
  return indicesOf(pattern).reduce(
    (written, index) =>
      isQueryWithinWord(pattern, index, kind)
        ? `${withUnescapedEnd(written)}.`
        : `${written}${pattern.charAt(index)}`,
    "",
  );
}

/**
 * Why ledger cannot read the pattern as one, or undefined when no query symbol starts a term within it.
 * `typedBefore` is what the person typed before the pattern, such as the "@" of a payee word, so the message
 * quotes and recommends words they wrote.
 */
export function midWordMessage(
  pattern: string,
  kindName: PatternKind["noun"],
  typedBefore: string,
): string | undefined {
  const kind = kinds[kindName];
  const at = indicesOf(pattern).find((index) => isQueryWithinWord(pattern, index, kind));
  if (at === undefined) {
    return undefined;
  }
  const symbol = pattern.charAt(at);
  const quoted = visibly(typedBefore + pattern);
  const reading = `Ledger reads "${symbol}" in ${quoted} as starting another query term, even after a backslash or inside [ ], so it cannot match a "${symbol}" in ${kind.named}.`;
  // A dot inside [ ] matches only a dot, so no replacement is written out for a pattern with a character class.
  if (pattern.includes("[")) {
    return `${reading} Write "." in its place to match any one character, and, where the symbol is inside a [ ], in place of the whole [ ].`;
  }
  return `${reading} Write "." in its place to match any one character, as in ${visibly(typedBefore + withDotsForQuerySymbols(pattern, kind))}.`;
}

function refuseQueryWithinWord(pattern: string, kind: PatternKind): void {
  const message = midWordMessage(pattern, kind.noun, "");
  if (message !== undefined) {
    throw new AccountPatternError(pattern, message);
  }
}

function endsInEscape(term: string): boolean {
  const backslashes = term.length - term.replace(/\\+$/u, "").length;
  return backslashes % 2 === 1;
}

function compileTerm(pattern: string, term: string, kind: PatternKind): RegExp {
  const expression = removeOneEscapeLevel(term);
  try {
    return new RegExp(expression, "iu");
  } catch {
    throw new AccountPatternError(
      pattern,
      `"${pattern}" is not a valid ${kind.noun} pattern. Check the brackets and special characters, or escape them with a backslash.`,
    );
  }
}

/** Whether ledger reads the pattern, or a side of its "|", as a query word or symbol rather than a pattern. */
export function isQueryText(pattern: string): boolean {
  return isQuerySyntax(pattern) || alternativesOf(pattern).some(isQuerySyntax);
}

// Ledger splits a pattern at every "|" before it compiles any of it, so each side is read as a pattern of its own.
function compilePattern(pattern: string, kind: PatternKind): readonly RegExp[] {
  const terms = alternativesOf(pattern);
  if (isQueryText(pattern)) {
    throw new AccountPatternError(
      pattern,
      `"${pattern}" is read as a query word or symbol, and only ${kind.noun} patterns are supported. Remove it, or match ${kind.matchInstead} instead.`,
    );
  }
  refuseQueryWithinWord(pattern, kind);
  const [only, ...others] = terms;
  if (only === "" && others.length === 0) {
    throw new AccountPatternError(pattern, kind.empty);
  }
  if (only !== undefined && others.length === 0) {
    return [compileTerm(pattern, only, kind)];
  }
  if (kind.alternatives === "refused") {
    throw new AccountPatternError(
      pattern,
      `"${pattern}" has a "|", which ledger reads as starting an account pattern, not another payee. Give each payee pattern on its own: ${terms.join(", ")}.`,
    );
  }
  if (terms.includes("")) {
    throw new AccountPatternError(
      pattern,
      `"${pattern}" has nothing after a "|". Ledger reads "|" as or, so put a pattern on each side of it.`,
    );
  }
  if (terms.slice(0, -1).some(endsInEscape)) {
    throw new AccountPatternError(
      pattern,
      `Ledger reads every "|" as or, even after a backslash, so "${pattern}" cannot match a "|" in a name. Remove the backslash to match either side.`,
    );
  }
  return terms.map((term) => compileTerm(pattern, term, kind));
}

/**
 * Matching runs on JavaScript's backtracking `RegExp` and is not bounded in time: a pattern such as
 * `a+a+a+a+a+$` can run for seconds on a long account name. A host that takes patterns from someone
 * else runs each call on its own thread with a deadline, because a running match cannot be interrupted.
 */
export function createAccountMatcher(patterns: readonly string[]): AccountMatcher {
  return matcherOf(patterns, accountKind);
}

const anyText = (): boolean => true;

/** Matches every payee: what no payee patterns give, the same function each time, so a report that is given it reads no payee. */
export const anyPayee: PayeeMatcher = anyText;

/** Reads payee patterns by the same rules as account patterns, except that a `|` is refused. */
export function createPayeeMatcher(patterns: readonly string[]): PayeeMatcher {
  return matcherOf(patterns, payeeKind);
}

function matcherOf(patterns: readonly string[], kind: PatternKind): (text: string) => boolean {
  const expressions = patterns.flatMap((pattern) => compilePattern(pattern, kind));
  if (expressions.length === 0) {
    return anyText;
  }
  return (text) => expressions.some((expression) => expression.test(text));
}

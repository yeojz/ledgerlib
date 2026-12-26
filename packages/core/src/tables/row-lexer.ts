// The lexer: splits a journal into tokens written into typed-array columns for the tree table,
// and reads an amount over bare text for parseAmount and the price reader.
import type { DecimalMark } from "../amount/commodity-style.js";
import { TOKEN_KIND, type TokenKind } from "./row-kinds.js";

/** Words that open a block ledger ignores; each is closed by `end` and either closer word. */
export type BlockOpener = "comment" | "test";

const BLOCK_OPENERS: readonly BlockOpener[] = ["comment", "test"];

const BLOCK_CLOSERS = ["end comment", "end test"] as const;

/** Whether a lot note's text is `(@)` or `(@@)`, blanks inside the parentheses allowed. */
export const isVirtualCostNote = (text: string): boolean =>
  text.startsWith("(") && text.endsWith(")") && ["@", "@@"].includes(text.slice(1, -1).trim());

type Block = "transaction" | "directive" | "comment-block" | "none";

/** Lexed tokens as parallel columns; the first `count` are in use. */
export type TokenColumns = {
  kind: Uint8Array;
  start: Uint32Array;
  end: Uint32Array;
  count: number;
};

type Emitter = {
  readonly source: string;
  readonly tokens: TokenColumns;
  /** The mark the next amount's decimals start with. */
  decimalMark: DecimalMark;
  /** Whether an amount has been lexed yet. */
  amountSeen: boolean;
};

/**
 * A line that declares a journal's number format, where the lexer's decimal mark changes: ledger's
 * `--decimal-comma` line, or the `#ledgerlib config decimal-mark full-stop` line.
 */
export type MarkSwitch = {
  readonly start: number;
  readonly end: number;
  /** The mark from this line on: its own, or the first declaration's when it contradicts that. */
  readonly mark: DecimalMark;
  readonly declaredBy: "line" | "tag";
  /**
   * Where it stands: in the frontmatter, before every entry other than a comment or a comment
   * block; after an amount or an include line; or after another entry, with neither before it.
   */
  readonly placement: "frontmatter" | "after-amount" | "after-entry";
};

/** Whether a line of `text` is the `#ledgerlib config decimal-mark full-stop` declaration. */
export const isFullStopLine = (text: string): boolean => fullStopLine.test(text);

/** The decimal mark at `offset`: the mark of the last switch before it, or `initial`. */
export const decimalMarkAt = (
  initial: DecimalMark,
  switches: readonly MarkSwitch[],
  offset: number,
): DecimalMark => {
  let mark = initial;
  for (const each of switches) {
    if (each.start > offset) {
      break;
    }
    mark = each.mark;
  }
  return mark;
};

/** Ledger's option line that reads every later amount with a decimal comma. */
export const decimalCommaKeyword = "--decimal-comma";

const fullStopLine = /^#ledgerlib[ \t]+config[ \t]+decimal-mark[ \t]+full-stop[ \t]*$/;

/** Whether the line `[start, end)` is ledger's `--decimal-comma` line, blanks after it allowed. */
const isDecimalCommaLine = (source: string, start: number, end: number): boolean =>
  source.startsWith(decimalCommaKeyword, start) &&
  skipBlanks(source, start + decimalCommaKeyword.length, end) === end;

function grow(tokens: TokenColumns): void {
  const capacity = tokens.kind.length * 2;
  const kind = new Uint8Array(capacity);
  kind.set(tokens.kind);
  const start = new Uint32Array(capacity);
  start.set(tokens.start);
  const end = new Uint32Array(capacity);
  end.set(tokens.end);
  tokens.kind = kind;
  tokens.start = start;
  tokens.end = end;
}

// Characters that end an unquoted commodity (ledger 3 manual §4.5.1 plus the
// ledger 3.4.1 binary, which rejects digits and operator punctuation).
const NON_COMMODITY_CHARACTERS = '0123456789.,;:?!-+*/^&|=<>[](){}@~"\\';

const COMMENT_LEADS = new Set([";", "#", "%", "|", "*"]);

const BYTE_ORDER_MARK = "\uFEFF";

const isBlank = (character: string | undefined): boolean => character === " " || character === "\t";

const isDigit = (character: string | undefined): boolean =>
  character !== undefined && character >= "0" && character <= "9";

const isControlCharacter = (character: string): boolean => character < " ";

const isCommodityCharacter = (character: string | undefined): boolean =>
  character !== undefined &&
  !isBlank(character) &&
  !isControlCharacter(character) &&
  !NON_COMMODITY_CHARACTERS.includes(character);

const isLetter = (character: string): boolean => {
  const codePoint = character.codePointAt(0);
  return codePoint !== undefined && /^\p{L}$/u.test(String.fromCodePoint(codePoint));
};

const emit = (emitter: Emitter, kind: TokenKind, start: number, end: number): void => {
  if (end <= start) {
    return;
  }
  const { tokens } = emitter;
  if (tokens.count === tokens.kind.length) {
    grow(tokens);
  }
  tokens.kind[tokens.count] = TOKEN_KIND[kind];
  tokens.start[tokens.count] = start;
  tokens.end[tokens.count] = end;
  tokens.count += 1;
};

const skipBlanks = (source: string, from: number, end: number): number => {
  let position = from;
  while (position < end && isBlank(source[position])) {
    position += 1;
  }
  return position;
};

const skipWhile = (
  source: string,
  from: number,
  end: number,
  accepts: (character: string | undefined) => boolean,
): number => {
  let position = from;
  while (position < end && accepts(source[position])) {
    position += 1;
  }
  return position;
};

/** Index of the first `character` in `[from, end)`, or -1; unlike `indexOf` it never reads past the line. */
const indexOfWithin = (source: string, character: string, from: number, end: number): number => {
  for (let position = from; position < end; position += 1) {
    if (source[position] === character) {
      return position;
    }
  }
  return -1;
};

const trimBlanksBackTo = (source: string, floor: number, end: number): number => {
  let position = end;
  while (position > floor && isBlank(source[position - 1])) {
    position -= 1;
  }
  return position;
};

const isHardSeparatorAt = (source: string, position: number): boolean =>
  source[position] === "\t" || (source[position] === " " && isBlank(source[position + 1]));

/** Index of the first hard separator (§5.6) at or after `from`, or `end`. */
const findHardSeparator = (source: string, from: number, end: number): number => {
  for (let position = from; position < end; position += 1) {
    if (isHardSeparatorAt(source, position)) {
      return position;
    }
  }
  return end;
};

/** Start of a `;` comment that follows a hard separator, or `end` if none. */
const findNoteStart = (source: string, from: number, end: number): number => {
  let separator = findHardSeparator(source, from, end);
  while (separator < end) {
    const afterBlanks = skipBlanks(source, separator, end);
    if (source[afterBlanks] === ";") {
      return afterBlanks;
    }
    separator = findHardSeparator(source, afterBlanks, end);
  }
  return end;
};

const lexComment = (emitter: Emitter, start: number, end: number): void => {
  emit(emitter, "comment", start, end);
};

/** Text of `textKind` up to a hard-separated note, then whitespace and the note. */
const lexTextAndNote = (
  emitter: Emitter,
  textKind: TokenKind,
  start: number,
  end: number,
): void => {
  if (emitter.source[start] === ";") {
    lexComment(emitter, start, end);
    return;
  }
  const noteStart = findNoteStart(emitter.source, start, end);
  const textEnd = trimBlanksBackTo(emitter.source, start, noteStart);
  emit(emitter, textKind, start, textEnd);
  emit(emitter, "whitespace", textEnd, noteStart);
  lexComment(emitter, noteStart, end);
};

const findClosingParenthesis = (source: string, start: number, end: number): number => {
  const closing = indexOfWithin(source, ")", start, end);
  return closing === -1 ? -1 : closing + 1;
};

const lexTransactionHeader = (emitter: Emitter, start: number, end: number): void => {
  const { source } = emitter;
  let position = skipWhile(source, start, end, (character) => !isBlank(character));
  emit(emitter, "date", start, position);

  const skip = (): void => {
    const next = skipBlanks(source, position, end);
    emit(emitter, "whitespace", position, next);
    position = next;
  };
  skip();

  if (source[position] === "*" || source[position] === "!") {
    emit(emitter, "status", position, position + 1);
    position += 1;
    skip();
  }

  if (source[position] === "(") {
    const codeEnd = findClosingParenthesis(source, position, end);
    if (codeEnd !== -1) {
      emit(emitter, "code", position, codeEnd);
      position = codeEnd;
      skip();
    }
  }

  lexTextAndNote(emitter, "payee", position, end);
};

/**
 * A periodic transaction's header: the `~` mark, any blanks, and the period to its last non-blank.
 * Ledger reads the whole rest of the line as the period, so nothing in it, a `;` included, ends it.
 */
const lexPeriodicHeader = (emitter: Emitter, start: number, end: number): void => {
  const { source } = emitter;
  const periodStart = skipBlanks(source, start + 1, end);
  const periodEnd = trimBlanksBackTo(source, periodStart, end);
  emit(emitter, "periodic-marker", start, start + 1);
  emit(emitter, "whitespace", start + 1, periodStart);
  emit(emitter, "period", periodStart, periodEnd);
  emit(emitter, "whitespace", periodEnd, end);
};

const isBlockOpener = (word: string): boolean => BLOCK_OPENERS.some((opener) => opener === word);

/** The closer word that starts at `start` (a prefix match, as in ledger), if any. */
const closerAt = (source: string, start: number): string | undefined =>
  BLOCK_CLOSERS.find((closer) => source.startsWith(closer, start));

/** The opener word, its trimmed rest as one argument, and the blanks around it. */
const lexBlockOpener = (emitter: Emitter, start: number, wordEnd: number, end: number): void => {
  const { source } = emitter;
  emit(emitter, "block-open", start, wordEnd);
  const argumentStart = skipBlanks(source, wordEnd, end);
  const argumentEnd = trimBlanksBackTo(source, argumentStart, end);
  emit(emitter, "whitespace", wordEnd, argumentStart);
  emit(emitter, "argument", argumentStart, argumentEnd);
  emit(emitter, "whitespace", argumentEnd, end);
};

/** The closer word, then everything after it as one opaque token. */
const lexBlockCloser = (emitter: Emitter, start: number, closer: string, end: number): void => {
  emit(emitter, "block-close", start, start + closer.length);
  emit(emitter, "block-text", start + closer.length, end);
};

const lexKeywordLineAt = (
  emitter: Emitter,
  start: number,
  keywordEnd: number,
  end: number,
): void => {
  const { source } = emitter;
  emit(emitter, "keyword", start, keywordEnd);
  const argumentStart = skipBlanks(source, keywordEnd, end);
  emit(emitter, "whitespace", keywordEnd, argumentStart);
  if (argumentStart < end) {
    lexTextAndNote(emitter, "argument", argumentStart, end);
  }
};

const lexKeywordLine = (emitter: Emitter, start: number, end: number): void => {
  const keywordEnd = skipWhile(emitter.source, start, end, (character) => !isBlank(character));
  lexKeywordLineAt(emitter, start, keywordEnd, end);
};

/** The group mark that goes with each decimal mark. */
export const groupMarkOf = (decimalMark: DecimalMark): "," | "." =>
  decimalMark === "." ? "," : ".";

/** Number: a digit, then digits and group marks, optionally the decimal mark and digits. */
const findNumberEnd = (
  source: string,
  start: number,
  end: number,
  decimalMark: DecimalMark,
): number => {
  if (!isDigit(source[start])) {
    return start;
  }
  const groupMark = groupMarkOf(decimalMark);
  let position = skipWhile(
    source,
    start,
    end,
    (character) => isDigit(character) || character === groupMark,
  );
  if (source[position] === decimalMark && isDigit(source[position + 1])) {
    position = skipWhile(source, position + 1, end, isDigit);
  }
  return position;
};

/** Lexes an amount at `start`; returns its end, or `start` when none lexes. */
const lexAmount = (emitter: Emitter, start: number, end: number): number => {
  const { source } = emitter;
  const mark = emitter.tokens.count;
  const fail = (): number => {
    emitter.tokens.count = mark;
    return start;
  };
  const lexSign = (from: number): number => {
    if (source[from] === "-") {
      emit(emitter, "sign", from, from + 1);
      return from + 1;
    }
    return from;
  };

  let position = lexSign(start);

  if (isDigit(source[position])) {
    const numberEnd = findNumberEnd(source, position, end, emitter.decimalMark);
    emit(emitter, "number", position, numberEnd);
    emitter.amountSeen = true;
    const commodityStart = skipBlanks(source, numberEnd, end);
    const commodityEnd = skipWhile(source, commodityStart, end, isCommodityCharacter);
    if (commodityEnd > commodityStart) {
      emit(emitter, "whitespace", numberEnd, commodityStart);
      emit(emitter, "commodity", commodityStart, commodityEnd);
      return commodityEnd;
    }
    return numberEnd;
  }

  const commodityEnd = skipWhile(source, position, end, isCommodityCharacter);
  if (commodityEnd === position) {
    return fail();
  }
  emit(emitter, "commodity", position, commodityEnd);
  position = skipBlanks(source, commodityEnd, end);
  emit(emitter, "whitespace", commodityEnd, position);
  position = lexSign(position);
  const numberEnd = findNumberEnd(source, position, end, emitter.decimalMark);
  if (numberEnd === position) {
    return fail();
  }
  emit(emitter, "number", position, numberEnd);
  emitter.amountSeen = true;
  return numberEnd;
};

/**
 * The tokens of the amount that starts `text`, read as a posting reads its amount: a sign, a
 * commodity, blanks and a number, in either order. None when no amount starts the text.
 */
export const amountTokensOf = (text: string, decimalMark: DecimalMark): TokenColumns => {
  const emitter: Emitter = {
    source: text,
    tokens: {
      kind: new Uint8Array(8),
      start: new Uint32Array(8),
      end: new Uint32Array(8),
      count: 0,
    },
    decimalMark,
    amountSeen: false,
  };
  lexAmount(emitter, 0, text.length);
  return emitter.tokens;
};

/** Whether `text` is a whole unquoted commodity, by the same rule the lexer applies to amounts. */
export const isCommodityWord = (text: string): boolean =>
  text.length > 0 && [...text].every(isCommodityCharacter);

/** The length of the amount that starts `text`, or 0 when none does. */
export const measureAmount = (text: string, decimalMark: DecimalMark): number => {
  const tokens = amountTokensOf(text, decimalMark);
  return tokens.count === 0 ? 0 : (tokens.end[tokens.count - 1] ?? 0);
};

const isPriceFieldEnd = (source: string, position: number, end: number): boolean =>
  position >= end || isBlank(source[position]);

/**
 * Lexes `P DATE [TIME] COMMODITY PRICE [; note]` into one token per field. Ledger
 * takes any line that starts with an uppercase P as a price, so the keyword is the
 * P alone and no blank is needed after it. A line that does not fit becomes a plain
 * keyword line, so the parser can say what is wrong.
 */
const lexPriceLine = (emitter: Emitter, start: number, end: number): void => {
  const { source } = emitter;
  const mark = emitter.tokens.count;
  let position = start;
  const skip = (): void => {
    const next = skipBlanks(source, position, end);
    emit(emitter, "whitespace", position, next);
    position = next;
  };
  const word = (kind: TokenKind): void => {
    const wordEnd = skipWhile(source, position, end, (character) => !isBlank(character));
    emit(emitter, kind, position, wordEnd);
    position = wordEnd;
  };
  const unreadable = (): void => {
    emitter.tokens.count = mark;
    lexKeywordLineAt(emitter, start, start + 1, end);
  };

  emit(emitter, "keyword", position, position + 1);
  position += 1;
  skip();
  if (position >= end) {
    unreadable();
    return;
  }
  word("date");
  skip();
  if (isDigit(source[position])) {
    word("time");
    skip();
  }
  const commodityEnd = skipWhile(source, position, end, isCommodityCharacter);
  if (commodityEnd === position || !isPriceFieldEnd(source, commodityEnd, end)) {
    unreadable();
    return;
  }
  emit(emitter, "commodity", position, commodityEnd);
  position = commodityEnd;
  skip();
  const amountEnd = lexAmount(emitter, position, end);
  if (amountEnd === position) {
    unreadable();
    return;
  }
  position = amountEnd;
  skip();
  if (position < end && source[position] !== ";") {
    unreadable();
    return;
  }
  lexComment(emitter, position, end);
};

/** End of a `[date]` token; an unclosed one stops before a `;` so the comment stays a comment. */
const findLotDateEnd = (source: string, start: number, end: number): number => {
  const closing = indexOfWithin(source, "]", start, end);
  if (closing !== -1) {
    return closing + 1;
  }
  const semicolon = indexOfWithin(source, ";", start, end);
  return trimBlanksBackTo(source, start, semicolon === -1 ? end : semicolon);
};

/** End of a `(note)` token. A note opened by `((` closes at its balanced `))`; an unclosed one runs to the end of the text. */
const findLotNoteEnd = (source: string, start: number, end: number): number => {
  const balanced = source[start + 1] === "(";
  let depth = 0;
  for (let position = start; position < end; position += 1) {
    if (source[position] === "(") {
      depth += 1;
    } else if (source[position] === ")") {
      depth -= 1;
      if (!balanced || depth === 0) {
        return position + 1;
      }
    }
  }
  return trimBlanksBackTo(source, start, end);
};

const isPriceLeader = (kind: TokenKind | undefined): boolean =>
  kind === "lot-open" || kind === "fixation" || kind === "cost-marker";

/** Lexes a price at `start`: an amount, or a bare commodity so the parser can ask for the number. */
const lexPrice = (emitter: Emitter, start: number, end: number): number => {
  const amountEnd = lexAmount(emitter, start, end);
  if (amountEnd > start) {
    return amountEnd;
  }
  const commodityEnd = skipWhile(emitter.source, start, end, isCommodityCharacter);
  emit(emitter, "commodity", start, commodityEnd);
  return commodityEnd;
};

/**
 * Lexes what follows a posting amount: lot price, lot date, lot note and cost
 * fields, then a `;` note. An amount is lexed only where a price may stand, and
 * text that fits nowhere is invalid to the end of the line.
 */
const lexPostingTail = (emitter: Emitter, start: number, end: number): void => {
  const { source } = emitter;
  let position = start;
  let acceptsFixation = false;
  let expectsAmount = false;
  const take = (kind: TokenKind, tokenEnd: number): void => {
    emit(emitter, kind, position, tokenEnd);
    acceptsFixation = kind === "lot-open" || kind === "cost-marker";
    expectsAmount =
      isPriceLeader(kind) ||
      (kind === "lot-note" && isVirtualCostNote(source.slice(position, tokenEnd)));
    position = tokenEnd;
  };
  while (position < end) {
    const character = source[position];
    if (isBlank(character)) {
      const next = skipBlanks(source, position, end);
      emit(emitter, "whitespace", position, next);
      position = next;
    } else if (character === ";") {
      lexComment(emitter, position, end);
      return;
    } else if (character === "{") {
      take("lot-open", position + 1);
    } else if (character === "}") {
      take("lot-close", position + 1);
    } else if (character === "@") {
      take("cost-marker", source[position + 1] === "@" ? position + 2 : position + 1);
    } else if (character === "[") {
      take("lot-date", findLotDateEnd(source, position, end));
    } else if (character === "(") {
      take("lot-note", findLotNoteEnd(source, position, end));
    } else if (character === "=" && acceptsFixation) {
      take("fixation", position + 1);
    } else {
      const amountEnd = expectsAmount ? lexPrice(emitter, position, end) : position;
      if (amountEnd === position) {
        emit(emitter, "invalid", position, end);
        return;
      }
      acceptsFixation = false;
      expectsAmount = false;
      position = amountEnd;
    }
  }
};

const lexPosting = (emitter: Emitter, start: number, end: number): void => {
  const { source } = emitter;
  const accountEnd = trimBlanksBackTo(source, start, findHardSeparator(source, start, end));
  emit(emitter, "account", start, accountEnd);

  const position = skipBlanks(source, accountEnd, end);
  emit(emitter, "whitespace", accountEnd, position);
  if (position >= end) {
    return;
  }
  if (source[position] === ";") {
    lexComment(emitter, position, end);
    return;
  }
  const amountEnd = lexAmount(emitter, position, end);
  if (amountEnd === position) {
    emit(emitter, "invalid", position, end);
    return;
  }
  lexPostingTail(emitter, amountEnd, end);
};

const lexIndentedLine = (emitter: Emitter, block: Block, start: number, end: number): void => {
  const { source } = emitter;
  const contentStart = skipBlanks(source, start, end);
  emit(emitter, "whitespace", start, contentStart);
  if (contentStart >= end) {
    return;
  }
  if (source[contentStart] === ";") {
    lexComment(emitter, contentStart, end);
  } else if (block === "directive") {
    lexKeywordLine(emitter, contentStart, end);
  } else {
    lexPosting(emitter, contentStart, end);
  }
};

const lexCommentBlockLine = (emitter: Emitter, start: number, end: number): Block => {
  const closer = closerAt(emitter.source, start);
  if (closer !== undefined) {
    lexBlockCloser(emitter, start, closer, end);
    return "none";
  }
  emit(emitter, "block-text", start, end);
  return "comment-block";
};

/** The spellings of an include line's keyword that a reading of parts lexes as one; `parse(text)` lexes only the first. */
const OTHER_INCLUDE_SPELLINGS: ReadonlySet<string> = new Set(["!include", "@include"]);

/**
 * The end of the include keyword that starts the line at `start`, or -1 when the line does not
 * start with one. `!include` and `@include` count only with `otherSpellings`.
 */
export const includeKeywordEndAt = (
  source: string,
  start: number,
  end: number,
  otherSpellings: boolean,
): number => {
  const first = source[start];
  // Most keyword lines are not include lines, so only a line that may be one is sliced.
  if (first !== "i" && !(otherSpellings && (first === "!" || first === "@"))) {
    return -1;
  }
  let keywordEnd = skipWhile(source, start, end, (character) => !isBlank(character));
  // Trailing CRs end the line, not the keyword, as ledger reads `include` followed by a CR.
  while (keywordEnd > start && source[keywordEnd - 1] === "\r") {
    keywordEnd -= 1;
  }
  const word = source.slice(start, keywordEnd);
  if (word === "include" || (otherSpellings && OTHER_INCLUDE_SPELLINGS.has(word))) {
    return keywordEnd;
  }
  return -1;
};

/**
 * The half-open range of an include line's path: the rest of the line after its keyword, with
 * blanks at its start and trailing blanks and CRs at its end removed, as ledger 3.4.1 reads
 * `include a.journal` followed by a CR with no LF, by CRs before an LF, or by a CR and a blank.
 */
export const includePathRangeOf = (
  source: string,
  keywordEnd: number,
  end: number,
): readonly [number, number] => {
  const pathStart = skipBlanks(source, keywordEnd, end);
  let pathEnd = end;
  while (pathEnd > pathStart && (isBlank(source[pathEnd - 1]) || source[pathEnd - 1] === "\r")) {
    pathEnd -= 1;
  }
  return [pathStart, pathEnd];
};

/** An include line: its keyword, then its path as one argument token, `;` and inner blanks included, as ledger reads it. */
const lexIncludeLine = (emitter: Emitter, start: number, keywordEnd: number, end: number): void => {
  const [pathStart, pathEnd] = includePathRangeOf(emitter.source, keywordEnd, end);
  emit(emitter, "keyword", start, keywordEnd);
  emit(emitter, "whitespace", keywordEnd, pathStart);
  emit(emitter, "argument", pathStart, pathEnd);
  emit(emitter, "whitespace", pathEnd, end);
};

/** What one line is, judged by its first characters and the block open before it; the lexer and the include line reader both read lines by it. */
export const LINE_KIND = {
  blockText: 0,
  blockClose: 1,
  empty: 2,
  blankIndented: 3,
  indented: 4,
  transaction: 5,
  comment: 6,
  closer: 7,
  price: 8,
  blockOpen: 9,
  include: 10,
  keyword: 11,
  invalid: 12,
  periodic: 13,
} as const;

export type LineKind = (typeof LINE_KIND)[keyof typeof LINE_KIND];

// The kinds of line that are no entry, so a declaration after only these is in the frontmatter.
const notEntries: ReadonlySet<LineKind> = new Set([
  LINE_KIND.blockText,
  LINE_KIND.blockClose,
  LINE_KIND.empty,
  LINE_KIND.blankIndented,
  LINE_KIND.comment,
  LINE_KIND.blockOpen,
]);

/** Where a declaration stands, from what the lines before it held. */
const placementOf = (amountOrInclude: boolean, entry: boolean): MarkSwitch["placement"] => {
  if (amountOrInclude) {
    return "after-amount";
  }
  return entry ? "after-entry" : "frontmatter";
};

/** The block a line leaves open, `"comment-block"` meaning the lines after it are a comment block's. */
export type LineBlock = Block;

/** Whether ledger trims `character` from a directive's argument, as C whitespace. */
const isTrimmed = (character: string | undefined): boolean =>
  character !== undefined && " \t\f\v\r".includes(character);

/**
 * Whether ledger ignores a first line `[0, end)` that opens with a byte order mark. Ledger reads
 * such a line as a directive named by its first word, the mark included: one it ignores when an
 * argument follows, and refuses when none does. So the mark is read only before a comment line
 * whose marker word is followed by a blank and a further word, one that is more than form feeds,
 * vertical tabs and carriage returns.
 */
const ignoredAfterMark = (source: string, end: number): boolean => {
  if (!COMMENT_LEADS.has(source.charAt(1))) {
    return false;
  }
  const wordEnd = skipWhile(source, 1, end, (character) => !isBlank(character));
  // Ledger trims the argument as C whitespace, so a form feed, vertical tab or carriage return
  // after the blanks is no further word.
  return skipWhile(source, wordEnd, end, isTrimmed) < end;
};

/** Classifies the line `[start, end)` (line ending excluded) read with `block` open before it. */
export const lineKindOf = (
  source: string,
  block: Block,
  start: number,
  end: number,
  otherSpellings: boolean,
): LineKind => {
  if (block === "comment-block") {
    return closerAt(source, start) === undefined ? LINE_KIND.blockText : LINE_KIND.blockClose;
  }
  if (start === end) {
    return LINE_KIND.empty;
  }
  const first = source.charAt(start);
  if (isBlank(first)) {
    return skipBlanks(source, start, end) >= end ? LINE_KIND.blankIndented : LINE_KIND.indented;
  }
  if (isDigit(first)) {
    return LINE_KIND.transaction;
  }
  if (COMMENT_LEADS.has(first)) {
    return LINE_KIND.comment;
  }
  if (start === 0 && first === BYTE_ORDER_MARK && ignoredAfterMark(source, end)) {
    return LINE_KIND.comment;
  }
  if (closerAt(source, start) !== undefined) {
    return LINE_KIND.closer;
  }
  if (first === "P") {
    return LINE_KIND.price;
  }
  if (first === "~") {
    return LINE_KIND.periodic;
  }
  if (includeKeywordEndAt(source, start, end, otherSpellings) !== -1) {
    return LINE_KIND.include;
  }
  if (isLetter(first)) {
    const wordEnd = skipWhile(source, start, end, (character) => !isBlank(character));
    return isBlockOpener(source.slice(start, wordEnd)) ? LINE_KIND.blockOpen : LINE_KIND.keyword;
  }
  if (isDecimalCommaLine(source, start, end)) {
    return LINE_KIND.keyword;
  }
  return LINE_KIND.invalid;
};

/** The block open after a line of `kind`, read with `block` open before it. */
export const blockAfter = (kind: LineKind, block: Block): Block => {
  switch (kind) {
    case LINE_KIND.blockText:
    case LINE_KIND.blockOpen:
      return "comment-block";
    case LINE_KIND.indented:
      return block;
    case LINE_KIND.transaction:
    case LINE_KIND.periodic:
      return "transaction";
    case LINE_KIND.price:
    case LINE_KIND.include:
    case LINE_KIND.keyword:
      return "directive";
    default:
      return "none";
  }
};

/** Lexes one line (newline excluded) and returns the block it leaves open. */
const lexLine = (
  emitter: Emitter,
  block: Block,
  kind: LineKind,
  start: number,
  end: number,
  otherSpellings: boolean,
): Block => {
  const { source } = emitter;
  switch (kind) {
    case LINE_KIND.blockText:
    case LINE_KIND.blockClose:
      return lexCommentBlockLine(emitter, start, end);
    case LINE_KIND.blankIndented:
    case LINE_KIND.indented:
      lexIndentedLine(emitter, block, start, end);
      break;
    case LINE_KIND.transaction:
      lexTransactionHeader(emitter, start, end);
      break;
    case LINE_KIND.periodic:
      lexPeriodicHeader(emitter, start, end);
      break;
    case LINE_KIND.comment:
      lexComment(emitter, start, end);
      break;
    case LINE_KIND.closer: {
      const closer = closerAt(source, start) ?? "";
      lexBlockCloser(emitter, start, closer, end);
      break;
    }
    case LINE_KIND.price:
      lexPriceLine(emitter, start, end);
      break;
    case LINE_KIND.include:
      lexIncludeLine(emitter, start, includeKeywordEndAt(source, start, end, otherSpellings), end);
      break;
    case LINE_KIND.blockOpen: {
      const wordEnd = skipWhile(source, start, end, (character) => !isBlank(character));
      lexBlockOpener(emitter, start, wordEnd, end);
      break;
    }
    case LINE_KIND.keyword:
      lexKeywordLine(emitter, start, end);
      break;
    case LINE_KIND.invalid:
      emit(emitter, "invalid", start, end);
      break;
    default:
      break;
  }
  return blockAfter(kind, block);
};

/**
 * How a source is lexed. `spanStarts`, sorted, are the offsets where part spans start in a
 * spliced source: each is a line start, and the block open before it is closed there, so a
 * part's end never leaves a comment block or an entry open. With `otherSpellings`, a line
 * starting `!include` or `@include` lexes as an include line, as a reading of parts reads it.
 */
export type LexOptions = {
  readonly spanStarts: readonly number[];
  /**
   * The reading of the part each span of `spanStarts` holds, 0 for the top part; absent, every
   * span is the top part's. A full-stop line in another part is a ledgerlib line there, which
   * ledgerlib ignores and ledger reads as a comment, so it changes no mark.
   */
  readonly spanReadings?: readonly number[];
  readonly otherSpellings: boolean;
  /** The decimal mark of a journal that declares none. */
  readonly decimalMark: DecimalMark;
};

/** The tokens of a journal, with the lines that changed the decimal mark they were read with. */
export type LexedColumns = TokenColumns & { readonly markSwitches: readonly MarkSwitch[] };

const plainText: LexOptions = { spanStarts: [], otherSpellings: false, decimalMark: "." };

/** Splits `source` into contiguous tokens covering every code unit; never throws. */
export const tokeniseToColumns = (
  source: string,
  options: LexOptions = plainText,
): LexedColumns => {
  const capacity = Math.max(16, source.length >> 3);
  const emitter: Emitter = {
    source,
    tokens: {
      kind: new Uint8Array(capacity),
      start: new Uint32Array(capacity),
      end: new Uint32Array(capacity),
      count: 0,
    },
    decimalMark: options.decimalMark,
    amountSeen: false,
  };
  const { spanStarts, otherSpellings } = options;
  const spanReadings = options.spanReadings ?? [];
  const markSwitches: MarkSwitch[] = [];
  let includeSeen = false;
  let entrySeen = false;
  let inPart = false;
  let nextSpan = 0;
  let block: Block = "none";
  let lineStart = 0;
  while (lineStart < source.length) {
    while (nextSpan < spanStarts.length && (spanStarts[nextSpan] ?? 0) < lineStart) {
      inPart = (spanReadings[nextSpan] ?? 0) !== 0;
      nextSpan += 1;
    }
    if (spanStarts[nextSpan] === lineStart) {
      block = "none";
      inPart = (spanReadings[nextSpan] ?? 0) !== 0;
      nextSpan += 1;
    }
    const newlineIndex = source.indexOf("\n", lineStart);
    const hasNewline = newlineIndex !== -1;
    const afterLine = hasNewline ? newlineIndex + 1 : source.length;
    let lineEnd = hasNewline ? newlineIndex : source.length;
    if (hasNewline && source[newlineIndex - 1] === "\r" && newlineIndex > lineStart) {
      lineEnd = newlineIndex - 1;
    }
    const kind = lineKindOf(source, block, lineStart, lineEnd, otherSpellings);
    const found = declarationOf(source, kind, lineStart, lineEnd);
    const declaredBy = found === "tag" && inPart ? undefined : found;
    if (declaredBy !== undefined) {
      const mark = declaredBy === "line" ? "," : ".";
      const placement = placementOf(emitter.amountSeen || includeSeen, entrySeen);
      // A declaration that contradicts the first is refused, and the first's mark stays.
      if (markSwitches[0] === undefined || markSwitches[0].declaredBy === declaredBy) {
        emitter.decimalMark = mark;
      }
      markSwitches.push({
        start: lineStart,
        end: lineEnd,
        mark: emitter.decimalMark,
        declaredBy,
        placement,
      });
    }
    includeSeen ||= kind === LINE_KIND.include;
    entrySeen ||= declaredBy === undefined && !notEntries.has(kind);
    block = lexLine(emitter, block, kind, lineStart, lineEnd, otherSpellings);
    emit(emitter, "newline", lineEnd, afterLine);
    lineStart = afterLine;
  }
  return Object.assign(emitter.tokens, { markSwitches });
};

/** Whether the line `[start, end)` of `kind` declares a number format, and how. */
const declarationOf = (
  source: string,
  kind: LineKind,
  start: number,
  end: number,
): MarkSwitch["declaredBy"] | undefined => {
  if (kind === LINE_KIND.keyword && isDecimalCommaLine(source, start, end)) {
    return "line";
  }
  if (kind === LINE_KIND.comment && fullStopLine.test(source.slice(start, end))) {
    return "tag";
  }
  return undefined;
};

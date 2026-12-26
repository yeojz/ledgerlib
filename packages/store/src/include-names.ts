import type { IncludeRefusal, IncludeRefusalReason } from "./types.js";

/**
 * Where an include line's path leads from the part holding it, by names alone: the folder as names from the top of the
 * store's addresses, after `.`, `..` and repeated slashes are folded, and the last name, which may be a wildcard.
 * `folder` starts with `..` names when the path climbs above the top of `from`, which the store confines.
 */
export type IncludeTarget = {
  readonly kind: "target";
  /** The include line's path as written, for the messages a refusal gives. */
  readonly path: string;
  readonly folder: readonly string[];
  readonly name: string;
  readonly isPattern: boolean;
};

/** One entry of a folder as a store lists it: a file it can read as a part, or a folder. */
export type IncludeEntry = { readonly name: string; readonly kind: "file" | "folder" };

/** The names of the files an include line selects in one folder, in byte order of their UTF-8 names. */
export type IncludeNames = { readonly kind: "names"; readonly names: readonly string[] };

function refusal({
  reason,
  message,
}: {
  reason: IncludeRefusalReason;
  message: string;
}): IncludeRefusal {
  return { kind: "refused", reason, message };
}

function notAllowed(path: string, why: string): IncludeRefusal {
  return refusal({ reason: "not-allowed", message: `include ${path} is not allowed: ${why}.` });
}

const wildcardCharacters = new Set(["*", "?", "["]);
const operatorCharacters = new Set(["+", "(", ")", "{", "}", "|", "$", "\\"]);

/**
 * Whether a text holds no control character: nothing below U+0020 and no U+007F. The one rule for an address, an include
 * line's path and a name an include line matches; a C1 control (U+0080 to U+009F) is allowed, as the file store has
 * always allowed it in an address.
 */
export function isFreeOfControlCharacters(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a store may treat a file of this name as present for `assumePresent`: never one holding a
 * backslash, which an include path may not hold, or a control character, which a match may not.
 */
export function isAssumableName(name: string): boolean {
  return !name.includes("\\") && isFreeOfControlCharacters(name);
}

/** One position of a last name: a character, any character, any run of characters, or a set. */
type Token =
  | { readonly kind: "literal"; readonly codePoint: number }
  | { readonly kind: "any" }
  | { readonly kind: "run" }
  | {
      readonly kind: "set";
      readonly negated: boolean;
      readonly ranges: readonly (readonly [number, number])[];
    };

type Compiled =
  | { readonly kind: "tokens"; readonly tokens: readonly Token[]; readonly isPattern: boolean }
  | { readonly kind: "refused"; readonly why: string };

function codePointsOf(text: string): number[] {
  return Array.from(text, (character) => character.codePointAt(0) ?? 0);
}

const dash = 0x2d;

/** The kind of character a range may run between: a digit, a lower-case or an upper-case ASCII letter. */
function rangeKindOf(point: number): "digit" | "lower" | "upper" | undefined {
  if (point >= 0x30 && point <= 0x39) {
    return "digit";
  }
  if (point >= 0x61 && point <= 0x7a) {
    return "lower";
  }
  return point >= 0x41 && point <= 0x5a ? "upper" : undefined;
}

/** A set's members as ranges, refusing a range ledger reads differently or refuses, as measured on ledger 3.4.1. */
function rangesOf(members: readonly number[]): (readonly [number, number])[] | { why: string } {
  const ranges: (readonly [number, number])[] = [];
  let afterRange = false;
  for (let at = 0; at < members.length; at += 1) {
    const low = members[at] ?? 0;
    const high = members[at + 2];
    if (afterRange && low === dash && at !== members.length - 1) {
      return { why: "a - directly after a range must be the last character of the set" };
    }
    if (members[at + 1] === dash && high !== undefined) {
      const kind = rangeKindOf(low);
      if (kind === undefined || kind !== rangeKindOf(high)) {
        return {
          why: "a range in a set must run between two digits, two lower-case or two upper-case letters A to Z",
        };
      }
      if (low > high) {
        return { why: "a range in a set runs backwards" };
      }
      ranges.push([low, high]);
      at += 2;
      afterRange = true;
    } else {
      ranges.push([low, low]);
      afterRange = false;
    }
  }
  return ranges;
}

/** Reads a set from just after its `[`, giving the token and the index just past its `]`. */
function readSet(
  points: readonly number[],
  start: number,
): { token: Token; next: number } | { why: string } {
  let index = start;
  const first = points[index];
  if (first === "!".codePointAt(0)) {
    return { why: "[! is not a negated set in ledger, so write [^...] instead" };
  }
  if (first === ":".codePointAt(0)) {
    return { why: "a [: class is not read; list the characters instead" };
  }
  const negated = first === "^".codePointAt(0);
  if (negated) {
    index += 1;
  }
  const members: number[] = [];
  while (index < points.length && points[index] !== "]".codePointAt(0)) {
    if (points[index] === "[".codePointAt(0)) {
      return {
        why: "a [ inside a set is not read, since ledger reads [: [. and [= there as classes",
      };
    }
    members.push(points[index] ?? 0);
    index += 1;
  }
  if (index >= points.length) {
    return { why: "a [ is not closed by a ]" };
  }
  if (members.length === 0) {
    return { why: "a set holds no characters" };
  }
  const ranges = rangesOf(members);
  if ("why" in ranges) {
    return ranges;
  }
  return { token: { kind: "set", negated, ranges }, next: index + 1 };
}

/** Reads a last name as ledgerlib's glob, refusing what ledger would read as a regular expression operator. */
function compileName(name: string): Compiled {
  const points = codePointsOf(name);
  const tokens: Token[] = [];
  let isPattern = false;
  let index = 0;
  while (index < points.length) {
    const point = points[index] ?? 0;
    const character = String.fromCodePoint(point);
    if (operatorCharacters.has(character)) {
      return { kind: "refused", why: `ledger reads ${character} as a regular expression operator` };
    }
    if (character === "^") {
      return {
        kind: "refused",
        why: "ledger reads ^ outside a set as a regular expression operator",
      };
    }
    if (character === "*" || character === "?") {
      tokens.push({ kind: character === "*" ? "run" : "any" });
      isPattern = true;
      index += 1;
    } else if (character === "[") {
      const set = readSet(points, index + 1);
      if ("why" in set) {
        return { kind: "refused", why: set.why };
      }
      tokens.push(set.token);
      isPattern = true;
      index = set.next;
    } else {
      tokens.push({ kind: "literal", codePoint: point });
      index += 1;
    }
  }
  return { kind: "tokens", tokens, isPattern };
}

// The tokens of each target includeTargetOf gave, so matchIncludeNames does not read its last name again.
const compiledTargets = new WeakMap<IncludeTarget, readonly Token[]>();

/**
 * Where an include line's path leads from `from`, the address the part holding it was reached by, read as names joined
 * by `/`. Refuses an empty path, an absolute one, one starting with `~`, a backslash or a control character, a wildcard in a
 * folder name, a path that names no file, and a last name ledger would read as a regular expression. The store confines
 * the result to its space and decides what the names mean.
 */
export function includeTargetOf({
  from,
  path,
}: {
  from: string;
  path: string;
}): IncludeTarget | IncludeRefusal {
  if (path === "") {
    return notAllowed(path, "it names nothing");
  }
  if (path.startsWith("/")) {
    return notAllowed(path, "a path must be relative to the journal that includes it");
  }
  if (path.startsWith("~")) {
    return notAllowed(
      path,
      "a path must be relative to the journal that includes it, not to a home folder",
    );
  }
  if (path.includes("\\")) {
    return notAllowed(
      path,
      "a path is written with /, and ledger reads a backslash as a regular expression operator",
    );
  }
  if (!isFreeOfControlCharacters(path)) {
    return notAllowed(path, "it contains a control character");
  }
  const names = path.split("/");
  const name = names.pop() ?? "";
  if (name === "" || name === "." || name === "..") {
    return notAllowed(path, "it names a folder, not a file");
  }
  const folder = from.split("/").slice(0, -1);
  for (const each of names) {
    if ([...each].some((character) => wildcardCharacters.has(character))) {
      return notAllowed(path, "a wildcard may appear in the last name only");
    }
    if (each === "" || each === ".") {
      continue;
    }
    if (each === ".." && folder.length > 0 && folder.at(-1) !== "..") {
      folder.pop();
    } else {
      folder.push(each);
    }
  }
  const compiled = compileName(name);
  if (compiled.kind === "refused") {
    return notAllowed(path, compiled.why);
  }
  const target: IncludeTarget = {
    kind: "target",
    path,
    folder,
    name,
    isPattern: compiled.isPattern,
  };
  compiledTargets.set(target, compiled.tokens);
  return target;
}

/** Whether `units` match `tokens`, where a run matches any number of units and every other token one unit. */
function matches<Unit>({
  tokens,
  units,
  matchesOne,
}: {
  tokens: readonly Token[];
  units: readonly Unit[];
  matchesOne: (token: Token, unit: Unit) => boolean;
}): boolean {
  let token = 0;
  let unit = 0;
  let lastRun = -1;
  let runFrom = 0;
  while (unit < units.length) {
    const current = tokens[token];
    if (current?.kind === "run") {
      lastRun = token;
      runFrom = unit;
      token += 1;
    } else if (current !== undefined && matchesOne(current, units[unit] as Unit)) {
      token += 1;
      unit += 1;
    } else if (lastRun >= 0) {
      token = lastRun + 1;
      runFrom += 1;
      unit = runFrom;
    } else {
      return false;
    }
  }
  while (tokens[token]?.kind === "run") {
    token += 1;
  }
  return token === tokens.length;
}

function inRanges(ranges: readonly (readonly [number, number])[], value: number): boolean {
  return ranges.some(([low, high]) => value >= low && value <= high);
}

/** ledgerlib's reading: each token one character, compared exactly. */
function glob(token: Token, point: number): boolean {
  switch (token.kind) {
    case "literal":
      return token.codePoint === point;
    case "any":
      return true;
    case "set":
      return inRanges(token.ranges, point) !== token.negated;
    case "run":
      return false;
  }
}

/** The UTF-8 bytes of a name, a lone surrogate encoded as U+FFFD. */
function utf8Of(text: string): number[] {
  const bytes: number[] = [];
  for (const character of text) {
    let point = character.codePointAt(0) ?? 0;
    if (point >= 0xd800 && point <= 0xdfff) {
      point = 0xfffd;
    }
    if (point < 0x80) {
      bytes.push(point);
    } else if (point < 0x800) {
      bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
    } else if (point < 0x10000) {
      bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
    } else {
      bytes.push(
        0xf0 | (point >> 18),
        0x80 | ((point >> 12) & 0x3f),
        0x80 | ((point >> 6) & 0x3f),
        0x80 | (point & 0x3f),
      );
    }
  }
  return bytes;
}

function otherCase(byte: number): number {
  if (byte >= 0x41 && byte <= 0x5a) {
    return byte + 0x20;
  }
  if (byte >= 0x61 && byte <= 0x7a) {
    return byte - 0x20;
  }
  return byte;
}

/** A name's tokens as ledger 3.4.1 reads them: a regular expression over bytes, `.` any byte, letters folded in ASCII. */
function ledgerTokensOf(tokens: readonly Token[]): Token[] {
  return tokens.flatMap((token): Token[] => {
    if (token.kind === "literal") {
      if (token.codePoint === ".".codePointAt(0)) {
        return [{ kind: "any" }];
      }
      return utf8Of(String.fromCodePoint(token.codePoint)).map((byte) => ({
        kind: "set",
        negated: false,
        ranges: [
          [byte, byte],
          [otherCase(byte), otherCase(byte)],
        ],
      }));
    }
    if (token.kind === "set") {
      const ranges = token.ranges.flatMap(([low, high]): (readonly [number, number])[] =>
        low === high && low > 0x7f
          ? utf8Of(String.fromCodePoint(low)).map((byte) => [byte, byte])
          : [[low, high]],
      );
      return [{ kind: "set", negated: token.negated, ranges }];
    }
    return [token];
  });
}

function ledgerByte(token: Token, byte: number): boolean {
  if (token.kind === "set") {
    const found = inRanges(token.ranges, byte) || inRanges(token.ranges, otherCase(byte));
    return found !== token.negated;
  }
  return token.kind === "any" || (token.kind === "literal" && token.codePoint === byte);
}

/** Orders names by their UTF-8 bytes, which is code point order. */
function compareCodePoints(left: string, right: string): number {
  const a = codePointsOf(left);
  const b = codePointsOf(right);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return a.length - b.length;
}

function listed(names: readonly string[]): string {
  return names.length === 0 ? "nothing" : names.join(", ");
}

/**
 * The files an include line's last name selects among a folder's entries, in byte order of their UTF-8 names, or why the
 * line is refused: `missing` when nothing matches, `folder` when a plain name names a folder, `not-allowed` for a matched
 * name holding a control character, and `ambiguous` when ledger 3.4.1, which reads the name as a case-insensitive
 * regular expression over bytes, would select different files, so the journal would not read the same in ledger.
 * A plain name is matched against the entries by its exact characters, never opened directly, and folders a wildcard
 * matches are skipped, as ledger skips them.
 */
export function matchIncludeNames({
  target,
  entries,
}: {
  target: IncludeTarget;
  entries: readonly IncludeEntry[];
}): IncludeNames | IncludeRefusal {
  const { path, name, isPattern } = target;
  let tokens = compiledTargets.get(target);
  if (tokens === undefined) {
    // A target built by hand rather than by includeTargetOf is read here.
    const compiled = compileName(name);
    if (compiled.kind === "refused") {
      return notAllowed(path, compiled.why);
    }
    tokens = compiled.tokens;
  }
  if (!isPattern && entries.some((entry) => entry.kind === "folder" && entry.name === name)) {
    if (!entries.some((entry) => entry.kind === "file" && entry.name === name)) {
      return refusal({ reason: "folder", message: `include ${path} names a folder, not a file.` });
    }
  }
  const fileNames = entries.filter((entry) => entry.kind === "file").map((entry) => entry.name);
  const ours = fileNames
    .filter((each) => matches({ tokens, units: codePointsOf(each), matchesOne: glob }))
    .toSorted(compareCodePoints);
  const ledgerTokens = ledgerTokensOf(tokens);
  const ledgers = fileNames
    .filter((each) =>
      matches({ tokens: ledgerTokens, units: utf8Of(each), matchesOne: ledgerByte }),
    )
    .toSorted(compareCodePoints);
  if (ours.length !== ledgers.length || ours.some((each, index) => each !== ledgers[index])) {
    return refusal({
      reason: "ambiguous",
      message: `include ${path} reads ${listed(ours)}, but ledger reads ${listed(ledgers)}, because it matches names in any case of the letters A to Z, reads . as any character and ? as one byte. Rename the files or the path so both read the same.`,
    });
  }
  if (ours.length === 0) {
    return refusal({
      reason: "missing",
      message: isPattern ? `include ${path} matches no file.` : `include ${path} names no file.`,
    });
  }
  const unnamed = ours.find((each) => !isFreeOfControlCharacters(each));
  if (unnamed !== undefined) {
    return notAllowed(
      path,
      `it matches ${JSON.stringify(unnamed)}, whose name holds a control character, which ledger would read and this store will not. Rename that file`,
    );
  }
  return { kind: "names", names: ours };
}

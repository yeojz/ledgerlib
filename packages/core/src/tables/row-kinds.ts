/** The kind of a token row, as views and tests spell it. */
export type TokenKind =
  | "date"
  | "time"
  | "status"
  | "code"
  | "payee"
  | "account"
  | "sign"
  | "commodity"
  | "number"
  | "lot-open"
  | "lot-close"
  | "fixation"
  | "cost-marker"
  | "lot-date"
  | "lot-note"
  | "comment"
  | "keyword"
  | "argument"
  | "block-open"
  | "block-close"
  | "block-text"
  | "whitespace"
  | "newline"
  | "invalid"
  | "periodic-marker"
  | "period";

/**
 * Every row of the tree table has a one-byte kind: token kinds from 0, branch kinds from
 * `BRANCH_BASE`, so the token and the branch named `invalid` stay distinct and new token kinds
 * fit below the branches without renumbering them.
 */
export const TOKEN_KIND: { readonly [Kind in TokenKind]: number } = {
  date: 0,
  time: 1,
  status: 2,
  code: 3,
  payee: 4,
  account: 5,
  sign: 6,
  commodity: 7,
  number: 8,
  "lot-open": 9,
  "lot-close": 10,
  fixation: 11,
  "cost-marker": 12,
  "lot-date": 13,
  "lot-note": 14,
  comment: 15,
  keyword: 16,
  argument: 17,
  "block-open": 18,
  "block-close": 19,
  "block-text": 20,
  whitespace: 21,
  newline: 22,
  invalid: 23,
  "periodic-marker": 24,
  period: 25,
};

export const BRANCH_BASE = 32;

export type BranchKind =
  | "journal"
  | "transaction"
  | "posting"
  | "amount"
  | "directive"
  | "directive-line"
  | "comment"
  | "comment-block"
  | "invalid"
  | "periodic-transaction";

export const BRANCH_KIND: { readonly [Kind in BranchKind]: number } = {
  journal: BRANCH_BASE,
  transaction: BRANCH_BASE + 1,
  posting: BRANCH_BASE + 2,
  amount: BRANCH_BASE + 3,
  directive: BRANCH_BASE + 4,
  "directive-line": BRANCH_BASE + 5,
  comment: BRANCH_BASE + 6,
  "comment-block": BRANCH_BASE + 7,
  invalid: BRANCH_BASE + 8,
  "periodic-transaction": BRANCH_BASE + 9,
};

const names: string[] = [];
for (const [name, code] of [...Object.entries(TOKEN_KIND), ...Object.entries(BRANCH_KIND)]) {
  names[code] = name;
}

export const isBranchKind = (kind: number): boolean => kind >= BRANCH_BASE;

/** The kind of a row as views and tests spell it, such as `posting` or `lot-open`. */
export function rowKindName(kind: number): string {
  const name = names[kind];
  if (name === undefined) {
    throw new RangeError(`Not a row kind: ${String(kind)}`);
  }
  return name;
}

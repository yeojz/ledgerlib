import type { Amount } from "../src/amount/amount.js";
import type { CalendarDate } from "../src/parser/date.js";
import type { TransactionStatus } from "../src/tables/table-columns.js";
import { locate } from "../src/diagnostics/location.js";
import type { Decimal, LedgerPosting } from "./ledger-csv.js";
import { appendAll } from "../src/collections/append-all.js";

/** The slice of a parsed transaction the conformance comparison reads; a transaction view fits it. */
export type ComparableTransaction = {
  readonly date: CalendarDate;
  readonly status: TransactionStatus;
  readonly code?: string | undefined;
  readonly payee: string;
  readonly start: number;
  readonly postings: readonly {
    readonly account: string;
    readonly amount?: { readonly value: Amount } | undefined;
    readonly lot?:
      | { readonly price?: { readonly amount: { readonly value: Amount } } | undefined }
      | undefined;
    readonly cost?:
      | {
          readonly kind: "unit" | "total";
          readonly amount: { readonly value: Amount };
        }
      | undefined;
  }[];
};

export type ComparableDirective = {
  readonly keyword: string;
  readonly argument: string;
};

export type LedgerDeclarations = {
  readonly accounts: readonly string[];
  readonly commodities: readonly string[];
};

type ComparablePosting = ComparableTransaction["postings"][number];

/** What ledger prints for a header with no payee. */
export const unspecifiedPayee = "<Unspecified payee>";

export function formatDate(date: CalendarDate): string {
  const month = String(date.month).padStart(2, "0");
  const day = String(date.day).padStart(2, "0");
  return `${date.year}-${month}-${day}`;
}

function rescale(value: Decimal, scale: number): bigint {
  return value.quantity * 10n ** BigInt(scale - value.scale);
}

export function sameQuantity(left: Decimal, right: Decimal): boolean {
  const scale = Math.max(left.scale, right.scale);
  return rescale(left, scale) === rescale(right, scale);
}

export function addDecimals(left: Decimal, right: Decimal): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return { quantity: rescale(left, scale) + rescale(right, scale), scale };
}

function negate(value: Decimal): Decimal {
  return { quantity: -value.quantity, scale: value.scale };
}

export function formatDecimal(value: Decimal): string {
  return `${value.quantity}e-${value.scale}`;
}

export function quote(text: string): string {
  return JSON.stringify(text);
}

function comparePosting(
  label: string,
  ours: ComparablePosting,
  theirs: LedgerPosting,
): readonly string[] {
  const issues: string[] = [];
  if (ours.account !== theirs.account) {
    issues.push(`${label}: account ${quote(ours.account)}, ledger ${quote(theirs.account)}`);
  }
  if (ours.amount === undefined) {
    return issues;
  }
  const { value } = ours.amount;
  if (value.commodity !== theirs.commodity) {
    issues.push(`${label}: commodity ${quote(value.commodity)}, ledger ${quote(theirs.commodity)}`);
  }
  if (!sameQuantity(value, theirs)) {
    issues.push(`${label}: quantity ${formatDecimal(value)}, ledger ${formatDecimal(theirs)}`);
  }
  return issues;
}

function compareHeader(
  label: string,
  ours: ComparableTransaction,
  theirs: LedgerPosting,
): readonly string[] {
  const issues: string[] = [];
  if (formatDate(ours.date) !== formatDate(theirs.date)) {
    issues.push(`${label}: date ${formatDate(ours.date)}, ledger ${formatDate(theirs.date)}`);
  }
  const expectedPayee = ours.payee === "" ? unspecifiedPayee : ours.payee;
  if (expectedPayee !== theirs.payee) {
    issues.push(`${label}: payee ${quote(ours.payee)}, ledger ${quote(theirs.payee)}`);
  }
  if (ours.status !== theirs.status) {
    issues.push(`${label}: status ${ours.status}, ledger ${theirs.status}`);
  }
  const ourCode = ours.code ?? "";
  if (ourCode !== theirs.code) {
    issues.push(`${label}: code ${quote(ourCode)}, ledger ${quote(theirs.code)}`);
  }
  return issues;
}

function isZero(posting: ComparablePosting): boolean {
  return posting.amount !== undefined && posting.amount.value.quantity === 0n;
}

/** Ledger drops postings whose amount is zero from its csv, so no row is expected for them. */
function expectsRow(posting: ComparablePosting): boolean {
  return posting.amount !== undefined && !isZero(posting);
}

type CommodityTotals = ReadonlyMap<string, Decimal>;

type Weight = Decimal & { readonly commodity: string };

function times(price: Decimal, units: Decimal): Decimal {
  return { quantity: price.quantity * units.quantity, scale: price.scale + units.scale };
}

/**
 * What a posting adds to its transaction's balance, as ledger weighs it: the lot
 * price when it is in the cost's commodity or there is no cost, else the cost, else
 * the amount. A total cost takes the sign of the units. Read from ledger's fills of
 * elided postings, not from ledgerlib's weights.
 */
function weightOf(posting: ComparablePosting): Weight | undefined {
  if (posting.amount === undefined) {
    return undefined;
  }
  const units = posting.amount.value;
  const lotPrice = posting.lot?.price?.amount.value;
  const { cost } = posting;
  if (
    lotPrice !== undefined &&
    (cost === undefined || cost.amount.value.commodity === lotPrice.commodity)
  ) {
    return { commodity: lotPrice.commodity, ...times(lotPrice, units) };
  }
  if (cost === undefined) {
    return units;
  }
  const paid = cost.amount.value;
  if (cost.kind === "unit") {
    return { commodity: paid.commodity, ...times(paid, units) };
  }
  return { commodity: paid.commodity, ...(units.quantity < 0n ? negate(paid) : paid) };
}

function balancingTotals(postings: readonly ComparablePosting[]): CommodityTotals {
  const totals = new Map<string, Decimal>();
  for (const posting of postings) {
    const weight = weightOf(posting);
    if (weight !== undefined) {
      totals.set(
        weight.commodity,
        addDecimals(totals.get(weight.commodity) ?? { quantity: 0n, scale: 0 }, weight),
      );
    }
  }
  return new Map(
    [...totals]
      .filter(([, sum]) => sum.quantity !== 0n)
      .map(([commodity, sum]) => [commodity, negate(sum)]),
  );
}

function rowTotals(rows: readonly LedgerPosting[]): CommodityTotals {
  const totals = new Map<string, Decimal>();
  for (const row of rows) {
    totals.set(
      row.commodity,
      addDecimals(totals.get(row.commodity) ?? { quantity: 0n, scale: 0 }, row),
    );
  }
  return totals;
}

function describeTotal(total: Decimal | undefined): string {
  return total === undefined ? "none" : formatDecimal(total);
}

/**
 * The elided posting takes the negated sum of the explicit weights, one row
 * per commodity that does not sum to zero; ledger writes no row for a
 * commodity that does.
 */
function compareElided(
  label: string,
  elided: ComparablePosting,
  explicit: readonly ComparablePosting[],
  rows: readonly LedgerPosting[],
): readonly string[] {
  const issues: string[] = [];
  for (const row of rows) {
    if (row.account !== elided.account) {
      issues.push(
        `${label} elided posting: account ${quote(elided.account)}, ledger ${quote(row.account)}`,
      );
    }
  }
  const expected = balancingTotals(explicit);
  const actual = rowTotals(rows);
  const commodities = [...new Set([...expected.keys(), ...actual.keys()])];
  for (const commodity of commodities) {
    const ours = expected.get(commodity);
    const theirs = actual.get(commodity);
    const agree = ours !== undefined && theirs !== undefined && sameQuantity(ours, theirs);
    if (!agree) {
      issues.push(
        `${label} elided posting: ${commodity} ${describeTotal(ours)}, ledger ${describeTotal(theirs)}`,
      );
    }
  }
  return issues;
}

function compareTransaction(
  label: string,
  ours: ComparableTransaction,
  rows: readonly LedgerPosting[],
): readonly string[] {
  const elided = ours.postings.filter((posting) => posting.amount === undefined);
  if (elided.length > 1) {
    return [`${label}: ${elided.length} postings without an amount, ledger allows one`];
  }
  const explicit = ours.postings.filter((posting) => posting.amount !== undefined);
  const explicitRowCount = ours.postings.filter(expectsRow).length;
  const elidedRowCount = rows.length - explicitRowCount;
  if (elidedRowCount < 0 || (elided.length === 0 && elidedRowCount > 0)) {
    return [`${label}: ${rows.length} posting rows from ledger, expected ${explicitRowCount}`];
  }
  const issues: string[] = [];
  const [first] = rows;
  if (first !== undefined) {
    appendAll(issues, compareHeader(label, ours, first));
  }
  let next = 0;
  for (const [index, posting] of ours.postings.entries()) {
    if (posting.amount === undefined) {
      appendAll(
        issues,
        compareElided(label, posting, explicit, rows.slice(next, next + elidedRowCount)),
      );
      next += elidedRowCount;
    } else if (!isZero(posting)) {
      const row = rows[next];
      next += 1;
      if (row !== undefined) {
        appendAll(issues, comparePosting(`${label} posting ${index + 1}`, posting, row));
      }
    }
  }
  return issues;
}

function groupByLine(postings: readonly LedgerPosting[]): Map<number, LedgerPosting[]> {
  const groups = new Map<number, LedgerPosting[]>();
  for (const posting of postings) {
    groups.set(posting.line, [...(groups.get(posting.line) ?? []), posting]);
  }
  return groups;
}

/**
 * Ledger's rows carry the line where their transaction begins, which is how
 * they are matched to ours. Ledger writes nothing for a transaction without
 * postings or with only zero amounts, so a transaction of ours with no rows
 * is not an error by itself.
 */
export function compareTransactions(
  source: string,
  ours: readonly ComparableTransaction[],
  ledgerPostings: readonly LedgerPosting[],
): readonly string[] {
  const unmatched = groupByLine(ledgerPostings);
  const issues: string[] = [];
  for (const transaction of ours) {
    const { line } = locate(source, transaction.start);
    const rows = unmatched.get(line) ?? [];
    unmatched.delete(line);
    appendAll(issues, compareTransaction(`transaction at line ${line}`, transaction, rows));
  }
  for (const line of unmatched.keys()) {
    issues.push(`ledger has a transaction at line ${line} that we did not parse`);
  }
  return issues;
}

function sorted(names: Iterable<string>): readonly string[] {
  return [...new Set(names)].toSorted();
}

function compareNames(
  kind: string,
  ours: readonly string[],
  ledger: readonly string[],
): readonly string[] {
  const issues: string[] = [];
  const onlyOurs = ours.filter((name) => !ledger.includes(name));
  const onlyLedger = ledger.filter((name) => !ours.includes(name));
  if (onlyOurs.length > 0) {
    issues.push(`${kind} only in ours: ${onlyOurs.join(", ")}`);
  }
  if (onlyLedger.length > 0) {
    issues.push(`${kind} only in ledger: ${onlyLedger.join(", ")}`);
  }
  return issues;
}

function directiveArguments(directives: readonly ComparableDirective[], keyword: string): string[] {
  return directives
    .filter((directive) => directive.keyword === keyword)
    .map((directive) => directive.argument);
}

/**
 * Ledger lists an account or commodity only once something uses it, so ours
 * is the union of the directive arguments and what the postings use; a
 * fixture that declares a name must also use it.
 */
export function compareDeclarations(
  transactions: readonly ComparableTransaction[],
  directives: readonly ComparableDirective[],
  ledger: LedgerDeclarations,
): readonly string[] {
  const postings = transactions.flatMap((transaction) => transaction.postings);
  const accounts = sorted([
    ...directiveArguments(directives, "account"),
    ...postings.map((posting) => posting.account),
  ]);
  const commodities = sorted([
    ...directiveArguments(directives, "commodity"),
    ...postings.flatMap((posting) =>
      posting.amount === undefined ? [] : [posting.amount.value.commodity],
    ),
  ]);
  return [
    ...compareNames("accounts", accounts, sorted(ledger.accounts)),
    ...compareNames("commodities", commodities, sorted(ledger.commodities)),
  ];
}

import type { Amount, CalendarDate, PostingView } from "@ledgerlib/core";
import { addAmounts, compareAmounts, negateAmount } from "../amount/amount-arithmetic.js";
import { weightOf, unitCostOf } from "../posting-weight/posting-weight.js";
import type { WeighedPosting, UnitPrice } from "../posting-weight/posting-weight.js";
import {
  addRationals,
  divideRationals,
  multiplyRationals,
  negateRational,
  rationalOfAmount,
} from "../rational/rational.js";
import { createSortedSequence } from "../sorted-sequence/sorted-sequence.js";
import type { CountMoves, SequenceEnd } from "../sorted-sequence/sorted-sequence.js";
import type { BookingMethod, Disposal, ExactAmount, Lot, LotUnitPrice } from "./lots-service.js";
import { compareDates } from "../calendar-date/compare-dates.js";

/** The fields of a posting booking reads: its amount, cost and lot annotation. */
export type WeighedLotPosting = WeighedPosting & {
  readonly lot?:
    | {
        readonly price?:
          | { readonly amount: { readonly value: Amount }; readonly fixated: boolean }
          | undefined;
        readonly date?: CalendarDate | undefined;
        readonly note?: string | undefined;
      }
    | undefined;
};

/**
 * A posting as booking takes it: its view, which the lots and disposals it makes hold, and its
 * fields, read from the view once, since a view's getters build their values on every read.
 */
export type BookedPosting = { readonly view: PostingView; readonly fields: WeighedLotPosting };

/** Reads a posting view's fields once, for booking. */
export function bookedPostingOf(view: PostingView): BookedPosting {
  const amount = view.amount;
  const lot = view.lot;
  const lotPrice = lot?.price;
  const cost = view.cost;
  return {
    view,
    fields: {
      amount: amount === undefined ? undefined : { value: amount.value },
      lot:
        lot === undefined
          ? undefined
          : {
              price:
                lotPrice === undefined
                  ? undefined
                  : { amount: { value: lotPrice.amount.value }, fixated: lotPrice.fixated },
              date: lot.date,
              note: lot.note,
            },
      cost:
        cost === undefined
          ? undefined
          : { kind: cost.kind, amount: { value: cost.amount.value }, fixated: cost.fixated },
    },
  };
}

export type BookingLineIssue = {
  readonly rule: "ambiguous-sale" | "no-matching-lot";
  readonly message: string;
};

export type Booking = {
  readonly disposals: readonly Disposal[];
  readonly issues: readonly BookingLineIssue[];
  /** The lot this amount opened, as opened; undefined when it only closed lots. */
  readonly opened: Lot | undefined;
};

/** The open lots of one account and commodity. */
export type PairBook = {
  /** Books one amount of a posting in this pair, written or filled in by balancing; call in journal order. */
  readonly book: (posting: BookedPosting, amount: Amount, date: CalendarDate) => Booking;
  /** Open lots in the order the book's method would close them. */
  readonly openLots: () => readonly Lot[];
};

type OpenLot = { readonly lot: Lot; readonly order: number };

function absoluteAmount(amount: Amount): Amount {
  return amount.quantity < 0n ? negateAmount(amount) : amount;
}

function hasSameSign(left: Amount, right: Amount): boolean {
  return left.quantity < 0n === right.quantity < 0n;
}

function samePrice(left: UnitPrice, right: UnitPrice): boolean {
  return (
    left.commodity === right.commodity &&
    left.perUnit.numerator === right.perUnit.numerator &&
    left.perUnit.denominator === right.perUnit.denominator
  );
}

function writtenLotPrice(posting: WeighedLotPosting): LotUnitPrice | undefined {
  const written = posting.lot?.price;
  if (written === undefined) {
    return undefined;
  }
  return {
    commodity: written.amount.value.commodity,
    perUnit: rationalOfAmount(written.amount.value),
    fixated: written.fixated,
  };
}

// Without a written lot price, ledger reads the cost as the lot price.
function lotPriceOf(posting: WeighedLotPosting): LotUnitPrice | undefined {
  const written = writtenLotPrice(posting);
  if (written !== undefined) {
    return written;
  }
  const cost = unitCostOf(posting);
  return cost === undefined ? undefined : { ...cost, fixated: posting.cost?.fixated === true };
}

// Over the whole written amount, so a short lot opened by the excess of a sale keeps the unit basis.
function basisOf(posting: WeighedLotPosting): UnitPrice | undefined {
  const amount = posting.amount?.value;
  if (posting.cost === undefined && posting.lot?.price === undefined) {
    return undefined;
  }
  const weight = weightOf(posting);
  if (weight === undefined || amount === undefined) {
    return undefined;
  }
  return {
    commodity: weight.commodity,
    perUnit: divideRationals(rationalOfAmount(weight), rationalOfAmount(amount)),
  };
}

function lotOf(account: string, posting: BookedPosting, date: CalendarDate, quantity: Amount): Lot {
  const { fields } = posting;
  return {
    account,
    commodity: quantity.commodity,
    quantity,
    price: lotPriceOf(fields),
    basis: basisOf(fields),
    date: fields.lot?.date ?? date,
    note: fields.lot?.note,
    acquiredBy: posting.view,
  };
}

function matchesAnnotation(lot: Lot, posting: WeighedLotPosting): boolean {
  const written = posting.lot;
  if (written === undefined) {
    return true;
  }
  const price = writtenLotPrice(posting);
  if (price !== undefined) {
    if (
      lot.price === undefined ||
      lot.price.fixated !== price.fixated ||
      !samePrice(lot.price, price)
    ) {
      return false;
    }
  }
  if (written.date !== undefined && compareDates(lot.date, written.date) !== 0) {
    return false;
  }
  return written.note === undefined || lot.note === written.note;
}

// Only a sale reads its annotation as a choice of lots; a purchase's annotation describes the lot it opens.
function writesAnnotation(posting: WeighedLotPosting): boolean {
  const written = posting.lot;
  return written?.price !== undefined || written?.date !== undefined || written?.note !== undefined;
}

function valueOf(amount: Amount, unit: UnitPrice): ExactAmount {
  return {
    commodity: unit.commodity,
    quantity: multiplyRationals(rationalOfAmount(amount), unit.perUnit),
  };
}

function negated(value: ExactAmount | undefined): ExactAmount | undefined {
  return value === undefined
    ? undefined
    : { commodity: value.commodity, quantity: negateRational(value.quantity) };
}

function gainOf(
  proceeds: ExactAmount | undefined,
  basis: ExactAmount | undefined,
): ExactAmount | undefined {
  if (proceeds === undefined || basis === undefined || proceeds.commodity !== basis.commodity) {
    return undefined;
  }
  return {
    commodity: proceeds.commodity,
    quantity: addRationals(proceeds.quantity, negateRational(basis.quantity)),
  };
}

function disposalOf(
  posting: BookedPosting,
  date: CalendarDate,
  lot: Lot,
  quantity: Amount,
): Disposal {
  const unitCost = unitCostOf(posting.fields);
  const proceeds = unitCost === undefined ? undefined : negated(valueOf(quantity, unitCost));
  const basis = lot.basis === undefined ? undefined : negated(valueOf(quantity, lot.basis));
  return {
    posting: posting.view,
    date,
    lot,
    quantity,
    proceeds,
    basis,
    gain: gainOf(proceeds, basis),
  };
}

function ambiguousSale(account: string, commodity: string): BookingLineIssue {
  return {
    rule: "ambiguous-sale",
    message: `The posting to "${account}" closes ${commodity} under strict booking, and more than one open lot fits it. Name the lot with {price}, [date] or (note), or close every fitting lot in full. The oldest lots were closed first for this sale.`,
  };
}

function unmatchedExcess(account: string, commodity: string, anyMatch: boolean): BookingLineIssue {
  const matched = anyMatch ? "matches too few open lots" : "matches no open lot";
  return {
    rule: "no-matching-lot",
    message: `The posting to "${account}" closes ${commodity} with an annotation that ${matched}, so part of it closes nothing. Check its {price}, [date] and (note) against the open lots, or remove them to let the booking method choose.`,
  };
}

function totalQuantity(lots: readonly OpenLot[], commodity: string): Amount {
  return lots.reduce<Amount>((sum, { lot }) => addAmounts(sum, lot.quantity), {
    quantity: 0n,
    scale: 0,
    commodity,
  });
}

function isSale(amount: Amount): boolean {
  return amount.quantity < 0n;
}

// Fifo closing order: oldest lot date first, and the sequence keeps acquisition order among equal dates.
function byLotDate(left: OpenLot, right: OpenLot): number {
  return compareDates(left.lot.date, right.lot.date);
}

function isDefined<Value>(value: Value | undefined): value is Value {
  return value !== undefined;
}

// Only lots on the other side of the sale fit it.
function matchingIndices(
  open: readonly OpenLot[],
  posting: WeighedLotPosting,
  amount: Amount,
): readonly number[] {
  return open.flatMap((entry, index) =>
    !hasSameSign(entry.lot.quantity, amount) && matchesAnnotation(entry.lot, posting)
      ? [index]
      : [],
  );
}

// Compacts in place: spreading a journal-sized array into a call overflows the stack.
function removeAt<Item>(items: Item[], removed: ReadonlySet<number>): void {
  let kept = 0;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item !== undefined && !removed.has(index)) {
      items[kept] = item;
      kept += 1;
    }
  }
  items.length = kept;
}

function shrunk(target: OpenLot, left: Amount): OpenLot | undefined {
  return left.quantity === 0n
    ? undefined
    : { lot: { ...target.lot, quantity: left }, order: target.order };
}

function closeOne(
  posting: BookedPosting,
  date: CalendarDate,
  target: OpenLot,
  remaining: Amount,
): { readonly disposal: Disposal; readonly left: OpenLot | undefined } {
  const taken = closedBy(target.lot.quantity, remaining);
  return {
    disposal: disposalOf(posting, date, target.lot, taken),
    left: shrunk(target, addAmounts(target.lot.quantity, taken)),
  };
}

export function createPairBook(
  account: string,
  commodity: string,
  method: BookingMethod,
  countMoves?: CountMoves,
): PairBook {
  const open = createSortedSequence(byLotDate, countMoves);
  let nextOrder = 0;
  // Kept as lots open and close, so strict booking need not sum every open lot on each sale.
  let heldTotal: Amount = { quantity: 0n, scale: 0, commodity };

  const openLot = (lot: Lot): void => {
    open.insert({ lot, order: nextOrder });
    nextOrder += 1;
    heldTotal = addAmounts(heldTotal, lot.quantity);
  };

  // Without an annotation every open lot fits, so the ends of the sequence are the lots to close.
  const closeFromEnd = (
    posting: BookedPosting,
    date: CalendarDate,
    amount: Amount,
    end: SequenceEnd,
  ): { readonly disposals: Disposal[]; readonly remaining: Amount } => {
    const disposals: Disposal[] = [];
    let remaining = amount;
    let target = open.peek(end);
    while (remaining.quantity !== 0n && target !== undefined) {
      const { disposal, left } = closeOne(posting, date, target, remaining);
      disposals.push(disposal);
      remaining = addAmounts(remaining, negateAmount(disposal.quantity));
      if (left === undefined) {
        open.remove(end);
      } else {
        open.replace(end, left);
      }
      target = open.peek(end);
    }
    return { disposals, remaining };
  };

  const closeCandidates = (
    posting: BookedPosting,
    date: CalendarDate,
    amount: Amount,
    lots: OpenLot[],
    candidates: readonly number[],
    end: SequenceEnd,
  ): { readonly disposals: Disposal[]; readonly remaining: Amount } => {
    const disposals: Disposal[] = [];
    const removed = new Set<number>();
    let remaining = amount;
    const ordered = end === "back" ? candidates.toReversed() : candidates;
    for (const index of ordered) {
      const target = lots[index];
      if (remaining.quantity === 0n || target === undefined) {
        break;
      }
      const { disposal, left } = closeOne(posting, date, target, remaining);
      disposals.push(disposal);
      remaining = addAmounts(remaining, negateAmount(disposal.quantity));
      if (left === undefined) {
        removed.add(index);
      } else {
        lots[index] = left;
      }
    }
    if (removed.size > 0) {
      removeAt(lots, removed);
    }
    open.replaceAll(lots);
    return { disposals, remaining };
  };

  const ambiguityOf = (amount: Amount, candidates: readonly OpenLot[] | undefined): boolean => {
    if (method !== "strict") {
      return false;
    }
    const fittingCount = candidates?.length ?? open.size();
    const fittingTotal =
      candidates === undefined ? heldTotal : totalQuantity(candidates, commodity);
    return (
      fittingCount > 1 && compareAmounts(absoluteAmount(amount), absoluteAmount(fittingTotal)) < 0
    );
  };

  const close = (posting: BookedPosting, date: CalendarDate, amount: Amount): Booking => {
    const issues: BookingLineIssue[] = [];
    let opened: Lot | undefined;
    const annotated = isSale(amount) && writesAnnotation(posting.fields);
    const lots = annotated ? open.toArray() : undefined;
    const matching = lots === undefined ? undefined : matchingIndices(lots, posting.fields, amount);
    const candidates = matching?.map((index) => lots?.[index]).filter(isDefined);
    let effectiveMethod = method;
    if (ambiguityOf(amount, candidates)) {
      issues.push(ambiguousSale(account, commodity));
      effectiveMethod = "fifo";
    }
    const end: SequenceEnd = effectiveMethod === "lifo" ? "back" : "front";
    const { disposals, remaining } =
      lots === undefined || matching === undefined
        ? closeFromEnd(posting, date, amount, end)
        : closeCandidates(posting, date, amount, lots, matching, end);
    heldTotal = addAmounts(heldTotal, addAmounts(amount, negateAmount(remaining)));
    if (remaining.quantity !== 0n) {
      if (annotated) {
        issues.push(unmatchedExcess(account, commodity, disposals.length > 0));
      } else {
        opened = lotOf(account, posting, date, remaining);
        openLot(opened);
      }
    }
    return { disposals, issues, opened };
  };

  const book = (posting: BookedPosting, amount: Amount, date: CalendarDate): Booking => {
    if (amount.quantity === 0n) {
      return { disposals: [], issues: [], opened: undefined };
    }
    const heldSide = open.peek("front")?.lot.quantity;
    const closesHeld = heldSide !== undefined && !hasSameSign(heldSide, amount);
    if (closesHeld || (isSale(amount) && writesAnnotation(posting.fields))) {
      return close(posting, date, amount);
    }
    const opened = lotOf(account, posting, date, amount);
    openLot(opened);
    return { disposals: [], issues: [], opened };
  };

  return {
    book,
    openLots: () => {
      const lots = open.toArray().map(({ lot }) => lot);
      return method === "lifo" ? lots.toReversed() : lots;
    },
  };
}

// The part of `closing` that a lot of `held` units can take, signed as `closing`.
function closedBy(held: Amount, closing: Amount): Amount {
  const heldMagnitude = absoluteAmount(held);
  const closingMagnitude = absoluteAmount(closing);
  return compareAmounts(closingMagnitude, heldMagnitude) <= 0 ? closing : negateAmount(held);
}

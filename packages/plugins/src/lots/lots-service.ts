import type { Amount, CalendarDate, PostingView, ServiceKey } from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import type { UnitPrice } from "../posting-weight/posting-weight.js";
import type { ExactAmount } from "../rational/rational.js";

export type { ExactAmount } from "../rational/rational.js";

/** How a sale picks among the lots its annotation leaves open. */
export type BookingMethod = "fifo" | "lifo" | "strict";

/** A lot's `{price}`: the written lot price, or the unit cost when none is written, as ledger reads a cost. */
export type LotUnitPrice = UnitPrice & { readonly fixated: boolean };

/** Units of a commodity in one account acquired by one posting. */
export type Lot = {
  readonly account: string;
  readonly commodity: string;
  /** Units still open, signed as acquired: negative for a lot opened by selling short. */
  readonly quantity: Amount;
  readonly price: LotUnitPrice | undefined;
  /** What one unit cost: the acquiring posting's weight over its quantity; undefined when it had neither cost nor lot price. */
  readonly basis: UnitPrice | undefined;
  /** The `[date]` written on the acquiring posting, or its transaction's date. */
  readonly date: CalendarDate;
  readonly note: string | undefined;
  /** The acquiring posting's view. Every lot and disposal of one posting holds the same view, but a consumer that groups them keys by its row. */
  readonly acquiredBy: PostingView;
};

/** Units of one lot closed by one posting. Proceeds, basis and gain are signed so that a gain is positive. */
export type Disposal = {
  /** The closing posting's view; key by its row, not by the view. */
  readonly posting: PostingView;
  readonly date: CalendarDate;
  /** The lot as it stood before this disposal. */
  readonly lot: Lot;
  /** Units taken from the lot, signed as the closing posting. */
  readonly quantity: Amount;
  /** Undefined when the closing posting has no cost. */
  readonly proceeds: ExactAmount | undefined;
  /** Undefined when the lot has no basis. */
  readonly basis: ExactAmount | undefined;
  /** Realised gain; undefined unless proceeds and basis are both known and in one commodity. */
  readonly gain: ExactAmount | undefined;
};

/** The lots of one journal after every transaction, in journal order. */
export type Lots = {
  /** Open lots with a non-zero quantity, grouped by account then commodity in code-point order, each group in the order its booking method would close them. */
  readonly openLots: () => readonly Lot[];
  /** Every disposal in journal order. */
  readonly disposals: () => readonly Disposal[];
  /** Every lot as its acquiring posting opened it, in journal order, closed or not. */
  readonly acquisitions: () => readonly Lot[];
  /**
   * The same three lists restricted to the accounts given, each in its order above, booking only
   * the accounts no earlier read has booked, so each account is booked at most once in a run. An
   * account the journal does not have gives nothing.
   */
  readonly forAccounts: (accounts: Iterable<string>) => Lots;
};

export const lotsKey: ServiceKey<Lots> = defineService("lots");

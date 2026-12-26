import type { Amount, CalendarDate, ServiceKey } from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import type { Disposal, Lot } from "../lots/lots-service.js";
import type { ExactAmount } from "../rational/rational.js";
import type { InstrumentTerms } from "./instrument-terms.js";

/** One lot of an instrument account, with the account's terms and every disposal of it. */
export type Placement = {
  readonly account: string;
  readonly terms: InstrumentTerms;
  /** The lot as its acquiring posting opened it; its date is the day it starts to earn. */
  readonly lot: Lot;
  /** In journal order. */
  readonly disposals: readonly Disposal[];
};

/** A placement as it stands at the end of `asOf`, with every quantity exact. */
export type PlacementStatement = {
  readonly placement: Placement;
  readonly asOf: CalendarDate;
  /** Units still open after the disposals dated on or before `asOf`. */
  readonly openQuantity: Amount;
  /** The open units: as an amount for a deposit or bond, at their cost basis for a bill. */
  readonly principal: ExactAmount;
  /** Interest or discount earned on the open units and not yet paid out. */
  readonly accrued: ExactAmount;
  /** Principal plus accrued. */
  readonly value: ExactAmount;
  /** What the open units repay at maturity. */
  readonly maturityValue: ExactAmount;
  /** All interest or discount earned since the lot's date: on the open units to `asOf`, on each disposed unit to its disposal. */
  readonly earned: ExactAmount;
  /** The date of the disposal that closed the last open unit, when that is on or before `asOf`. */
  readonly closedOn: CalendarDate | undefined;
};

/** The placements of one journal's instrument accounts, by maturity date, then account in code-point order, then lot date, then journal order. */
export type Instruments = { readonly placements: () => readonly Placement[] };

export const instrumentsKey: ServiceKey<Instruments> = defineService("instruments");

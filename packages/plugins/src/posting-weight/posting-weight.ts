import type { Amount } from "@ledgerlib/core";
import { divideRationals, rationalOfAmount } from "../rational/rational.js";
import type { Rational } from "../rational/rational.js";

/**
 * The fields of a posting that its weight, unit cost and fixation read. A posting view has them,
 * and the prices and lots plugins build them from columns without making a view.
 */
export type WeighedPosting = {
  readonly amount?: { readonly value: Amount } | undefined;
  readonly lot?:
    | {
        readonly price?:
          | { readonly amount: { readonly value: Amount }; readonly fixated: boolean }
          | undefined;
      }
    | undefined;
  readonly cost?:
    | {
        readonly kind: "unit" | "total";
        readonly amount: { readonly value: Amount };
        readonly fixated: boolean;
      }
    | undefined;
};

/** A price for one unit, kept exact because a total cost divided by a quantity need not terminate. */
export type UnitPrice = { readonly commodity: string; readonly perUnit: Rational };

function multiplyAmount(amount: Amount, price: Amount): Amount {
  return {
    quantity: amount.quantity * price.quantity,
    scale: amount.scale + price.scale,
    commodity: price.commodity,
  };
}

function signedLike(amount: Amount, total: Amount): Amount {
  return amount.quantity < 0n ? { ...total, quantity: -total.quantity } : total;
}

/** The exact unit price that an amount written as a price stands for. */
export function unitPriceOf(price: Amount): UnitPrice {
  return { commodity: price.commodity, perUnit: rationalOfAmount(price) };
}

/**
 * What a written amount adds to its transaction's balance. Ledger weighs a posting at its lot
 * price when the lot price is in the cost's commodity or there is no cost, so a sale annotated
 * with its basis needs a gain posting; otherwise at its cost; otherwise at its amount.
 */
export function weightOf(posting: WeighedPosting): Amount | undefined {
  if (posting.amount === undefined) {
    return undefined;
  }
  const amount = posting.amount.value;
  const lotPrice = posting.lot?.price?.amount.value;
  const cost = posting.cost;
  if (
    lotPrice !== undefined &&
    (cost === undefined || cost.amount.value.commodity === lotPrice.commodity)
  ) {
    return multiplyAmount(amount, lotPrice);
  }
  if (cost === undefined) {
    return amount;
  }
  return cost.kind === "unit"
    ? multiplyAmount(amount, cost.amount.value)
    : signedLike(amount, cost.amount.value);
}

/** The cost of one unit from `@` or `@@`; undefined without a cost or for a zero quantity. */
export function unitCostOf(posting: WeighedPosting): UnitPrice | undefined {
  const cost = posting.cost;
  const amount = posting.amount?.value;
  if (cost === undefined || amount === undefined || amount.quantity === 0n) {
    return undefined;
  }
  const price = rationalOfAmount(cost.amount.value);
  if (cost.kind === "unit") {
    return { commodity: cost.amount.value.commodity, perUnit: price };
  }
  const units = rationalOfAmount(amount);
  const magnitude = units.numerator < 0n ? { ...units, numerator: -units.numerator } : units;
  return { commodity: cost.amount.value.commodity, perUnit: divideRationals(price, magnitude) };
}

/** The fixated price of one unit, from `{=price}` or from `@ =price` and `@@ =price`. */
export function fixationOf(posting: WeighedPosting): UnitPrice | undefined {
  const lotPrice = posting.lot?.price;
  if (lotPrice !== undefined) {
    return lotPrice.fixated ? unitPriceOf(lotPrice.amount.value) : undefined;
  }
  return posting.cost?.fixated === true ? unitCostOf(posting) : undefined;
}

import type { Amount } from "@ledgerlib/core";
import type { AmountFields } from "../types.js";

/** The exact value of a quantity written as a plain decimal. */
export function amountOf({ quantity, commodity }: AmountFields): Amount {
  const [whole = "", fraction = ""] = quantity.split(".");
  return { quantity: BigInt(whole + fraction), scale: fraction.length, commodity };
}

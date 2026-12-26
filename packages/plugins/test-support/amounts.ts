import type { Amount } from "@ledgerlib/core";

/** An amount written as decimal text, such as `amountOf("1.50", "$")`. */
export function amountOf(text: string, commodity: string): Amount {
  const [whole = "0", fraction = ""] = text.split(".");
  return { quantity: BigInt(whole + fraction), scale: fraction.length, commodity };
}

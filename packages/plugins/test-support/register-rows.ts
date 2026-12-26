import type { Amount } from "@ledgerlib/core";
import type { RegisterPosting } from "../src/register/register-service.js";

/** The one amount a register row has when no depth merges postings. */
export function singleAmountOf(row: RegisterPosting): Amount {
  const [amount] = row.amounts;
  if (amount === undefined || row.amounts.length !== 1) {
    throw new Error(
      `Expected one amount on the row for ${row.account}, got ${row.amounts.length}.`,
    );
  }
  return amount;
}

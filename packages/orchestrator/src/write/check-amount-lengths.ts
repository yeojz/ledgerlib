import { failed, succeeded, type Outcome } from "../outcome.js";
import { utf8Length } from "./utf8-length.js";

// ledger reads at most this many bytes of a number, and of a commodity, then refuses the whole journal over the rest.
const longest = 255;

/** Refuses an amount whose number, its sign and marks included, or whose commodity is longer than ledger reads. `written` is the amount as the journal would hold it. */
export function checkAmountLengths({
  written,
  commodity,
  field,
}: {
  written: string;
  commodity: string;
  field: string;
}): Outcome<undefined, string> {
  const commodityLength = utf8Length(commodity);
  if (commodityLength > longest) {
    return failed(
      `The commodity of the ${field} is ${commodityLength} bytes long, and ledger refuses a journal with one longer than ${longest}. Give it a shorter name.`,
    );
  }
  const number = written.replace(commodity, "").trim();
  return number.length > longest
    ? failed(
        `The number of the ${field} would be ${number.length} characters long with its sign and marks, and ledger refuses a journal with one longer than ${longest}. Give it fewer digits.`,
      )
    : succeeded(undefined);
}

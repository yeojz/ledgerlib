import { type ValuationRequest } from "@ledgerlib/orchestrator";
import { formatMoment } from "@ledgerlib/orchestrator/internal";
import { splitValuationArgs } from "@ledgerlib/plugins/internal";

export type SplitValuation = {
  readonly valuation: ValuationRequest;
  /** Everything else, with the `--` that ends the options kept in place. */
  readonly others: readonly string[];
  readonly asksForValuation: boolean;
};

function toValuationRequest(words: readonly string[]): ValuationRequest {
  let market = false;
  let basis = false;
  let exchange: string | undefined;
  let now: string | undefined;
  for (let position = 0; position < words.length; position += 1) {
    const word = words[position];
    if (word === "-V" || word === "--market") {
      market = true;
    } else if (word === "-B" || word === "--basis") {
      basis = true;
    } else if (word === "-X" || word === "--exchange") {
      position += 1;
      exchange = words[position];
    } else if (word === "--now") {
      position += 1;
      now = words[position];
    }
  }
  return {
    ...(market ? { market } : {}),
    ...(basis ? { basis } : {}),
    ...(exchange === undefined ? {} : { exchange }),
    ...(now === undefined ? {} : { now }),
  };
}

/**
 * Throws `ReportArgsError` for a flag that is malformed or given twice. Only what comes before `--` can be a flag.
 * A valuation without `--now` gets the moment of `now`, which is read only then.
 */
export function splitValuation(argv: readonly string[], now: () => Date): SplitValuation {
  const terminator = argv.indexOf("--");
  const flagged = terminator === -1 ? argv : argv.slice(0, terminator);
  const literal = terminator === -1 ? [] : argv.slice(terminator);
  const { valuationArgs, rest } = splitValuationArgs(flagged, () => formatMoment(now()));
  return {
    valuation: toValuationRequest(valuationArgs),
    others: [...rest, ...literal],
    asksForValuation: valuationArgs.length > 0,
  };
}

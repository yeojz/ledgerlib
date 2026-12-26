import { parse } from "@ledgerlib/core";
import type { AmountView, PostingView } from "@ledgerlib/core";

/** The first account and commodity a journal uses but does not declare, each when there is one. */
export type UndeclaredNames = { readonly account?: string; readonly commodity?: string };

function commoditiesOf(posting: PostingView): readonly string[] {
  return [posting.amount, posting.cost?.amount, posting.lot?.price?.amount]
    .filter((amount): amount is AmountView => amount !== undefined)
    .map((amount) => amount.value.commodity);
}

/**
 * Names for the cross-revision run's declarations, so they reach the write path's first-use
 * placement: the first account a posting names and the first commodity a posting amount, cost,
 * lot price or price line names, in file order, among those no top-level directive declares.
 * Picked once from this checkout when the corpus is written, so both revisions get the same calls.
 */
export function undeclaredNames(source: string): UndeclaredNames {
  const { tables } = parse(source);
  const declared = (keyword: string): ReadonlySet<string> =>
    new Set(tables.directives(keyword).map(({ argument }) => argument));
  const accounts = declared("account");
  const commodities = declared("commodity");
  let account: string | undefined;
  let commodity: string | undefined;
  for (const entry of tables.entries) {
    if (account !== undefined && commodity !== undefined) {
      break;
    }
    let used: { readonly accounts: readonly string[]; readonly commodities: readonly string[] };
    if (entry.kind === "transaction") {
      used = {
        accounts: entry.postings.map((posting) => posting.account),
        commodities: entry.postings.flatMap(commoditiesOf),
      };
    } else if (entry.kind === "directive" && entry.price !== undefined) {
      const { price } = entry;
      used = { accounts: [], commodities: [price.commodity, price.price.value.commodity] };
    } else {
      continue;
    }
    account ??= used.accounts.find((name) => name !== "" && !accounts.has(name));
    commodity ??= used.commodities.find((name) => name !== "" && !commodities.has(name));
  }
  return {
    ...(account === undefined ? {} : { account }),
    ...(commodity === undefined ? {} : { commodity }),
  };
}

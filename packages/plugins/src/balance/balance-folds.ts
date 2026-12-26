import { defineService } from "@ledgerlib/core";
import type { ServiceKey } from "@ledgerlib/core";
import type { PostingMeasure } from "../commodity-totals/commodity-totals.js";
import type { PostingGroups } from "./summarise.js";

/** How many balance folds one journal keeps in a run result: the four used last. */
export const foldsKept = 4;

/** What one balance request needs worked out, unless a fold the run keeps answers it. */
export type FoldRequest = {
  /** Names the fold: the period, the payee patterns and the measure. */
  readonly selection: string;
  readonly measure: PostingMeasure;
  /** The fold of the postings the request's account patterns match, as a run's first request takes. */
  readonly matching: () => PostingGroups;
  /** The fold of every account of the selection, which any account patterns can be applied to. */
  readonly whole: () => PostingGroups;
  /** The commodities the postings are measured in. */
  readonly commodities: () => ReadonlySet<string>;
};

export type FoldAnswer = {
  readonly fold: PostingGroups;
  readonly commodities: ReadonlySet<string>;
};

/**
 * What the balance report keeps for one journal of a run result. A run's first request is
 * answered as if nothing were kept: it folds only the postings it shows and keeps nothing, so a
 * run that answers one request, as a command-line run does, does no more than that. From the
 * second request on, the fold of each of the four selections used last is kept whole, and the
 * commodities of each measure.
 */
export type BalanceFolds = {
  readonly answer: (request: FoldRequest) => FoldAnswer;
};

/** Kept by the balance plugin alone, so it is no plugin service another plugin reads. */
export const balanceFoldsKey: ServiceKey<BalanceFolds> = defineService("balance-folds");

export function createBalanceFolds(): BalanceFolds {
  let asked = 0;
  // A map lists its keys in the order they were set, so the first is the one used longest ago.
  const folds = new Map<string, PostingGroups>();
  const commodities = new Map<PostingMeasure, ReadonlySet<string>>();
  const foldOf = (selection: string, whole: () => PostingGroups): PostingGroups => {
    const kept = folds.get(selection);
    if (kept !== undefined) {
      folds.delete(selection);
      folds.set(selection, kept);
      return kept;
    }
    const folded = whole();
    folds.set(selection, folded);
    const oldest = folds.keys().next();
    if (folds.size > foldsKept && oldest.done !== true) {
      folds.delete(oldest.value);
    }
    return folded;
  };
  const commoditiesOf = (measure: PostingMeasure, walk: () => ReadonlySet<string>) => {
    let measured = commodities.get(measure);
    if (measured === undefined) {
      measured = walk();
      commodities.set(measure, measured);
    }
    return measured;
  };
  return {
    answer: (request) => {
      asked += 1;
      if (asked === 1) {
        return { fold: request.matching(), commodities: request.commodities() };
      }
      return {
        fold: foldOf(request.selection, request.whole),
        commodities: commoditiesOf(request.measure, request.commodities),
      };
    },
  };
}

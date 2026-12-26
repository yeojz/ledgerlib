import type { Amount } from "@ledgerlib/core";
import type { JournalPostingEntry, TargetPosting } from "./journal-analysis.js";
import { isUnder } from "./journal-analysis.js";

/** Why a journal posting with one amount is or is not paired with a posting of the journal it names. */
export type PairingOutcome =
  | { readonly kind: "paired"; readonly remote: TargetPosting }
  | {
      readonly kind: "ambiguous";
      readonly candidates: number;
      /** The only candidate also fits other postings of the local journal. */
      readonly contested: boolean;
    }
  | {
      /** The only candidate also fits a journal posting of a third journal. */
      readonly kind: "claimed-twice";
      readonly claimed: TargetPosting;
      readonly other: JournalPostingEntry;
    }
  | {
      /**
       * The one posting that points back and fits would be the counterpart but for a remote
       * account: this posting's, which the counterpart is not under (`ours`), or the
       * counterpart's, which this posting is not under (`theirs`).
       */
      readonly kind: "remote-mismatch";
      readonly whose: "ours" | "theirs";
      readonly counterpart: TargetPosting;
    }
  | { readonly kind: "unpaired" };

// Equal values share a key whatever their scale: 500.0 and 500.00 both become 500.
function normalisedQuantity(amount: Amount, negated: boolean): string {
  let { quantity, scale } = amount;
  while (scale > 0 && quantity % 10n === 0n) {
    quantity /= 10n;
    scale -= 1;
  }
  return `${negated ? -quantity : quantity}e${scale}`;
}

type Keyed = Pick<TargetPosting, "side" | "link">;

// A link replaces the date: a linked posting only ever fits postings with the same link.
function matchKey(entry: Keyed, amount: Amount, negated: boolean): string {
  const anchor =
    entry.link === undefined ? { date: entry.side.transaction.date } : { link: entry.link };
  return JSON.stringify([anchor, amount.commodity, normalisedQuantity(amount, negated)]);
}

/*
 * The rule of a fit, which `resolveClaims` applies a group at a time: a claimant, a journal
 * posting naming the target's journal, may pair with a target of the opposite amount on its date
 * or link. A target that is a journal posting must point back, and a plain one may pair only
 * through the claimant's remote account; each side's remote account, when it names one, must hold
 * the other side's posting.
 */

/** Each journal posting's outcome, and each target's paired claimant, for every pairing into one journal. */
export type ClaimsInto = {
  readonly outcomeOf: (claimant: JournalPostingEntry) => PairingOutcome | undefined;
  /** The journal posting paired with a target, by the target's posting row, or undefined. */
  readonly pairedWith: (row: number) => JournalPostingEntry | undefined;
};

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const bucket = map.get(key);
  if (bucket === undefined) {
    map.set(key, [value]);
  } else {
    bucket.push(value);
  }
}

// The key of the postings that point back at `journal` among those of `key`.
function backKey(key: string, journal: string): string {
  return `${key}\u0000${journal}`;
}

/**
 * The claimants of one target, as `outcomeOf` reads them: how many fit it, and the earliest
 * claimant of each of the first two journals among them, enough to find one of a journal other
 * than any given one without listing them all.
 */
type Fitted = {
  readonly count: number;
  readonly earliest: readonly JournalPostingEntry[];
};

const noneFitted: Fitted = { count: 0, earliest: [] };

/**
 * `earliest` with `claimant` in its journal's place when it came first, or added for a journal it
 * lacks, keeping the two that came first: a journal it drops can only return earlier still.
 */
function withEarliest(
  earliest: readonly JournalPostingEntry[],
  claimant: JournalPostingEntry,
  order: ReadonlyMap<JournalPostingEntry, number>,
): readonly JournalPostingEntry[] {
  const at = (entry: JournalPostingEntry) => order.get(entry) ?? 0;
  const same = earliest.find((each) => each.side.journal === claimant.side.journal);
  if (same !== undefined && at(same) <= at(claimant)) {
    return earliest;
  }
  const merged = [...earliest.filter((each) => each !== same), claimant];
  return merged.toSorted((left, right) => at(left) - at(right)).slice(0, 2);
}

/** Postings of one key that share what `fits` reads of their side, with that side's remote account. */
type Group<T> = { readonly remote: string | undefined; readonly members: T[] };

function groupBy<T>(
  groups: Map<string, Map<string, Group<T>>>,
  key: string,
  by: string,
  remote: string | undefined,
  member: T,
): void {
  let byGroup = groups.get(key);
  if (byGroup === undefined) {
    byGroup = new Map();
    groups.set(key, byGroup);
  }
  const group = byGroup.get(by);
  if (group === undefined) {
    byGroup.set(by, { remote, members: [member] });
  } else {
    group.members.push(member);
  }
}

/**
 * Resolves every journal posting of the set that names one journal, `claimants`, against that
 * journal's `targets`. A claimant is paired when it fits one target only and that target fits no
 * other claimant: a second one of the same journal is a tie, and one of another journal a claim
 * twice over. Every journal of the set resolves the same claims from the same postings, so each
 * reaches the same pairs whichever journal is the focus.
 *
 * Many postings of one amount on one date must not cost the square of their number, so nothing is
 * worked out once for each claimant over its whole bucket. The targets of a key are split into
 * plain ones, which a claimant fits through its remote account alone, and those that point back,
 * grouped by the journal they point at and their own remote account. A claimant's candidates
 * depend only on its key, journal and remote account and on which of those groups' remote
 * accounts hold its account, so each such set of candidates is worked out once. The claimants of
 * a key are grouped the same way, by journal and remote account, so a target counts its
 * claimants group by group, and the postings that are no other claimant's pair are found once for
 * each bucket of postings that point back.
 */
export function resolveClaims(
  claimants: readonly JournalPostingEntry[],
  targets: readonly TargetPosting[],
): ClaimsInto {
  const plainByKey = new Map<string, TargetPosting[]>();
  const backByKey = new Map<string, TargetPosting[]>();
  const backGroups = new Map<string, Map<string, Group<TargetPosting>>>();
  for (const target of targets) {
    if (target.amount === undefined) {
      continue;
    }
    const key = matchKey(target, target.amount, false);
    if (target.reference === undefined) {
      pushTo(plainByKey, key, target);
    } else {
      const back = backKey(key, target.reference.journal);
      pushTo(backByKey, back, target);
      const remote = target.reference.remote;
      groupBy(backGroups, back, JSON.stringify(remote ?? null), remote, target);
    }
  }
  const order = new Map<JournalPostingEntry, number>();
  const claimantGroups = new Map<string, Map<string, Group<JournalPostingEntry>>>();
  for (const [at, claimant] of claimants.entries()) {
    order.set(claimant, at);
    if (claimant.amount !== undefined) {
      const remote = claimant.reference.remote;
      groupBy(
        claimantGroups,
        matchKey(claimant, claimant.amount, false),
        JSON.stringify([claimant.side.journal, remote ?? null]),
        remote,
        claimant,
      );
    }
  }

  const candidateMemo = new Map<string, readonly TargetPosting[]>();
  const candidatesOf = (claimant: JournalPostingEntry, key: string): readonly TargetPosting[] => {
    const ours = claimant.reference.remote;
    const back = backKey(key, claimant.side.journal);
    const groups = [...(backGroups.get(back)?.values() ?? [])];
    // The plain path of two-sided pairing, unchanged: every posting that points back fits.
    if (ours === undefined && groups.every((group) => group.remote === undefined)) {
      return backByKey.get(back) ?? [];
    }
    const account = claimant.side.posting.account;
    const held = groups.flatMap((group, at) =>
      group.remote === undefined || isUnder(account, group.remote) ? [at] : [],
    );
    const memo = JSON.stringify([back, ours ?? null, held]);
    let candidates = candidateMemo.get(memo);
    if (candidates === undefined) {
      const underOurs = (target: TargetPosting) =>
        ours === undefined || isUnder(target.side.posting.account, ours);
      candidates = [
        ...(ours === undefined ? [] : (plainByKey.get(key) ?? []).filter(underOurs)),
        ...held.flatMap((at) => (groups[at]?.members ?? []).filter(underOurs)),
      ];
      candidateMemo.set(memo, candidates);
    }
    return candidates;
  };

  // The claimants of one group whose accounts a remote account holds, worked out once each.
  const heldMemo = new Map<
    Group<JournalPostingEntry>,
    Map<string, readonly JournalPostingEntry[]>
  >();
  const heldBy = (
    group: Group<JournalPostingEntry>,
    remote: string,
  ): readonly JournalPostingEntry[] => {
    let byRemote = heldMemo.get(group);
    if (byRemote === undefined) {
      byRemote = new Map();
      heldMemo.set(group, byRemote);
    }
    let held = byRemote.get(remote);
    if (held === undefined) {
      held = group.members.filter((claimant) => isUnder(claimant.side.posting.account, remote));
      byRemote.set(remote, held);
    }
    return held;
  };
  const fittedMemo = new Map<TargetPosting, Fitted>();
  const fittedOf = (target: TargetPosting): Fitted => {
    let fitted = fittedMemo.get(target);
    if (fitted === undefined) {
      fitted = noneFitted;
      const amount = target.amount;
      const groups =
        amount === undefined
          ? []
          : [...(claimantGroups.get(matchKey(target, amount, true))?.values() ?? [])];
      const theirs = target.reference;
      for (const group of groups) {
        const journal = group.members[0]?.side.journal;
        // `fits`, read for a whole group: the target's side first, then the claimants' remote account.
        const ours = group.remote;
        if (theirs === undefined ? ours === undefined : theirs.journal !== journal) {
          continue;
        }
        if (ours !== undefined && !isUnder(target.side.posting.account, ours)) {
          continue;
        }
        const found = theirs?.remote === undefined ? group.members : heldBy(group, theirs.remote);
        // A group is of one journal and in claimant order, so its first is that journal's earliest.
        const [first] = found;
        if (first !== undefined) {
          fitted = {
            count: fitted.count + found.length,
            earliest: withEarliest(fitted.earliest, first, order),
          };
        }
      }
      fittedMemo.set(target, fitted);
    }
    return fitted;
  };
  // The postings that point back and are no claimant's, for each bucket, worked out once.
  const freeMemo = new Map<string, readonly TargetPosting[]>();
  const freeOf = (back: string): readonly TargetPosting[] => {
    let free = freeMemo.get(back);
    if (free === undefined) {
      free = (backByKey.get(back) ?? []).filter((target) => fittedOf(target).count === 0);
      freeMemo.set(back, free);
    }
    return free;
  };

  const outcomes = new Map<JournalPostingEntry, PairingOutcome>();
  const paired = new Map<number, JournalPostingEntry>();
  for (const claimant of claimants) {
    if (claimant.amount === undefined) {
      continue;
    }
    const key = matchKey(claimant, claimant.amount, true);
    const outcome = outcomeOf(claimant, candidatesOf(claimant, key), fittedOf, () =>
      freeOf(backKey(key, claimant.side.journal)),
    );
    outcomes.set(claimant, outcome);
    if (outcome.kind === "paired") {
      paired.set(outcome.remote.side.posting.row, claimant);
    }
  }
  return {
    outcomeOf: (claimant) => outcomes.get(claimant),
    pairedWith: (row) => paired.get(row),
  };
}

function outcomeOf(
  claimant: JournalPostingEntry,
  candidates: readonly TargetPosting[],
  fittedOf: (target: TargetPosting) => Fitted,
  free: () => readonly TargetPosting[],
): PairingOutcome {
  const only = candidates[0];
  if (only === undefined) {
    // A posting another claimant fits is that claimant's, so it is no near miss of this one.
    return mismatchOf(claimant, free()) ?? { kind: "unpaired" };
  }
  if (candidates.length > 1) {
    return { kind: "ambiguous", candidates: candidates.length, contested: false };
  }
  const fitted = fittedOf(only);
  const other = fitted.earliest.find((each) => each.side.journal !== claimant.side.journal);
  if (other !== undefined) {
    return { kind: "claimed-twice", claimed: only, other };
  }
  if (fitted.count > 1) {
    return { kind: "ambiguous", candidates: 1, contested: true };
  }
  return { kind: "paired", remote: only };
}

/**
 * The one posting that points back, fits but for a remote account, and fits no other claimant,
 * as a mismatch; with none, or several, the claimant is unpaired.
 */
function mismatchOf(
  claimant: JournalPostingEntry,
  pointingBack: readonly TargetPosting[],
): PairingOutcome | undefined {
  // Read without copying the rest: a bucket may hold every posting of one amount and date.
  const [counterpart] = pointingBack;
  if (counterpart === undefined || pointingBack.length > 1) {
    return undefined;
  }
  const ours = claimant.reference.remote;
  const whose =
    ours !== undefined && !isUnder(counterpart.side.posting.account, ours) ? "ours" : "theirs";
  return { kind: "remote-mismatch", whose, counterpart };
}

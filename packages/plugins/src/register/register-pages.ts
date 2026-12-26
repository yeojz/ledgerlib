import type { ServiceKey } from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import { addTotalsInto } from "../commodity-totals/commodity-totals.js";
import type { MeasuredTotal, PostingMeasure } from "../commodity-totals/commodity-totals.js";
import type { RegisterSource } from "./register-service.js";

/** How many rows a register's index walks past at most to reach a page: it keeps the running total every this many shown rows. */
export const rowsBetweenCheckpoints = 1_000;

/** How many register indexes one journal keeps in a run result: the four used last. */
export const indexesKept = 4;

/** Where a walk may start again: a position of the source, how many shown rows come before it, and the running total there. */
type Checkpoint = {
  readonly position: number;
  readonly shownBefore: number;
  readonly totals: ReadonlyMap<string, MeasuredTotal>;
};

/**
 * One register's pages, for one selection: its rows as a source that can start again at any
 * position, how many rows it shows, and the running total at the first position after every
 * thousand shown rows. Derived state of the run: kept only by the register's pages plugin service.
 */
export type RegisterIndex<Row> = {
  readonly source: RegisterSource<Row>;
  readonly rowCount: number;
  readonly checkpoints: readonly Checkpoint[];
};

type Measured = { readonly measuredAmounts: readonly MeasuredTotal[] };

/**
 * Walks a source once, as its first page asks: counts the rows it shows, as `shows` decides, and
 * keeps a checkpoint at the first position after every thousand of them. Every row, shown or
 * not, adds to the running total, as the whole register adds it.
 */
export function buildRegisterIndex<Row extends Measured>(
  source: RegisterSource<Row>,
  shows: (row: Row) => boolean,
): RegisterIndex<Row> {
  const totals = new Map<string, MeasuredTotal>();
  const checkpoints: Checkpoint[] = [];
  let shown = 0;
  let nextAt = 0;
  for (let position = 0; position < source.positions; position += 1) {
    if (shown >= nextAt) {
      checkpoints.push({ position, shownBefore: shown, totals: new Map(totals) });
      nextAt = shown + rowsBetweenCheckpoints;
    }
    for (const row of source.rowsAt(position)) {
      addTotalsInto(totals, row.measuredAmounts);
      if (shows(row)) {
        shown += 1;
      }
    }
  }
  return { source, rowCount: shown, checkpoints };
}

/** The last checkpoint with no more than `shown` rows before it; the first always has none. */
function checkpointBefore(
  checkpoints: readonly Checkpoint[],
  shown: number,
): Checkpoint | undefined {
  let low = 0;
  let high = checkpoints.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((checkpoints[middle]?.shownBefore ?? 0) <= shown) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return checkpoints[low];
}

/** A page's shown rows, and the shown row just before it, which lays out its first line as the whole register does. */
export type RegisterPageRows<Shown> = {
  readonly before: Shown | undefined;
  readonly rows: readonly Shown[];
};

/**
 * The shown rows `start` up to and not including `end`, and the one before them, walked from the
 * checkpoint before them with its running total; `finish` makes a shown row with the total so far.
 */
export function registerPageRows<Row extends Measured, Shown>(
  index: RegisterIndex<Row>,
  start: number,
  end: number,
  shows: (row: Row) => boolean,
  finish: (row: Row, totals: ReadonlyMap<string, MeasuredTotal>) => Shown,
): RegisterPageRows<Shown> {
  if (start >= end) {
    return { before: undefined, rows: [] };
  }
  const from = start === 0 ? 0 : start - 1;
  const checkpoint = checkpointBefore(index.checkpoints, from);
  if (checkpoint === undefined) {
    return { before: undefined, rows: [] };
  }
  const totals = new Map(checkpoint.totals);
  const rows: Shown[] = [];
  let before: Shown | undefined;
  let shown = checkpoint.shownBefore;
  for (let position = checkpoint.position; position < index.source.positions; position += 1) {
    for (const row of index.source.rowsAt(position)) {
      addTotalsInto(totals, row.measuredAmounts);
      if (!shows(row)) {
        continue;
      }
      if (shown === start - 1) {
        before = finish(row, totals);
      } else if (shown >= start) {
        rows.push(finish(row, totals));
      }
      shown += 1;
      if (shown >= end) {
        return { before, rows };
      }
    }
  }
  return { before, rows };
}

/** The register's indexes of one journal, by the request that built each: its words and its decimals cap. */
export type RegisterPages = {
  /** The index named `key`, built by `build` when this journal keeps none, kept with the three used before it. */
  readonly indexFor: <Row>(key: string, build: () => RegisterIndex<Row>) => RegisterIndex<Row>;
  /**
   * The commodities every posting is measured in, by each amount or by its cost basis, which choose
   * the styles a page is shown in: worked out over every posting by a measure's first page, and kept
   * beside the indexes, since a page shows a few rows and should not read every posting again.
   */
  readonly commoditiesFor: (
    measure: PostingMeasure,
    work: () => ReadonlySet<string>,
  ) => ReadonlySet<string>;
};

export const registerPagesKey: ServiceKey<RegisterPages> = defineService("register-pages");

/** An empty set of indexes, which the register's first page for each selection fills; the run result alone holds it. */
export function createRegisterPages(): RegisterPages {
  const kept = new Map<string, RegisterIndex<unknown>>();
  const commodities = new Map<PostingMeasure, ReadonlySet<string>>();
  return {
    commoditiesFor: (measure, work) => {
      let found = commodities.get(measure);
      if (found === undefined) {
        found = work();
        commodities.set(measure, found);
      }
      return found;
    },
    indexFor: <Row>(key: string, build: () => RegisterIndex<Row>): RegisterIndex<Row> => {
      const found = kept.get(key) as RegisterIndex<Row> | undefined;
      // A hit counts as a use: the index moves to the back, and the one used longest ago goes first.
      kept.delete(key);
      const index = found ?? build();
      kept.set(key, index as RegisterIndex<unknown>);
      if (kept.size > indexesKept) {
        const oldest = kept.keys().next();
        if (oldest.done !== true) {
          kept.delete(oldest.value);
        }
      }
      return index;
    },
  };
}

/**
 * What names a register's index: every word of the request but the moment given with --now, and
 * the decimals cap, so a request that differs in any of them is built afresh. The moment is left
 * out because a register values each row at its own date and never reads it, so the pages of a
 * valuation the caller gives no moment for, which the orchestrator values at its clock to the second,
 * share one index; register-pages-moment.test.ts fails if a register's answer comes to depend on it.
 */
export function registerIndexKey(args: readonly string[], decimalsMax: number): string {
  const flagsEnd = args.includes("--") ? args.indexOf("--") : args.length;
  const now = args.slice(0, flagsEnd).indexOf("--now");
  const named = now === -1 ? args : args.toSpliced(now, 2);
  return JSON.stringify([named, decimalsMax]);
}

import type { CommodityStyle, ServiceKey } from "@ledgerlib/core";
import { defineService } from "@ledgerlib/core";
import type { LotsReport } from "./render.js";

/** How many lots reports one journal keeps for its pages in a run result: the four asked for last. */
export const reportsKept = 4;

/**
 * A lots report as its pages read it: its open lots and disposals, as booked for the run, and the
 * styles the whole report is shown in, which every page is shown in too, worked out once.
 */
export type KeptLotsReport = {
  readonly report: LotsReport;
  readonly shown: ReadonlyMap<string, CommodityStyle>;
};

/** The lots reports one journal keeps for the requests asked a page at a time, by their account patterns. */
export type LotsPages = {
  /** The report the patterns name, made by `make` when none is kept, kept with the three asked for before it. */
  readonly reportFor: (args: readonly string[], make: () => KeptLotsReport) => KeptLotsReport;
};

export const lotsPagesKey: ServiceKey<LotsPages> = defineService("lots-pages");

/** No reports kept yet; the first page of each request makes its own, and the run result alone holds them. `made`, for tests, hears of each report made. */
export function createLotsPages(made?: (patterns: readonly string[]) => void): LotsPages {
  const kept = new Map<string, KeptLotsReport>();
  return {
    reportFor: (args, make) => {
      const key = JSON.stringify(args);
      const found = kept.get(key);
      // Asking again counts as a use: the report moves to the back, and the one asked for longest ago goes first.
      kept.delete(key);
      let report = found;
      if (report === undefined) {
        report = make();
        made?.(args);
      }
      kept.set(key, report);
      if (kept.size > reportsKept) {
        const oldest = kept.keys().next();
        if (oldest.done !== true) {
          kept.delete(oldest.value);
        }
      }
      return report;
    },
  };
}

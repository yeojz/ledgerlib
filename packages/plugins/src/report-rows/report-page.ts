import type { ReportPage } from "@ledgerlib/core";
import { ReportArgsError } from "../report-args/report-args-error.js";

/** The rows of a report one page holds: from `start`, up to and not including `end`. */
export type PageSpan = { readonly start: number; readonly end: number };

function readOffset(offset: number | undefined): number {
  if (offset === undefined) {
    return 0;
  }
  if (!Number.isSafeInteger(offset)) {
    throw new ReportArgsError(
      `The offset must be a whole number, negative to count from the end, not ${String(offset)}.`,
    );
  }
  return offset;
}

function readLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new ReportArgsError(`The limit must be a whole number, 0 or more, not ${String(limit)}.`);
  }
  return limit;
}

/**
 * The rows of a report of `rowCount` rows that a page holds. A negative offset counts from the
 * end and starts at the first row when it reaches past it; an offset at or past the end gives an
 * empty page; a limit that runs past the end stops there; no limit runs to the end. An offset or a
 * limit that is not a whole number, or a negative limit, is refused; the orchestrator checks the same, and
 * the most rows a page may hold, before it reads a journal, and this check guards a caller of the run
 * result's report.
 */
export function pageSpanOf(rowCount: number, page: ReportPage): PageSpan {
  const offset = readOffset(page.offset);
  const limit = readLimit(page.limit);
  const start = offset < 0 ? Math.max(rowCount + offset, 0) : Math.min(offset, rowCount);
  const end = limit === undefined ? rowCount : Math.min(start + limit, rowCount);
  return { start, end };
}

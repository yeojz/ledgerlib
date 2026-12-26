import type { CalendarDate } from "@ledgerlib/core";

/** `YYYY-MM-DD`, the form reports print dates in. */
export function formatDate(date: CalendarDate): string {
  const month = String(date.month).padStart(2, "0");
  const day = String(date.day).padStart(2, "0");
  return `${String(date.year).padStart(4, "0")}-${month}-${day}`;
}

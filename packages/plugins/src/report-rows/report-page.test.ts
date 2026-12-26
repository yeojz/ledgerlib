import { describe, expect, it } from "vitest";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { pageSpanOf } from "./report-page.js";

describe("a page's span of a report's rows", () => {
  it("starts at the offset and holds at most the limit", () => {
    expect(pageSpanOf(100, { offset: 10, limit: 20 })).toEqual({ start: 10, end: 30 });
  });

  it("starts at the first row without an offset, and runs to the end without a limit", () => {
    expect(pageSpanOf(100, { limit: 5 })).toEqual({ start: 0, end: 5 });
    expect(pageSpanOf(100, { offset: 95 })).toEqual({ start: 95, end: 100 });
    expect(pageSpanOf(100, {})).toEqual({ start: 0, end: 100 });
  });

  it("counts a negative offset from the end, so the last rows come without knowing the count", () => {
    expect(pageSpanOf(100, { offset: -10, limit: 10 })).toEqual({ start: 90, end: 100 });
    expect(pageSpanOf(100, { offset: -10, limit: 3 })).toEqual({ start: 90, end: 93 });
  });

  it("starts at the first row for a negative offset past the start", () => {
    expect(pageSpanOf(100, { offset: -150, limit: 10 })).toEqual({ start: 0, end: 10 });
  });

  it("ends at the last row for a limit that runs past the end", () => {
    expect(pageSpanOf(100, { offset: 95, limit: 10 })).toEqual({ start: 95, end: 100 });
  });

  it("is empty for an offset at or beyond the row count, which is not a mistake", () => {
    expect(pageSpanOf(100, { offset: 100, limit: 10 })).toEqual({ start: 100, end: 100 });
    expect(pageSpanOf(100, { offset: 500, limit: 10 })).toEqual({ start: 100, end: 100 });
    expect(pageSpanOf(0, { offset: -1, limit: 10 })).toEqual({ start: 0, end: 0 });
  });

  it("takes any limit, since the orchestrator holds the cap", () => {
    expect(pageSpanOf(50_000, { limit: 20_000 })).toEqual({ start: 0, end: 20_000 });
  });

  it("is empty for a limit of 0, which asks for the row count alone", () => {
    expect(pageSpanOf(100, { offset: 3, limit: 0 })).toEqual({ start: 3, end: 3 });
  });

  it.each([
    [{ offset: 1.5 }, "The offset must be a whole number"],
    [{ offset: Number.NaN }, "The offset must be a whole number"],
    [{ offset: 2 ** 53 }, "The offset must be a whole number"],
    [{ limit: -1 }, "The limit must be a whole number, 0 or more, not"],
    [{ limit: 2.5 }, "The limit must be a whole number, 0 or more, not"],
    [{ limit: Number.POSITIVE_INFINITY }, "The limit must be a whole number, 0 or more, not"],
  ])("refuses %o", (page, message) => {
    expect(() => pageSpanOf(10, page)).toThrow(ReportArgsError);
    expect(() => pageSpanOf(10, page)).toThrow(message);
  });
});

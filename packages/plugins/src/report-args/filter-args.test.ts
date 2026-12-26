import { describe, expect, it } from "vitest";
import { ReportArgsError } from "./report-args-error.js";
import { splitFilterArgs } from "./filter-args.js";

const day = (year: number, month: number, date: number) => ({ year, month, day: date });
const open = { begin: undefined, end: undefined };

describe("splitFilterArgs", () => {
  it("leaves every other word, and everything from --, in rest", () => {
    expect(splitFilterArgs(["-V", "--now", "2024-01-01", "--", "-b", "Food"])).toEqual({
      filters: { span: open, interval: undefined, depth: undefined, sort: undefined },
      filterArgs: [],
      rest: ["-V", "--now", "2024-01-01", "--", "-b", "Food"],
    });
  });

  it("reads begin and end as the first day each names", () => {
    const { filters, filterArgs } = splitFilterArgs(["-b", "2024-02", "--end", "2025"]);
    expect(filters.span).toEqual({ begin: day(2024, 2, 1), end: day(2025, 1, 1) });
    expect(filterArgs).toEqual(["-b", "2024-02", "--end", "2025"]);
  });

  it("lets begin and end replace the bounds of a period", () => {
    const { filters } = splitFilterArgs(["-p", "2024-02", "-b", "2024-01-01"]);
    expect(filters.span).toEqual({ begin: day(2024, 1, 1), end: day(2024, 3, 1) });
    const ended = splitFilterArgs(["-e", "2024-05-01", "--period", "2024-02"]).filters;
    expect(ended.span).toEqual({ begin: day(2024, 2, 1), end: day(2024, 5, 1) });
  });

  it.each([
    ["-D", "day"],
    ["--daily", "day"],
    ["-W", "week"],
    ["--weekly", "week"],
    ["-M", "month"],
    ["--monthly", "month"],
    ["--quarterly", "quarter"],
    ["-Y", "year"],
    ["--yearly", "year"],
  ])("reads %s as an interval", (flag, interval) => {
    expect(splitFilterArgs([flag]).filters.interval).toBe(interval);
  });

  it("reads an interval from the period", () => {
    const { filters } = splitFilterArgs(["-p", "monthly from 2024-01-01 to 2024-07-01"]);
    expect(filters).toEqual({
      span: { begin: day(2024, 1, 1), end: day(2024, 7, 1) },
      interval: "month",
      depth: undefined,
      sort: undefined,
    });
  });

  it("reads depth and sort", () => {
    const { filters } = splitFilterArgs(["--depth", "2", "-S", "payee, -amount"]);
    expect(filters.depth).toBe(2);
    expect(filters.sort).toBe("payee, -amount");
  });

  it.each([
    [["-M", "-Y"], "An interval can be given only once"],
    [["-p", "weekly", "-M"], "An interval can be given only once"],
    [["-b", "2024", "-b", "2025"], '"-b" can be given only once'],
    [["--period", "2024", "-p", "2025"], '"-p" can be given only once'],
    [["--depth", "0"], '"--depth" needs a whole number of 1 or more'],
    [["--depth", "1.5"], '"--depth" needs a whole number of 1 or more'],
    [["--depth", "x"], '"--depth" needs a whole number of 1 or more'],
    [["-b"], '"-b" needs a date after it'],
    [["-S"], '"-S" needs sort keys after it'],
    [["-b", "2024-03-01", "-e", "2024-03-01"], "ends before it begins"],
    [["-M", "-b", "2024-01-10"], "starts on 2024-01-10, which does not begin a month"],
    [["-W", "-e", "2024-01-10"], "ends on 2024-01-10, which does not begin a week"],
    [["-p", "quarterly from 2024-02-01"], "starts on 2024-02-01, which does not begin a quarter"],
  ])("refuses %j", (args, message) => {
    expect(() => splitFilterArgs(args)).toThrow(ReportArgsError);
    expect(() => splitFilterArgs(args)).toThrow(message);
  });

  it("passes on any number of patterns after --", () => {
    const patterns = Array.from({ length: 150_000 }, (_, position) => `A${position}`);
    expect(splitFilterArgs(["--", ...patterns]).rest).toHaveLength(150_001);
  });

  it("accepts bounds that begin the interval", () => {
    const { filters } = splitFilterArgs(["-W", "-b", "2023-12-31", "-e", "2024-02-04"]);
    expect(filters.span).toEqual({ begin: day(2023, 12, 31), end: day(2024, 2, 4) });
  });
});

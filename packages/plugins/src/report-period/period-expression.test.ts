import { describe, expect, it } from "vitest";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { parseBoundary, parseInterval, parsePeriodExpression } from "./period-expression.js";

const day = (year: number, month: number, date: number) => ({ year, month, day: date });

describe("parsePeriodExpression", () => {
  it.each([
    ["2024", day(2024, 1, 1), day(2025, 1, 1)],
    ["2024-02", day(2024, 2, 1), day(2024, 3, 1)],
    ["2024/02", day(2024, 2, 1), day(2024, 3, 1)],
    ["2024-12", day(2024, 12, 1), day(2025, 1, 1)],
    ["2024-02-03", day(2024, 2, 3), day(2024, 2, 4)],
    ["2024/02/29", day(2024, 2, 29), day(2024, 3, 1)],
    ["in 2024-02", day(2024, 2, 1), day(2024, 3, 1)],
    ["  2024  ", day(2024, 1, 1), day(2025, 1, 1)],
  ])("reads %s as one span", (text, begin, end) => {
    expect(parsePeriodExpression(text)).toEqual({ interval: undefined, begin, end });
  });

  it.each([
    ["from 2024-02-01", day(2024, 2, 1), undefined],
    ["since 2024/02", day(2024, 2, 1), undefined],
    ["to 2024-03-31", undefined, day(2024, 3, 31)],
    ["until 2024", undefined, day(2024, 1, 1)],
    ["from 2024-01-10 to 2024-02-04", day(2024, 1, 10), day(2024, 2, 4)],
    ["to 2024-02-01 from 2024-01-10", day(2024, 1, 10), day(2024, 2, 1)],
    ["From 2024-02-01 UNTIL 2024-03", day(2024, 2, 1), day(2024, 3, 1)],
  ])("reads %s as its bounds, the end excluded", (text, begin, end) => {
    expect(parsePeriodExpression(text)).toEqual({ interval: undefined, begin, end });
  });

  it.each([
    ["monthly", "month", undefined, undefined],
    ["Weekly", "week", undefined, undefined],
    ["daily in 2024-02", "day", day(2024, 2, 1), day(2024, 3, 1)],
    ["quarterly 2024", "quarter", day(2024, 1, 1), day(2025, 1, 1)],
    ["yearly from 2024-01-01 to 2026-01-01", "year", day(2024, 1, 1), day(2026, 1, 1)],
  ])("reads the interval of %s", (text, interval, begin, end) => {
    expect(parsePeriodExpression(text)).toEqual({ interval, begin, end });
  });

  it.each([
    ["", "A period is empty"],
    ["   ", "A period is empty"],
    ["last month", '"last"'],
    ["this year", '"this"'],
    ["feb", '"feb"'],
    ["2/3", '"2/3"'],
    ["today", '"today"'],
    ["monthly foo", '"foo"'],
    ["monthly monthly", '"monthly"'],
    ["from 2024 from 2025", '"from"'],
    ["from", '"from" needs a date'],
    ["monthly in", '"in" needs a date'],
    ["2024-02-30", '"2024-02-30"'],
    ["2024-13", '"2024-13"'],
    ["1399", '"1399"'],
    ["2024 2025", '"2025"'],
    ["from 2024-03-01 to 2024-02-01", "ends before it begins"],
    ["from 2024-03-01 to 2024-03-01", "ends before it begins"],
  ])("refuses %j, naming what it cannot read", (text, message) => {
    expect(() => parsePeriodExpression(text)).toThrow(ReportArgsError);
    expect(() => parsePeriodExpression(text)).toThrow(message);
  });
});

describe("parseBoundary", () => {
  it.each([
    ["2024", day(2024, 1, 1)],
    ["2024/02", day(2024, 2, 1)],
    ["2024-02-15", day(2024, 2, 15)],
  ])("reads %s as the first day it names", (text, date) => {
    expect(parseBoundary(text, "begin")).toEqual(date);
  });

  it("names the field it could not read", () => {
    expect(() => parseBoundary("feb", "end")).toThrow(
      'The end date "feb" cannot be read. Write it as YYYY-MM-DD, YYYY-MM or YYYY, for example 2024-02-01.',
    );
  });
});

describe("parseInterval", () => {
  it.each([
    ["daily", "day"],
    ["weekly", "week"],
    ["monthly", "month"],
    ["quarterly", "quarter"],
    ["yearly", "year"],
  ])("reads %s", (text, interval) => {
    expect(parseInterval(text)).toBe(interval);
  });

  it("refuses an interval it does not read, listing the ones it does", () => {
    expect(() => parseInterval("fortnightly")).toThrow(
      '"fortnightly" is not an interval ledgerlib reads. Use one of daily, weekly, monthly, quarterly or yearly.',
    );
  });
});

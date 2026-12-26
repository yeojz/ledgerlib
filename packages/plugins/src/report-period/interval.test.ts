import { describe, expect, it } from "vitest";
import { intervalStart, isIntervalStart, nextIntervalStart } from "./interval.js";

const day = (year: number, month: number, date: number) => ({ year, month, day: date });

describe("intervalStart", () => {
  it.each([
    ["day", day(2024, 1, 5), day(2024, 1, 5)],
    ["week", day(2024, 1, 5), day(2023, 12, 31)],
    ["week", day(2024, 2, 4), day(2024, 2, 4)],
    ["week", day(2024, 2, 10), day(2024, 2, 4)],
    ["month", day(2024, 2, 29), day(2024, 2, 1)],
    ["quarter", day(2024, 5, 20), day(2024, 4, 1)],
    ["quarter", day(2024, 11, 30), day(2024, 10, 1)],
    ["year", day(2024, 8, 1), day(2024, 1, 1)],
  ] as const)("starts a %s containing %j on %j, weeks on Sunday", (interval, date, start) => {
    expect(intervalStart(date, interval)).toEqual(start);
  });
});

describe("nextIntervalStart", () => {
  it.each([
    ["day", day(2024, 2, 29), day(2024, 3, 1)],
    ["week", day(2023, 12, 31), day(2024, 1, 7)],
    ["month", day(2024, 12, 1), day(2025, 1, 1)],
    ["quarter", day(2024, 10, 1), day(2025, 1, 1)],
    ["year", day(2024, 1, 1), day(2025, 1, 1)],
  ] as const)("follows a %s starting %j with %j", (interval, start, next) => {
    expect(nextIntervalStart(start, interval)).toEqual(next);
  });
});

describe("isIntervalStart", () => {
  it.each([
    ["day", day(2024, 1, 5), true],
    ["week", day(2024, 1, 7), true],
    ["week", day(2024, 1, 8), false],
    ["month", day(2024, 2, 1), true],
    ["month", day(2024, 2, 2), false],
    ["quarter", day(2024, 4, 1), true],
    ["quarter", day(2024, 5, 1), false],
    ["year", day(2024, 1, 1), true],
    ["year", day(2024, 2, 1), false],
  ] as const)("says whether a %s starts on %j", (interval, date, starts) => {
    expect(isIntervalStart(date, interval)).toBe(starts);
  });
});

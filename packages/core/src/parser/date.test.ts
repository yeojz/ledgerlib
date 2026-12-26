import { describe, expect, it } from "vitest";
import { parseCalendarDate } from "./date.js";

describe("parseCalendarDate", () => {
  it.each([
    ["2024-01-05", { year: 2024, month: 1, day: 5 }],
    ["2024/12/31", { year: 2024, month: 12, day: 31 }],
    ["2024-02-29", { year: 2024, month: 2, day: 29 }],
    ["1400-01-01", { year: 1400, month: 1, day: 1 }],
    ["9999-12-31", { year: 9999, month: 12, day: 31 }],
    ["2000/02/29", { year: 2000, month: 2, day: 29 }],
  ])("reads %s", (text, expected) => {
    expect(parseCalendarDate(text)).toEqual(expected);
  });

  it.each([
    "2024-1-5",
    "2024-01/05",
    "2024/01-05",
    "24-01-05",
    "2023-02-29",
    "1900-02-29",
    "2024-04-31",
    "2024-13-01",
    "2024-00-10",
    "2024-01-00",
    "2024-01-05x",
    "1399-12-31",
    "0000-01-01",
  ])("rejects %s", (text) => {
    expect(parseCalendarDate(text)).toBeUndefined();
  });
});

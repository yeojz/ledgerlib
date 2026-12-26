import { describe, expect, it } from "vitest";
import { parseClockTime } from "./clock-time.js";

describe("parseClockTime", () => {
  it.each([
    ["00:00:00", { hour: 0, minute: 0, second: 0 }],
    ["09:30:05", { hour: 9, minute: 30, second: 5 }],
    ["23:59:59", { hour: 23, minute: 59, second: 59 }],
  ])("reads %s", (text, expected) => {
    expect(parseClockTime(text)).toEqual(expected);
  });

  it.each(["10:00", "1:02:03", "24:00:00", "10:60:00", "10:00:60", "10:00:00x", "ab:cd:ef"])(
    "rejects %s",
    (text) => {
      expect(parseClockTime(text)).toBeUndefined();
    },
  );
});

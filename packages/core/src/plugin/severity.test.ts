import { describe, expect, it } from "vitest";
import { compareStrictness } from "./severity.js";

describe("compareStrictness", () => {
  it("orders off below warning below error", () => {
    expect(compareStrictness("error", "warning")).toBe("stricter");
    expect(compareStrictness("error", "off")).toBe("stricter");
    expect(compareStrictness("warning", "off")).toBe("stricter");
    expect(compareStrictness("warning", "error")).toBe("looser");
    expect(compareStrictness("off", "error")).toBe("looser");
    expect(compareStrictness("off", "warning")).toBe("looser");
  });

  it("reports equal settings as equal", () => {
    expect(compareStrictness("error", "error")).toBe("equal");
    expect(compareStrictness("off", "off")).toBe("equal");
    expect(compareStrictness("warning", "warning")).toBe("equal");
  });
});

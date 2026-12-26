import { describe, expect, it } from "vitest";
import { appendAll } from "./append-all.js";

describe("appendAll", () => {
  it("leaves the target unchanged for an empty source", () => {
    const target = ["first"];
    appendAll(target, []);
    expect(target).toEqual(["first"]);
  });

  it("appends in order after the existing items", () => {
    const target = ["first"];
    appendAll(target, ["second", "third"]);
    expect(target).toEqual(["first", "second", "third"]);
  });

  it("appends 200000 items without throwing", () => {
    const target: string[] = [];
    appendAll(
      target,
      Array.from({ length: 200000 }, () => "item"),
    );
    expect(target).toHaveLength(200000);
  });
});

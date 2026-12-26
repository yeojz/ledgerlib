import { describe, expect, it } from "vitest";
import { defineService, defineColumn } from "./keys.js";

describe("defineService", () => {
  it("carries its kind and name", () => {
    expect(defineService<string>("accounts")).toEqual({ kind: "service", name: "accounts" });
  });

  it("makes distinct keys for the same name", () => {
    expect(defineService<string>("accounts")).not.toBe(defineService<string>("accounts"));
  });
});

describe("defineColumn", () => {
  it("carries its kind, label and table", () => {
    expect(defineColumn("posting")<number>("test/balance")).toEqual({
      kind: "column",
      name: "test/balance",
      table: "posting",
    });
  });

  it("makes distinct keys for the same label", () => {
    expect(defineColumn("posting")<number>("test/balance")).not.toBe(
      defineColumn("posting")<number>("test/balance"),
    );
  });

  it("refuses a label that is not two kebab-case words, as plugin names and rule ids are", () => {
    for (const label of ["Test/Label", "a.b/c.d", "test/Label", "test-/label", "1test/label"]) {
      expect(() => defineColumn("posting")(label)).toThrow(/<plugin>\/<column>/);
    }
    expect(defineColumn("directive")("account-notes/note-2").name).toBe("account-notes/note-2");
  });
});

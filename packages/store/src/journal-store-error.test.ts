import { describe, expect, it } from "vitest";
import { isJournalStoreError, JournalStoreError } from "./journal-store-error.js";

describe("isJournalStoreError", () => {
  it("recognises a refusal of this class", () => {
    expect(isJournalStoreError(new JournalStoreError("journal/missing", "No journal here."))).toBe(
      true,
    );
  });

  it("recognises a refusal of another copy of the class, or plain data of its shape, by its name, code and message", () => {
    const shaped = { name: "JournalStoreError", code: "journal/moved", message: "It moved." };
    expect(isJournalStoreError(shaped)).toBe(true);
    expect(isJournalStoreError(Object.assign(new Error("It moved."), shaped))).toBe(true);
  });

  it.each([
    ["a code outside the list", { name: "JournalStoreError", code: "journal/gone", message: "x" }],
    ["a code that is not text", { name: "JournalStoreError", code: 404, message: "x" }],
    ["no code", { name: "JournalStoreError", message: "x" }],
    ["another name", { name: "Error", code: "journal/missing", message: "x" }],
    ["a message that is not text", { name: "JournalStoreError", code: "journal/missing" }],
    ["no object at all", "journal/missing"],
    ["null", null],
  ])("refuses %s", (_case, value) => {
    expect(isJournalStoreError(value)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { isJournalName } from "./journal-name.js";

describe("isJournalName", () => {
  it("accepts a single account segment", () => {
    expect(isJournalName("household")).toBe(true);
    expect(isJournalName("Household")).toBe(true);
    expect(isJournalName("shared house")).toBe(true);
  });

  it("refuses an empty name", () => {
    expect(isJournalName("")).toBe(false);
  });

  it("refuses a name with a colon, since it would be several segments", () => {
    expect(isJournalName("household:shared")).toBe(false);
  });

  it("refuses a name a posting line would cut short or read as something else", () => {
    expect(isJournalName("shared  house")).toBe(false);
    expect(isJournalName("shared\thouse")).toBe(false);
    expect(isJournalName(" household")).toBe(false);
    expect(isJournalName("household ")).toBe(false);
    expect(isJournalName("(household)")).toBe(false);
    expect(isJournalName("[household]")).toBe(false);
    expect(isJournalName("*household")).toBe(false);
    expect(isJournalName("!household")).toBe(false);
  });
});

import { versionOfText } from "@ledgerlib/store";
import { describe, expect, it } from "vitest";
import { journalVersionOf } from "./load-orchestrator.js";

describe("journalVersionOf", () => {
  it.each([
    ["ASCII text", "2024-01-02 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank\n"],
    ["non-ASCII text", "2024-01-02 Café über € \u{1f600}\n"],
    ["a lone surrogate, which both read as U+FFFD", "2024-01-02 Broken \ud800 text\n"],
    ["an empty journal", ""],
  ])("gives the version the orchestrator's versionOfText gives, for %s", (_name, text) => {
    expect(journalVersionOf(text)).toBe(versionOfText(text));
    expect(journalVersionOf(text)).toMatch(/^[0-9a-f]{32}$/);
  });
});

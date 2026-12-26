import { describe, expect, it } from "vitest";
import { lineEndingOf } from "./line-ending.js";

describe("lineEndingOf", () => {
  it("takes the first line ending the text uses", () => {
    expect(lineEndingOf("account Assets:Bank:Checking\r\naccount Income:Salary\n")).toBe("\r\n");
    expect(lineEndingOf("account Assets:Bank:Checking\naccount Income:Salary\r\n")).toBe("\n");
  });

  it("gives LF to text with no line ending", () => {
    expect(lineEndingOf("")).toBe("\n");
    expect(lineEndingOf("account Assets:Bank:Checking")).toBe("\n");
  });

  it("does not take a lone carriage return at the start for a CRLF journal", () => {
    expect(lineEndingOf("\naccount Assets:Bank:Checking\r\n")).toBe("\n");
  });
});

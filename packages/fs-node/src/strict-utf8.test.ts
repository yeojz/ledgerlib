import { describe, expect, it } from "vitest";
import { decodeUtf8Strictly } from "./strict-utf8.js";

describe("decodeUtf8Strictly", () => {
  it("decodes UTF-8 with non-ASCII text", () => {
    expect(decodeUtf8Strictly(Buffer.from("; Café, € and Ü\n", "utf8"))).toBe("; Café, € and Ü\n");
  });

  it("keeps a byte order mark", () => {
    expect(decodeUtf8Strictly(Buffer.from("\u{FEFF}; marked\n", "utf8"))).toBe(
      "\u{FEFF}; marked\n",
    );
  });

  it.each([
    ["a Latin-1 letter", [0x63, 0x61, 0x66, 0xe9]],
    ["a sequence cut short at the end", [0x61, 0xe2, 0x82]],
    ["an overlong encoding", [0xc0, 0xaf]],
    ["an encoded surrogate", [0xed, 0xa0, 0x80]],
  ])("refuses %s", (_, bytes) => {
    expect(decodeUtf8Strictly(Uint8Array.from(bytes))).toBeUndefined();
  });
});

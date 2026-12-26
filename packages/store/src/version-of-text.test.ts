import { describe, expect, it } from "vitest";
import { sha256Of, utf8Of, versionOfText } from "./version-of-text.js";

function hexOf(words: Uint32Array): string {
  return [...words].map((word) => word.toString(16).padStart(8, "0")).join("");
}

describe("sha256Of", () => {
  it.each([
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
    [
      "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1",
    ],
  ])("gives the standard digest of %j", (text, digest) => {
    expect(hexOf(sha256Of(utf8Of(text)))).toBe(digest);
  });

  it("gives the standard digest of a million a's, across many blocks", () => {
    expect(hexOf(sha256Of(utf8Of("a".repeat(1_000_000))))).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });

  it.each([55, 56, 63, 64, 65])("pads a message of %i bytes as the standard says", (size) => {
    // Lengths at the padding boundaries, checked against digests of the same length of "a".
    const known: Record<number, string> = {
      55: "9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318",
      56: "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a",
      63: "7d3e74a05d7db15bce4ad9ec0658ea98e3f06eeecf16b4c6fff2da457ddc2f34",
      64: "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
      65: "635361c48bb9eab14198e76ea8ab7f1a41685d6ad62aa9146d301d4f17eb0ae0",
    };
    expect(hexOf(sha256Of(utf8Of("a".repeat(size))))).toBe(known[size]);
  });
});

describe("utf8Of", () => {
  it("encodes one, two, three and four byte characters", () => {
    expect([...utf8Of("aé€\u{1f600}")]).toEqual([
      0x61, 0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80,
    ]);
  });

  it("encodes a lone surrogate, high or low, as U+FFFD", () => {
    expect([...utf8Of("\ud800x\udc00")]).toEqual([0xef, 0xbf, 0xbd, 0x78, 0xef, 0xbf, 0xbd]);
    expect([...utf8Of("\ud800")]).toEqual([0xef, 0xbf, 0xbd]);
  });
});

describe("versionOfText", () => {
  it("is the first 16 bytes of the digest, as 32 lowercase hex characters", () => {
    expect(versionOfText("abc")).toBe("ba7816bf8f01cfea414140de5dae2223");
  });

  it("changes when the text does, and is short whatever the text's length", () => {
    const journal = "2024-01-02 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank\n";
    expect(versionOfText(journal)).not.toBe(versionOfText(`${journal}\n`));
    expect(versionOfText(journal.repeat(1000))).toHaveLength(32);
  });
});

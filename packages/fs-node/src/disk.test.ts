import { describe, expect, it } from "vitest";
import { spellingBy } from "./disk.js";

/** The spelling a real path call that answers `answer` would give `path`. */
function spelled({ path, answer }: { path: string; answer: string }): string {
  return spellingBy(() => answer)(path);
}

describe("spellingBy", () => {
  it("takes an answer that differs only in letter case", () => {
    expect(spelled({ path: "/books/Main.journal", answer: "/books/main.journal" })).toBe(
      "/books/main.journal",
    );
    expect(spelled({ path: "c:\\BOOKS\\main.journal", answer: "C:\\Books\\main.journal" })).toBe(
      "C:\\Books\\main.journal",
    );
  });

  it("takes an answer in decomposed Unicode for a path in composed Unicode", () => {
    expect(spelled({ path: "/books/caf\u00e9.journal", answer: "/books/cafe\u0301.journal" })).toBe(
      "/books/cafe\u0301.journal",
    );
  });

  it("takes an answer that differs by a full case fold, as ß and SS do", () => {
    expect(spelled({ path: "/books/STRASSE.journal", answer: "/books/stra\u00dfe.journal" })).toBe(
      "/books/stra\u00dfe.journal",
    );
  });

  it.each([
    ["another name", "/books/other.journal"],
    ["one more name", "/private/books/main.journal"],
    ["one fewer name", "/main.journal"],
  ])("keeps the walk's spelling when the answer has %s", (_, answer) => {
    expect(spelled({ path: "/books/main.journal", answer })).toBe("/books/main.journal");
  });

  it.each([
    ["a long path", "\\\\?\\C:\\books\\main.journal"],
    ["a network share", "\\\\server\\share\\books\\main.journal"],
  ])("keeps the walk's spelling when the answer is written as %s", (_, answer) => {
    expect(spelled({ path: "C:\\books\\main.journal", answer })).toBe("C:\\books\\main.journal");
  });

  it("keeps the walk's spelling when the call fails", () => {
    const failing = spellingBy(() => {
      throw new Error("ENOENT");
    });
    expect(failing("/books/main.journal")).toBe("/books/main.journal");
  });
});

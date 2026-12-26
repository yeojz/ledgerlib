import { describe, expect, it } from "vitest";
import { includeTargetOf, matchIncludeNames, type IncludeEntry } from "./include-names.js";

const files = (...names: string[]): IncludeEntry[] => names.map((name) => ({ name, kind: "file" }));

function selected(path: string, entries: readonly IncludeEntry[]): readonly string[] | string {
  const target = includeTargetOf({ from: "main.journal", path });
  if (target.kind === "refused") {
    return target.reason;
  }
  const match = matchIncludeNames({ target, entries });
  return match.kind === "names" ? match.names : match.reason;
}

describe("includeTargetOf", () => {
  it("resolves a path against the folder of the part holding the line", () => {
    expect(includeTargetOf({ from: "books/main.journal", path: "2024.journal" })).toEqual({
      kind: "target",
      path: "2024.journal",
      folder: ["books"],
      name: "2024.journal",
      isPattern: false,
    });
    expect(includeTargetOf({ from: "main.journal", path: "parts/2024/01.journal" })).toMatchObject({
      folder: ["parts", "2024"],
      name: "01.journal",
    });
  });

  it("folds . and .. and repeated slashes lexically", () => {
    expect(
      includeTargetOf({ from: "books/2024/main.journal", path: "./../shared//./prices.journal" }),
    ).toMatchObject({ folder: ["books", "shared"], name: "prices.journal" });
  });

  it("keeps the .. names that climb above the top, for the store to confine", () => {
    expect(includeTargetOf({ from: "main.journal", path: "../other/a.journal" })).toMatchObject({
      folder: ["..", "other"],
      name: "a.journal",
    });
    expect(includeTargetOf({ from: "../books/main.journal", path: "../x.journal" })).toMatchObject({
      folder: [".."],
      name: "x.journal",
    });
  });

  it("reads a prefix such as kv: as part of the first name", () => {
    expect(includeTargetOf({ from: "kv:books/main", path: "2024" })).toMatchObject({
      folder: ["kv:books"],
      name: "2024",
    });
  });

  it("says whether the last name is a wildcard", () => {
    expect(includeTargetOf({ from: "a", path: "parts/*.journal" })).toMatchObject({
      isPattern: true,
    });
    expect(includeTargetOf({ from: "a", path: "parts/[ab].journal" })).toMatchObject({
      isPattern: true,
    });
    expect(includeTargetOf({ from: "a", path: "my part ; note.journal" })).toMatchObject({
      name: "my part ; note.journal",
      isPattern: false,
    });
  });

  it.each([
    ["", "an empty path"],
    ["/books/a.journal", "an absolute path"],
    ["~/a.journal", "a home folder"],
    ["~", "a home folder"],
    ["books\\a.journal", "a backslash"],
    ["a\\b/a.journal", "a backslash in a folder name"],
    ["a\u0007.journal", "a control character"],
    ["parts/", "a path ending in a slash"],
    ["parts/..", "a path ending in .."],
    [".", "a path naming a folder"],
    ["p*/a.journal", "a wildcard in a folder name"],
    ["p?/a.journal", "a wildcard in a folder name"],
    ["[ab]/a.journal", "a wildcard in a folder name"],
    ["a+.journal", "a regular expression operator"],
    ["x(1).journal", "a regular expression operator"],
    ["a{1}.journal", "a regular expression operator"],
    ["a|b.journal", "a regular expression operator"],
    ["a$.journal", "a regular expression operator"],
    ["^a.journal", "^ outside brackets"],
    ["[!a].journal", "[!"],
    ["[:alpha:].journal", "[:"],
    ["[a.journal", "an unclosed ["],
    ["[].journal", "an empty set"],
    ["[z-a].journal", "a reversed range"],
    ["[a-é].journal", "a range beyond ASCII"],
    ["[A-z].journal", "a range from an upper-case to a lower-case letter"],
    ["[0-a].journal", "a range from a digit to a letter"],
    ["[Z-a].journal", "a range ledger refuses"],
    ["[--0].journal", "a range of punctuation"],
    ["[+-9].journal", "a range of punctuation"],
    ["[a-c-e].journal", "a - after a range that is not the last character"],
    ["[[:alph].journal", "a [ inside a set"],
    ["[[:alpha:]].journal", "a [ inside a set"],
    ["[[.a.]].journal", "a [ inside a set"],
    ["[[=a=]].journal", "a [ inside a set"],
    ["[a[:].journal", "a [ inside a set"],
    ["[[].journal", "a [ inside a set"],
  ])("refuses %j (%s)", (path) => {
    expect(includeTargetOf({ from: "books/main.journal", path })).toMatchObject({
      kind: "refused",
      reason: "not-allowed",
    });
  });

  it("allows the regular expression characters in folder names, which ledger matches exactly", () => {
    expect(includeTargetOf({ from: "main", path: "a+b/x.journal" })).toMatchObject({
      folder: ["a+b"],
    });
  });
});

describe("matchIncludeNames", () => {
  const parts = files(
    ".h.journal",
    "B.journal",
    "Z.journal",
    "_u.journal",
    "a.journal",
    "b.journal",
  );

  it("reads a wildcard's matches in byte order, hidden names included", () => {
    expect(selected("parts/*.journal", parts)).toEqual([
      ".h.journal",
      "B.journal",
      "Z.journal",
      "_u.journal",
      "a.journal",
      "b.journal",
    ]);
  });

  it("orders names by UTF-8 bytes, which is code point order, not UTF-16 order", () => {
    // U+FB00 sorts before U+1D538 by code point, after it by UTF-16 code unit.
    const names = files(
      "𝔸.journal",
      "ﬀ.journal",
      "z.journal",
      "é.journal",
      "a.journal",
      "中.journal",
    );
    expect(selected("*.journal", names)).toEqual([
      "a.journal",
      "z.journal",
      "é.journal",
      "中.journal",
      "ﬀ.journal",
      "𝔸.journal",
    ]);
  });

  it("skips folders a wildcard matches", () => {
    expect(
      selected("*.journal", [...files("f.journal"), { name: "x.journal", kind: "folder" }]),
    ).toEqual(["f.journal"]);
  });

  it("matches a plain name exactly, by its bytes", () => {
    expect(selected("a.journal", files("a.journal", "a.journalx", "ba.journal"))).toEqual([
      "a.journal",
    ]);
    expect(selected("my part.journal", files("my part.journal"))).toEqual(["my part.journal"]);
  });

  it("refuses a plain name that names a folder", () => {
    expect(selected("parts", [{ name: "parts", kind: "folder" }])).toBe("folder");
  });

  it("answers missing when nothing matches", () => {
    expect(selected("missing.journal", files("a.journal"))).toBe("missing");
    expect(selected("*.ledger", files("a.journal"))).toBe("missing");
    expect(selected("*", [])).toBe("missing");
  });

  it("reads sets, ranges and negated sets one character each", () => {
    const names = files("a.journal", "b.journal", "c.journal", "-.journal");
    expect(selected("[ab].journal", names)).toEqual(["a.journal", "b.journal"]);
    expect(selected("[a-b].journal", names)).toEqual(["a.journal", "b.journal"]);
    expect(selected("[^a].journal", names)).toEqual(["-.journal", "b.journal", "c.journal"]);
    expect(selected("[-a].journal", names)).toEqual(["-.journal", "a.journal"]);
    expect(selected("?.journal", names)).toEqual([
      "-.journal",
      "a.journal",
      "b.journal",
      "c.journal",
    ]);
  });

  describe("refuses as ambiguous what ledger would read differently", () => {
    it.each([
      ["A.journal", ["a.journal"], "a plain name ledger matches in another case"],
      ["A.journal", ["A.journal", "a.journal"], "a plain name ledger matches twice"],
      ["b*.journal", ["B.journal", "b.journal"], "a wildcard ledger matches in another case"],
      ["[ab].journal", ["B.journal", "a.journal"], "a set ledger matches in another case"],
      ["[A-Z].journal", ["a.journal"], "a range ledger matches in another case"],
      ["up.journal", ["upxjournal"], "a dot ledger reads as any character"],
      ["up.journal", ["up.journal", "upxjournal"], "a dot ledger reads as any character"],
      ["?.journal", ["é.journal"], "a ? ledger reads as one byte"],
      ["[é].journal", ["é.journal"], "a set ledger reads as one byte"],
    ])("%s among %j (%s)", (path, names) => {
      expect(selected(path, files(...names))).toBe("ambiguous");
    });

    it("compares letters beyond ASCII exactly, as ledger does", () => {
      expect(selected("É.journal", files("É.journal", "é.journal"))).toEqual(["É.journal"]);
    });

    it("names the files ledger would read differently", () => {
      const target = includeTargetOf({ from: "main.journal", path: "A.journal" });
      if (target.kind === "refused") {
        throw new Error("A.journal is a target");
      }
      const match = matchIncludeNames({ target, entries: files("a.journal") });
      expect(match).toMatchObject({ kind: "refused", reason: "ambiguous" });
      expect(match.kind === "refused" && match.message).toContain("a.journal");
    });

    it("leaves folders out of both readings", () => {
      expect(
        selected("a.journal", [...files("a.journal"), { name: "A.journal", kind: "folder" }]),
      ).toEqual(["a.journal"]);
    });
  });

  it("refuses the grammar includeTargetOf refuses", () => {
    expect(selected("a+.journal", files("aa.journal"))).toBe("not-allowed");
  });

  it("reads a lone ] as itself, as ledger does", () => {
    expect(selected("a].journal", files("a].journal", "a.journal"))).toEqual(["a].journal"]);
  });

  describe("reads the sets ledger reads the same", () => {
    const names = files(
      "a.journal",
      "b.journal",
      "-.journal",
      "^.journal",
      "..journal",
      "*.journal",
      "?.journal",
      "+.journal",
      "$.journal",
      "5.journal",
      "f.journal",
      "é.journal",
    );
    it.each([
      ["[a-].journal", ["-.journal", "a.journal"]],
      ["[-a].journal", ["-.journal", "a.journal"]],
      ["[a-b-].journal", ["-.journal", "a.journal", "b.journal"]],
      ["[a^].journal", ["^.journal", "a.journal"]],
      ["[.].journal", ["..journal"]],
      ["[*].journal", ["*.journal"]],
      ["[?].journal", ["?.journal"]],
      ["[+].journal", ["+.journal"]],
      ["[$].journal", ["$.journal"]],
      ["[0-9a-f].journal", ["5.journal", "a.journal", "b.journal", "f.journal"]],
    ])("%s", (path, expected) => {
      expect(selected(path, names)).toEqual(expected);
    });

    it("[^^] as every one-character name but ^, refused where ledger reads é as two bytes", () => {
      expect(selected("[^^].journal", names)).toBe("ambiguous");
      const ascii = names.filter(({ name }) => name !== "é.journal");
      expect(selected("[^^].journal", ascii)).toEqual([
        "$.journal",
        "*.journal",
        "+.journal",
        "-.journal",
        "..journal",
        "5.journal",
        "?.journal",
        "a.journal",
        "b.journal",
        "f.journal",
      ]);
    });

    it("[^a] and [^A], which ledger reads as excluding both cases", () => {
      const both = files("a.journal", "A.journal", "b.journal");
      expect(selected("[^a].journal", both)).toBe("ambiguous");
      expect(selected("[^A].journal", both)).toBe("ambiguous");
      expect(selected("[^a].journal", files("a.journal", "b.journal"))).toEqual(["b.journal"]);
    });

    it("[^é] as every one-character name but é", () => {
      expect(selected("[^é].journal", files("é.journal", "a.journal"))).toEqual(["a.journal"]);
    });
  });

  it("refuses a match whose name holds a control character, naming it", () => {
    const entries = files("a\nb.journal", "c.journal");
    expect(selected("*.journal", entries)).toBe("not-allowed");
    const target = includeTargetOf({ from: "main.journal", path: "*.journal" });
    const match = target.kind === "target" && matchIncludeNames({ target, entries });
    expect(match && match.kind === "refused" && match.message).toContain('"a\\nb.journal"');
  });
});

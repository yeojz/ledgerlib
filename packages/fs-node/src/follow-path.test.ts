import { describe, expect, it } from "vitest";
import { followPath, isMissingLastName, pathPastStop, type DiskEntry } from "./follow-path.js";

// A disk faked by path, so the walk is shown to decide each name itself, whatever the host's own real path call does.
const disk: Readonly<Record<string, DiskEntry>> = {
  "/books": { kind: "folder" },
  "/books/main.journal": { kind: "file" },
  "/books/2024": { kind: "folder" },
  "/books/2024/january.journal": { kind: "file" },
  "/books/current": { kind: "link", target: "2024" },
  "/books/outside": { kind: "link", target: "/elsewhere" },
  "/elsewhere": { kind: "folder" },
  "/books/nowhere.journal": { kind: "link", target: "gone.journal" },
  "/books/loop": { kind: "link", target: "loop" },
  "/books/locked": { kind: "unreadable" },
};

const follow = (path: string) =>
  followPath({ path, readEntry: (each) => disk[each] ?? { kind: "missing" } });

describe("followPath", () => {
  it("finds a file by its names", () => {
    expect(follow("/books/2024/january.journal")).toEqual({
      kind: "found",
      path: "/books/2024/january.journal",
    });
  });

  it("follows a link where it stands, and a .. after it from the folder it leads to", () => {
    expect(follow("/books/current/january.journal")).toEqual({
      kind: "found",
      path: "/books/2024/january.journal",
    });
    expect(follow("/books/outside/../books/main.journal")).toEqual({
      kind: "found",
      path: "/books/main.journal",
    });
  });

  it("stops at a missing name before a .., which cannot be read past", () => {
    const followed = follow("/books/missing/../main.journal");
    expect(followed).toEqual({
      kind: "stopped",
      failure: { kind: "missing" },
      reached: "/books",
      rest: ["missing", "..", "main.journal"],
    });
    expect(pathPastStop(followed)).toBeNull();
  });

  it("stops at a file with names after it, a .. included", () => {
    const followed = follow("/books/main.journal/../2024/january.journal");
    expect(followed).toMatchObject({
      kind: "stopped",
      failure: { kind: "missing" },
      reached: "/books",
      rest: ["main.journal", "..", "2024", "january.journal"],
    });
    expect(pathPastStop(followed)).toBeNull();
  });

  it("reads a missing last name past the stop, for a file about to be created", () => {
    const followed = follow("/books/2024/february.journal");
    expect(pathPastStop(followed)).toBe("/books/2024/february.journal");
    expect(isMissingLastName(followed)).toBe(true);
  });

  it("reads a missing folder and the names after it past the stop, but not as a last name alone", () => {
    const followed = follow("/books/2025/january.journal");
    expect(pathPastStop(followed)).toBe("/books/2025/january.journal");
    expect(isMissingLastName(followed)).toBe(false);
  });

  it("stops a link that leads nowhere at its own name", () => {
    const followed = follow("/books/nowhere.journal");
    expect(followed).toEqual({
      kind: "stopped",
      failure: { kind: "missing" },
      reached: "/books",
      rest: ["nowhere.journal"],
    });
    expect(pathPastStop(followed)).toBe("/books/nowhere.journal");
  });

  it("stops a loop of links as unreadable", () => {
    expect(follow("/books/loop")).toMatchObject({
      kind: "stopped",
      failure: { kind: "unreadable" },
      reached: "/books",
    });
  });

  it("stops at a name that cannot be looked at", () => {
    expect(follow("/books/locked/main.journal")).toMatchObject({
      kind: "stopped",
      failure: { kind: "unreadable" },
      rest: ["locked", "main.journal"],
    });
  });

  it("stays at the top of the disk for a .. there", () => {
    expect(follow("/../books/main.journal")).toEqual({
      kind: "found",
      path: "/books/main.journal",
    });
  });
});

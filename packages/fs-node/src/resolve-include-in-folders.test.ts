import { describe, expect, it } from "vitest";
import {
  pathFailureOf,
  type FolderIo,
  type FolderRead,
  type RealPath,
} from "./create-node-folder-io.js";
import { resolveIncludeInFolders, type DiskSpace } from "./resolve-include-in-folders.js";

// A disk faked by path, so the failures a test running as root cannot cause are given outright.
const space: DiskSpace = { folders: ["/books"], top: "/books", described: "the books folder" };

function fakeIo({
  realPaths = {},
  folders = {},
}: {
  realPaths?: Readonly<Record<string, RealPath>>;
  folders?: Readonly<Record<string, FolderRead>>;
}): FolderIo {
  return {
    realPath: (path) => realPaths[path] ?? { kind: "found", path },
    readFolder: (path) => folders[path] ?? { kind: "missing" },
  };
}

const parts: FolderRead = {
  kind: "entries",
  entries: [
    { name: "a.journal", kind: "file" },
    { name: "b.journal", kind: "file" },
  ],
};

function resolveWith(io: FolderIo, path = "parts/*.journal") {
  return resolveIncludeInFolders({ io, space, include: { from: "main.journal", path } });
}

describe("resolveIncludeInFolders on a disk that fails", () => {
  it("resolves the faked disk when nothing fails", () => {
    expect(resolveWith(fakeIo({ folders: { "/books/parts": parts } }))).toEqual({
      kind: "parts",
      addresses: ["parts/a.journal", "parts/b.journal"],
    });
  });

  it("rejects with store/failed when taking a real path fails", () => {
    const io = fakeIo({
      realPaths: { "/books/parts": { kind: "failed", message: "EIO: i/o error" } },
      folders: { "/books/parts": parts },
    });
    expect(() => resolveWith(io)).toThrow(expect.objectContaining({ code: "store/failed" }));
  });

  it("rejects with store/failed when only one of the two ways to the folder fails", () => {
    const io = fakeIo({
      realPaths: {
        "/books/parts": { kind: "failed", message: "EIO: i/o error" },
        "/books/sub/../parts": { kind: "found", path: "/books/parts" },
      },
      folders: { "/books/parts": parts },
    });
    expect(() => resolveWith(io, "sub/../parts/*.journal")).toThrow(
      expect.objectContaining({ code: "store/failed" }),
    );
  });

  it("rejects with store/failed when listing the folder fails", () => {
    const io = fakeIo({
      folders: { "/books/parts": { kind: "failed", message: "EMFILE: too many open files" } },
    });
    expect(() => resolveWith(io)).toThrow(expect.objectContaining({ code: "store/failed" }));
  });

  it("answers unreadable, not missing, for a folder that exists but cannot be entered", () => {
    const io = fakeIo({ realPaths: { "/books/parts": { kind: "unreadable" } } });
    const answer = resolveWith(io);
    expect(answer).toMatchObject({ kind: "refused", reason: "unreadable" });
    expect(answer.kind === "refused" && answer.message).not.toContain("does not exist");
  });

  it("answers unreadable for a folder that cannot be listed", () => {
    const io = fakeIo({ folders: { "/books/parts": { kind: "unreadable" } } });
    expect(resolveWith(io)).toMatchObject({ kind: "refused", reason: "unreadable" });
  });

  it("answers unreadable, not missing, for a listed file whose real path cannot be taken", () => {
    const io = fakeIo({
      realPaths: { "/books/parts/b.journal": { kind: "unreadable" } },
      folders: { "/books/parts": parts },
    });
    const answer = resolveWith(io);
    expect(answer).toMatchObject({ kind: "refused", reason: "unreadable" });
    expect(answer.kind === "refused" && answer.message).toContain("b.journal");
  });

  it("answers missing for a folder that does not exist", () => {
    expect(
      resolveWith(fakeIo({ realPaths: { "/books/parts": { kind: "missing" } } })),
    ).toMatchObject({ kind: "refused", reason: "missing" });
  });
});

describe("resolveIncludeInFolders from an absolute address", () => {
  const io = fakeIo({ folders: { "/books/parts": parts } });

  it("reads the line against the address's own folder, not a folder of that name under the top", () => {
    expect(
      resolveIncludeInFolders({
        io,
        space,
        include: { from: "/books/main.journal", path: "parts/*.journal" },
      }),
    ).toEqual({ kind: "parts", addresses: ["parts/a.journal", "parts/b.journal"] });
  });

  it("refuses as leaving the space a line in a journal whose folder is outside it", () => {
    expect(
      resolveIncludeInFolders({
        io: fakeIo({ folders: { "/elsewhere/parts": parts } }),
        space,
        include: { from: "/elsewhere/main.journal", path: "parts/*.journal" },
      }),
    ).toMatchObject({ kind: "refused", reason: "not-allowed" });
  });

  it("skips the journal holding the line when a wildcard from its absolute address matches it", () => {
    expect(
      resolveIncludeInFolders({
        io: fakeIo({
          folders: {
            "/books": {
              kind: "entries",
              entries: [
                { name: "a.journal", kind: "file" },
                { name: "main.journal", kind: "file" },
              ],
            },
          },
        }),
        space,
        include: { from: "/books/main.journal", path: "*.journal" },
      }),
    ).toEqual({ kind: "parts", addresses: ["a.journal"] });
  });

  it("reads the line of a journal at the system's root against the root, not the top", () => {
    expect(
      resolveIncludeInFolders({
        io: fakeIo({
          folders: { "/": { kind: "entries", entries: [{ name: "a.journal", kind: "file" }] } },
        }),
        space: { folders: ["/"], top: "/books", described: "the root" },
        include: { from: "/main.journal", path: "a.journal" },
      }),
    ).toEqual({ kind: "parts", addresses: ["../a.journal"] });
  });

  it("follows a .. after a linked folder in an absolute address on the disk, not by its names", () => {
    // /books/linked is a link to /books/deep/inner, so the system reads /books/linked/.. as /books/deep.
    expect(
      resolveIncludeInFolders({
        io: fakeIo({
          realPaths: { "/books/linked/..": { kind: "found", path: "/books/deep" } },
          folders: {
            "/books/deep": { kind: "entries", entries: [{ name: "part.journal", kind: "file" }] },
          },
        }),
        space,
        include: { from: "/books/linked/../main.journal", path: "part.journal" },
      }),
    ).toEqual({ kind: "parts", addresses: ["deep/part.journal"] });
  });

  it("assumes present an absolute address in the folder the line reads", () => {
    expect(
      resolveIncludeInFolders({
        io,
        space,
        include: {
          from: "/books/main.journal",
          path: "parts/*.journal",
          assumePresent: "/books/parts/c.journal",
        },
      }),
    ).toEqual({
      kind: "parts",
      addresses: ["parts/a.journal", "parts/b.journal", "parts/c.journal"],
      assumed: "parts/c.journal",
    });
  });
});

function failing(code: string): Error {
  return Object.assign(new Error(`${code}: failed`), { code });
}

describe("pathFailureOf", () => {
  it.each([
    ["ENOENT", "missing"],
    ["ENOTDIR", "missing"],
    ["EACCES", "unreadable"],
    ["EPERM", "unreadable"],
    ["ELOOP", "unreadable"],
    ["EIO", "failed"],
    ["EMFILE", "failed"],
  ])("reads %s as %s", (code, kind) => {
    expect(pathFailureOf(failing(code)).kind).toBe(kind);
  });
});

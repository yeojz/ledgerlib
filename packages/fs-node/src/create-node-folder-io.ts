import { readdirSync, statSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import type { IncludeEntry } from "@ledgerlib/store";
import { followOnDisk, nodeDisk, pathFailureOf, type Disk } from "./disk.js";
import { isStoreOwnFileName } from "./store-own-files.js";

/** Why a path could not be followed: nothing there, there but not to be entered or read, or a failure of the disk itself. */
export type PathFailure =
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "failed"; readonly message: string };

/** A path's real path, every link and `..` followed on the disk, or why it has none. */
export type RealPath = { readonly kind: "found"; readonly path: string } | PathFailure;

/** A folder's entries as an include line matches them, or why there are none. */
export type FolderRead =
  | { readonly kind: "entries"; readonly entries: readonly IncludeEntry[] }
  | PathFailure;

/** What a store needs from the disk to resolve an include line: a path's real path, and a folder's entries. */
export type FolderIo = {
  /** The real path of a file or folder, links and `..` followed on the disk as the system follows them. */
  readonly realPath: (path: string) => RealPath;
  /**
   * The files and folders directly in a folder, following links, hidden names included. A link that leads nowhere and the files
   * a file store keeps while it writes are left out; an entry whose kind cannot be read is listed as a file, so a line that
   * matches it is refused when its real path is taken.
   */
  readonly readFolder: (path: string) => FolderRead;
};

export { pathFailureOf } from "./disk.js";

function realPathOn({ disk, path }: { disk: Disk; path: string }): RealPath {
  // Each name is looked at in turn, so `..` is followed on the disk, as ledger's system follows it, on every system.
  const followed = followOnDisk({
    disk,
    path: isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`,
  });
  return followed.kind === "found" ? followed : followed.failure;
}

function entryOf(folder: string, name: string): IncludeEntry | undefined {
  try {
    const found = statSync(join(folder, name));
    if (found.isFile()) {
      return { name, kind: "file" };
    }
    return found.isDirectory() ? { name, kind: "folder" } : undefined;
  } catch (error) {
    return pathFailureOf(error).kind === "missing" ? undefined : { name, kind: "file" };
  }
}

function readFolder(path: string): FolderRead {
  let names: readonly string[];
  try {
    names = readdirSync(path);
  } catch (error) {
    return pathFailureOf(error);
  }
  const entries = names
    .filter((name) => !isStoreOwnFileName(name))
    .map((name) => entryOf(path, name))
    .filter((entry) => entry !== undefined);
  return { kind: "entries", entries };
}

/** Include resolution's access to `disk`: real paths followed on it, and folders read from the system. */
export function createFolderIoOn(disk: Disk): FolderIo {
  return { realPath: (path) => realPathOn({ disk, path }), readFolder };
}

/** The disk access the file store and the command-line tool's store resolve include lines with. */
export function createNodeFolderIo(): FolderIo {
  return createFolderIoOn(nodeDisk);
}

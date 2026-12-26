import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import type { PathFailure } from "./create-node-folder-io.js";
import { followPath, type DiskEntry, type FollowedPath } from "./follow-path.js";

/**
 * What a store asks of the disk to follow a path: one name looked at without following it, and the spelling the disk
 * stores for a path it found, so a store on a disk that ignores letter case answers the stored case.
 */
export type Disk = {
  readonly readEntry: (path: string) => DiskEntry;
  /** The path with each name as the disk stores it, for a path whose every name exists, free of links and `..`. */
  readonly spell: (path: string) => string;
};

/** What a failed system call means for following a path: ENOENT and ENOTDIR are nothing there, a denied permission or a loop of links cannot be entered, anything else is the disk's own failure. */
export function pathFailureOf(error: unknown): PathFailure {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (code === "ENOENT" || code === "ENOTDIR") {
    return { kind: "missing" };
  }
  if (code === "EACCES" || code === "EPERM" || code === "ELOOP") {
    return { kind: "unreadable" };
  }
  return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
}

/** One name on the disk, not followed: a link is answered with its target as written. */
export function readEntryOnDisk(path: string): DiskEntry {
  try {
    const found = lstatSync(path);
    if (found.isSymbolicLink()) {
      return { kind: "link", target: readlinkSync(path) };
    }
    if (found.isDirectory()) {
      return { kind: "folder" };
    }
    return found.isFile() ? { kind: "file" } : { kind: "other" };
  } catch (error) {
    return pathFailureOf(error);
  }
}

/** A path folded for comparing it ignoring letter case: composed Unicode, then a full case fold, so ß and SS compare equal. */
export function foldedCase(path: string): string {
  return path.normalize("NFC").toUpperCase().toLowerCase();
}

/**
 * Spelling from the system's own real path call, `realPath`, which on macOS and Windows answers each name as the disk
 * stores it. It is asked only about a path the walk found, so it has no `..` and no link left to follow, and its answer
 * is taken only when it is the same path in another letter case or Unicode form: an answer with other names, or more or
 * fewer of them, keeps the walk's own spelling, so the call never changes which file a path means. A path removed
 * meanwhile keeps the walk's spelling too, and the read or write that follows finds it gone.
 */
export function spellingBy(realPath: (path: string) => string): (path: string) => string {
  return (path) => {
    let stored: string;
    try {
      stored = realPath(path);
    } catch {
      return path;
    }
    return foldedCase(stored) === foldedCase(path) ? stored : path;
  };
}

export const nodeDisk: Disk = {
  readEntry: readEntryOnDisk,
  spell: spellingBy((path) => realpathSync.native(path)),
};

/**
 * Follows an absolute path on `disk` name by name, as `followPath` does, then spells what it found as the disk stores
 * it: the file or folder it reached, or the folder it stopped in. The walk alone decides what a path means and whether it
 * is allowed; the spelling only gives each name the letter case the disk keeps, so one file has one address on a disk
 * that ignores case. The names after a stop are kept as written, so a file a write creates takes the name it was given.
 */
export function followOnDisk({ disk, path }: { disk: Disk; path: string }): FollowedPath {
  const followed = followPath({ path, readEntry: disk.readEntry });
  return followed.kind === "found"
    ? { kind: "found", path: disk.spell(followed.path) }
    : { ...followed, reached: disk.spell(followed.reached) };
}

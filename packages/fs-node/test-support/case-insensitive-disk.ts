// A disk that ignores letter case but keeps it, as APFS on macOS and NTFS on Windows do by default, laid over a real
// folder on a disk that does not: each name is looked up as stored, or else ignoring case, and the system's real path
// call is modelled as answering the stored case, as it does on those systems.
import { readdirSync } from "node:fs";
import { join, parse, sep } from "node:path";
import { readEntryOnDisk, type Disk } from "../src/disk.js";

/** The path as stored on the disk, each name matched exactly or else ignoring case, or null when a name is not there. */
function storedPathOf(path: string): string | null {
  const { root } = parse(path);
  let stored = root;
  for (const name of path.slice(root.length).split(sep)) {
    if (name === "") {
      continue;
    }
    let names: readonly string[];
    try {
      names = readdirSync(stored);
    } catch {
      return null;
    }
    const match =
      names.find((each) => each === name) ??
      names.find((each) => each.toLowerCase() === name.toLowerCase());
    if (match === undefined) {
      return null;
    }
    stored = join(stored, match);
  }
  return stored;
}

export const caseInsensitiveDisk: Disk = {
  readEntry: (path) => {
    const stored = storedPathOf(path);
    return stored === null ? { kind: "missing" } : readEntryOnDisk(stored);
  },
  spell: (path) => storedPathOf(path) ?? path,
};

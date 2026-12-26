import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  includeTargetOf,
  isAssumableName,
  JournalStoreError,
  matchIncludeNames,
  type IncludeRefusal,
  type IncludeRequest,
  type IncludeResolution,
} from "@ledgerlib/store";
import type { FolderIo, PathFailure, RealPath } from "./create-node-folder-io.js";

/** Where a disk store resolves include lines: the real folders of its space, the real folder its addresses are relative to, and how its messages name the space. */
export type DiskSpace = {
  readonly folders: readonly string[];
  readonly top: string;
  readonly described: string;
};

function isInside({ folder, target }: { folder: string; target: string }): boolean {
  const fromFolder = relative(folder, target);
  return fromFolder !== ".." && !fromFolder.startsWith(`..${sep}`) && !isAbsolute(fromFolder);
}

function inSpace({ space, target }: { space: DiskSpace; target: string }): boolean {
  return space.folders.some((folder) => isInside({ folder, target }));
}

/** A real path's canonical address: relative to the space's top, its names joined by `/`. */
export function diskAddressOf({ space, real }: { space: DiskSpace; real: string }): string {
  return relative(space.top, real).split(sep).join("/");
}

/**
 * The path on the disk an address names, as `read` takes it: an absolute address as it is, any other under the top. Its
 * names are written as given, so the system, not a fold by name, follows each `..`.
 */
export function diskPathOf({ top, address }: { top: string; address: string }): string {
  const onDisk = address.split("/").join(sep);
  if (isAbsolute(address)) {
    return onDisk;
  }
  return address === "" ? top : `${top}${sep}${onDisk}`;
}

/** The address of the folder an address's last name is in: an empty address for the top's own, `/` for the system's root. */
function folderAddressOf(address: string): string {
  const last = address.lastIndexOf("/");
  if (last === -1) {
    return "";
  }
  return last === 0 ? "/" : address.slice(0, last);
}

/** A path under a real folder written with the names of a relative path as given, so the system follows each `..`. */
function under({ folder, names }: { folder: string; names: readonly string[] }): string {
  return names.length === 0 ? folder : `${folder}${sep}${names.join(sep)}`;
}

function refusal(reason: IncludeRefusal["reason"], message: string): IncludeRefusal {
  return { kind: "refused", reason, message };
}

function leavesSpace({ path, space }: { path: string; space: DiskSpace }): IncludeRefusal {
  return refusal(
    "not-allowed",
    `include ${path} leads outside ${space.described}. Keep included journals inside it.`,
  );
}

function failedOn({ path, failure }: { path: string; failure: { message: string } }): never {
  throw new JournalStoreError(
    "store/failed",
    `Cannot resolve include ${path}: ${failure.message}. Try again once that is resolved.`,
  );
}

/** A folder that could not be followed, as the line's refusal; a failure of the disk rejects. */
function folderRefusal({
  path,
  failure,
  what,
}: {
  path: string;
  failure: PathFailure;
  what: string;
}): IncludeRefusal {
  if (failure.kind === "failed") {
    return failedOn({ path, failure });
  }
  return failure.kind === "missing"
    ? refusal("missing", `include ${path} names ${what} that does not exist.`)
    : refusal(
        "unreadable",
        `include ${path} names ${what} that cannot be entered or read. Make it readable, then try again.`,
      );
}

function sameFollowing(left: RealPath, right: RealPath): boolean {
  return left.kind === "found" && right.kind === "found"
    ? left.path === right.path
    : left.kind === right.kind;
}

/**
 * Resolves an include line on a disk, as ledger 3.4.1 reads it, within a space of real folders. The line is read against
 * the real folder the part holding it was reached in, which is what ledger resolves against. Two readings ledger does not
 * share are refused as `ambiguous`: a path whose `..` follows a linked folder, which ledger follows on the disk while the
 * names fold it, and a part that is a link to a file in another folder, from which ledger would read the part's own include
 * lines against the link's folder. A link to a file in the same folder is one canonical address.
 */
export function resolveIncludeInFolders({
  io,
  space,
  include,
}: {
  io: FolderIo;
  space: DiskSpace;
  include: IncludeRequest;
}): IncludeResolution {
  const { from, path } = include;
  const base = io.realPath(diskPathOf({ top: space.top, address: folderAddressOf(from) }));
  if (base.kind === "failed") {
    return failedOn({ path, failure: base });
  }
  if (base.kind !== "found") {
    return refusal(
      base.kind === "missing" ? "missing" : "unreadable",
      `include ${path} is in a journal whose folder ${base.kind === "missing" ? "does not exist" : "cannot be entered or read"}.`,
    );
  }
  if (!inSpace({ space, target: base.path })) {
    return leavesSpace({ path, space });
  }
  const baseAddress = diskAddressOf({ space, real: base.path });
  const target = includeTargetOf({
    from: baseAddress === "" ? "part" : `${baseAddress}/part`,
    path,
  });
  if (target.kind === "refused") {
    return target;
  }
  const byNames = resolve(space.top, ...target.folder);
  if (!inSpace({ space, target: byNames })) {
    return leavesSpace({ path, space });
  }
  const folder = io.realPath(byNames);
  const followed = io.realPath(under({ folder: base.path, names: path.split("/").slice(0, -1) }));
  for (const each of [folder, followed]) {
    if (each.kind === "failed") {
      failedOn({ path, failure: each });
    }
  }
  if (followed.kind === "missing") {
    // Ledger follows the path on the disk, so a folder missing there is missing, link or not.
    return folderRefusal({ path, failure: followed, what: "a folder" });
  }
  if (!sameFollowing(folder, followed)) {
    return refusal(
      "ambiguous",
      `include ${path} leads to one folder by its names and to another on the disk, because a .. follows a linked folder, and ledger follows the disk. Write the path without .. after the linked folder.`,
    );
  }
  if (folder.kind !== "found") {
    return folderRefusal({ path, failure: folder, what: "a folder" });
  }
  if (!inSpace({ space, target: folder.path })) {
    return leavesSpace({ path, space });
  }
  const listed = io.readFolder(folder.path);
  if (listed.kind !== "entries") {
    return folderRefusal({ path, failure: listed, what: "a folder" });
  }
  const assumed = assumedIn({ io, space, include, folder: folder.path, entries: listed.entries });
  const match = matchIncludeNames({
    target,
    entries:
      assumed === undefined ? listed.entries : [...listed.entries, { name: assumed, kind: "file" }],
  });
  if (match.kind === "refused") {
    return match;
  }
  let assumedAddress: string | undefined;
  const holder = io.realPath(diskPathOf({ top: space.top, address: from }));
  const addresses: string[] = [];
  for (const name of match.names) {
    if (name === assumed) {
      // Nothing is there yet, so the address is the one a file of that name in this real folder would have.
      assumedAddress = diskAddressOf({ space, real: join(folder.path, name) });
      addresses.push(assumedAddress);
      continue;
    }
    const real = io.realPath(join(folder.path, name));
    if (real.kind === "failed") {
      failedOn({ path, failure: real });
    }
    if (real.kind !== "found") {
      return refusal(
        "unreadable",
        `include ${path} matches ${name}, which cannot be read. Make it readable, then try again.`,
      );
    }
    if (target.isPattern && holder.kind === "found" && real.path === holder.path) {
      if (dirname(holder.path) !== base.path) {
        // Ledger skips only the spelling the holder was reached by, so it reads the holder's own file again.
        return refusal(
          "ambiguous",
          `include ${path} matches ${name}, the file of the journal holding the line, which was reached through a link from another folder; ledger would read it again. Include the file where it is, or make the link a copy.`,
        );
      }
      continue;
    }
    if (!inSpace({ space, target: real.path })) {
      return leavesSpace({ path, space });
    }
    if (dirname(real.path) !== folder.path) {
      return refusal(
        "ambiguous",
        `include ${path} reads ${name}, a link to a file in another folder, and ledger would read that file's own include lines from the link's folder. Include the file where it is, or make the link a copy.`,
      );
    }
    addresses.push(diskAddressOf({ space, real: real.path }));
  }
  if (addresses.length === 0) {
    return refusal("missing", `include ${path} matches no journal but the one holding it.`);
  }
  return assumedAddress === undefined
    ? { kind: "parts", addresses }
    : { kind: "parts", addresses, assumed: assumedAddress };
}

/**
 * The name of the address the request assumes present, when its folder is the real folder the line reads and nothing of
 * that name is there. The folder is taken by real path, so an address spelled through a link to the folder counts; a
 * folder that does not exist is not made present.
 */
function assumedIn({
  io,
  space,
  include,
  folder,
  entries,
}: {
  io: FolderIo;
  space: DiskSpace;
  include: IncludeRequest;
  folder: string;
  entries: readonly { readonly name: string }[];
}): string | undefined {
  if (include.assumePresent === undefined) {
    return undefined;
  }
  const name = include.assumePresent.split("/").at(-1);
  if (
    name === undefined ||
    name === "" ||
    name === "." ||
    name === ".." ||
    !isAssumableName(name)
  ) {
    return undefined;
  }
  const real = io.realPath(
    diskPathOf({ top: space.top, address: folderAddressOf(include.assumePresent) }),
  );
  if (real.kind !== "found" || real.path !== folder) {
    return undefined;
  }
  return entries.some((entry) => entry.name === name) ? undefined : name;
}

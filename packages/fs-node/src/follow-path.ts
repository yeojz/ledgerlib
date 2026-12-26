import { dirname, isAbsolute, join, parse, sep } from "node:path";
import type { PathFailure } from "./create-node-folder-io.js";

/** What one name on the disk is, without following it: a link with its target as written, or why it cannot be looked at. */
export type DiskEntry =
  | { readonly kind: "folder" | "file" | "other" }
  | { readonly kind: "link"; readonly target: string }
  | PathFailure;

/**
 * How far a path's names were followed on the disk. `found` is the real path of what they name. `stopped` says where
 * they could not go on: `reached` is the real folder in which `rest[0]` is missing, is not a folder while names follow it,
 * is a link that leads nowhere, or cannot be looked at; `rest` holds that name and every name after it, as written.
 */
export type FollowedPath =
  | { readonly kind: "found"; readonly path: string }
  | {
      readonly kind: "stopped";
      readonly failure: PathFailure;
      readonly reached: string;
      readonly rest: readonly string[];
    };

// The most links one path may pass through, as the systems ledgerlib runs on allow, so a loop of links ends.
const linkLimit = 40;

type Walk = {
  readonly readEntry: (path: string) => DiskEntry;
  links: number;
};

function walkNames({
  walk,
  from,
  names,
}: {
  walk: Walk;
  from: string;
  names: readonly string[];
}): FollowedPath {
  let current = from;
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index] as string;
    if (name === "" || name === ".") {
      continue;
    }
    if (name === "..") {
      // `current` is a real folder, so the folder above it by name is the one above it on the disk.
      current = dirname(current);
      continue;
    }
    const rest = names.slice(index);
    const next = join(current, name);
    const entry = walk.readEntry(next);
    if (entry.kind === "missing" || entry.kind === "unreadable" || entry.kind === "failed") {
      return { kind: "stopped", failure: entry, reached: current, rest };
    }
    if (entry.kind === "link") {
      walk.links += 1;
      const target =
        walk.links > linkLimit ? null : walkFrom({ walk, path: entry.target, folder: current });
      if (target === null || target.kind === "stopped") {
        // A link that leads nowhere stops at its own name, so a store can tell it from a missing file.
        return {
          kind: "stopped",
          failure: target === null ? { kind: "unreadable" } : target.failure,
          reached: current,
          rest,
        };
      }
      current = target.path;
    } else {
      current = next;
    }
    if (index < names.length - 1 && !isFolder({ walk, path: current, entry })) {
      // Only a folder has names under it, and `..` after a file is refused by the system too.
      return { kind: "stopped", failure: { kind: "missing" }, reached: dirname(next), rest };
    }
  }
  return { kind: "found", path: current };
}

function isFolder({ walk, path, entry }: { walk: Walk; path: string; entry: DiskEntry }): boolean {
  return entry.kind === "link" ? walk.readEntry(path).kind === "folder" : entry.kind === "folder";
}

function walkFrom({
  walk,
  path,
  folder,
}: {
  walk: Walk;
  path: string;
  folder: string;
}): FollowedPath {
  if (isAbsolute(path)) {
    const { root } = parse(path);
    return walkNames({ walk, from: root, names: path.slice(root.length).split(sep) });
  }
  return walkNames({ walk, from: folder, names: path.split(sep) });
}

/**
 * Follows an absolute path name by name, as the system does: each link is read and followed where it stands, and each
 * `..` goes up from the real folder reached so far. It looks at every name itself, so a `..` after a missing name or a
 * file is refused on every system, whatever its own real path call would answer.
 */
export function followPath({
  path,
  readEntry,
}: {
  path: string;
  readEntry: (path: string) => DiskEntry;
}): FollowedPath {
  const { root } = parse(path);
  return walkNames({
    walk: { readEntry, links: 0 },
    from: root,
    names: path.slice(root.length).split(sep),
  });
}

/** The path the names lead to, read by name past where they stopped, or null when a `..` comes after the stop, which no disk can follow. */
export function pathPastStop(followed: FollowedPath): string | null {
  if (followed.kind === "found") {
    return followed.path;
  }
  const names = followed.rest.filter((name) => name !== "" && name !== ".");
  return names.includes("..") ? null : join(followed.reached, ...names);
}

/** Whether the path stopped only at its last name, missing from a folder that exists, as a file about to be created is. */
export function isMissingLastName(followed: FollowedPath): boolean {
  return (
    followed.kind === "stopped" &&
    followed.failure.kind === "missing" &&
    followed.rest.filter((name) => name !== "" && name !== ".").length === 1
  );
}

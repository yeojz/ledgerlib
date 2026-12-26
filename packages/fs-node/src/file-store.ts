import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, open, readdir, rename, rm, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  checkWellFormedText,
  isFreeOfControlCharacters,
  isJournalStoreError,
  JournalStoreError,
  movedVersionMessage,
  type JournalStore,
  type StoredJournal,
} from "@ledgerlib/store";
import { createFolderIoOn } from "./create-node-folder-io.js";
import { followOnDisk, nodeDisk, type Disk } from "./disk.js";
import { isMissingLastName, pathPastStop, type FollowedPath } from "./follow-path.js";
import { createKeyedTurns } from "./keyed-turns.js";
import { diskPathOf, resolveIncludeInFolders } from "./resolve-include-in-folders.js";
import { isStoreOwnFileName, lockPathOf, temporaryPathOf } from "./store-own-files.js";
import { readProcessTable } from "./process-identity.js";
import { decodeUtf8Strictly } from "./strict-utf8.js";
import { NoHardLinksError, withWriteLock, type LockHost } from "./write-lock.js";

type PathInRoot = { readonly path: string; readonly root: string };

function isInside({ folder, target }: { folder: string; target: string }): boolean {
  const fromFolder = relative(folder, target);
  return fromFolder !== ".." && !fromFolder.startsWith(`..${sep}`) && !isAbsolute(fromFolder);
}

function outsideFolder({ path, root }: PathInRoot): JournalStoreError {
  return new JournalStoreError(
    "journal/address-refused",
    `${path} is outside the folder this server reads, ${root}. Give a path inside it.`,
  );
}

function unreadable({ path, root }: PathInRoot): JournalStoreError {
  return new JournalStoreError(
    "journal/unreadable",
    `Cannot read ${path}. Check that the file exists inside ${root} and can be read, then try again.`,
  );
}

function missingFolder({ path, root }: PathInRoot): JournalStoreError {
  return new JournalStoreError(
    "journal/address-refused",
    `Cannot write ${path}. Check that its folder exists inside ${root} and can be written, then try again. Folders are not created.`,
  );
}

function unreadableRoot(root: string): JournalStoreError {
  return new JournalStoreError(
    "store/failed",
    `The folder ${root} cannot be read. Check that it exists and can be read, then start the server again.`,
  );
}

function namesNoFile(root: string): JournalStoreError {
  return new JournalStoreError(
    "journal/address-refused",
    `Give the path of a journal file inside ${root}, such as personal.journal.`,
  );
}

function hasControlCharacterError({ path, root }: PathInRoot): JournalStoreError {
  return new JournalStoreError(
    "journal/address-refused",
    `${JSON.stringify(path)} contains a control character. Give a path made of printable characters inside ${root}, such as personal.journal.`,
  );
}

/** An absolute path written with the names as given, so following it on the disk follows each `..` where it stands. */
function absoluteOf(path: string): string {
  return isAbsolute(path) ? path : `${process.cwd()}${sep}${path}`;
}

function follow({ disk, path }: { disk: Disk; path: string }): FollowedPath {
  return followOnDisk({ disk, path: absoluteOf(path) });
}

/** The real path of what `path` names, or null when any of its names cannot be followed. */
function realPathOrNull({ disk, path }: { disk: Disk; path: string }): string | null {
  const followed = follow({ disk, path });
  return followed.kind === "found" ? followed.path : null;
}

/** The version every store ledgerlib provides gives: the first 16 bytes of the SHA-256 of the text's UTF-8, as the orchestrator's versionOfText computes it, here with node:crypto for speed on large journals. */
function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

/** Where an address leads inside the folder: the real path it names, read by name past a missing name, and how far the disk followed it. */
type ConfinedTarget = {
  readonly realRoot: string;
  readonly realTarget: string;
  readonly followed: FollowedPath;
};

/**
 * Confines an address to the folder, the one check read and write share. It is followed twice, name by name: with its
 * `..` folded by name, which is how the folder is kept, and as the system follows it, each `..` where it stands. The two
 * must reach the same file, so a `..` after a missing folder, a file or a linked folder is refused, as the system and
 * ledger reach another file or none. A missing last name is answered, for a read to refuse and a write to create.
 */
function confinedTarget({ disk, root, path }: PathInRoot & { disk: Disk }): ConfinedTarget {
  if (!isFreeOfControlCharacters(path)) {
    throw hasControlCharacterError({ path, root });
  }
  if (resolve(root, path) === resolve(root)) {
    throw namesNoFile(root);
  }
  const realRoot = realPathOrNull({ disk, path: root });
  if (realRoot === null) {
    throw unreadableRoot(root);
  }
  const followed = follow({ disk, path: resolve(root, path) });
  const realTarget = pathPastStop(followed);
  if (realTarget === null || !isInside({ folder: realRoot, target: realTarget })) {
    throw outsideFolder({ path, root });
  }
  if (path.split("/").includes("..")) {
    const onDisk = follow({ disk, path: diskPathOf({ top: absoluteOf(root), address: path }) });
    const reached = pathPastStop(onDisk);
    if (reached === null) {
      throw new JournalStoreError(
        "journal/address-refused",
        `${path} leads to a file by its names but to nothing on the disk, because a .. follows a folder that is not there. Give the path without that folder.`,
      );
    }
    if (reached !== realTarget || onDisk.kind !== followed.kind) {
      throw new JournalStoreError(
        "journal/address-refused",
        `${path} leads to one file by its names and to another on the disk, because a .. follows a linked folder. Give the path without .. after the linked folder.`,
      );
    }
  }
  if (isStoreOwnFileName(basename(realTarget))) {
    throw new JournalStoreError(
      "journal/address-refused",
      `${path} is a file ledgerlib keeps beside a journal while it writes it, not a journal. Give the path of a journal file inside ${root}, such as personal.journal.`,
    );
  }
  return { realRoot, realTarget, followed };
}

/** A journal's canonical address: its real path relative to the folder's real path, its names joined by `/`. */
function canonicalAddressOf({ realRoot, real }: { realRoot: string; real: string }): string {
  return relative(realRoot, real).split(sep).join("/");
}

type TargetState =
  | { readonly kind: "missing" }
  | { readonly kind: "dangling" }
  | { readonly kind: "unreadable" }
  | {
      readonly kind: "at";
      readonly version: string;
      readonly mode: number;
      readonly isUtf8: boolean;
    };

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The version is the digest of the text as `read` decodes it, so it matches what a reader holds even when the bytes are not UTF-8. */
async function inspectTarget({
  disk,
  realTarget,
}: {
  disk: Disk;
  realTarget: string;
}): Promise<TargetState> {
  if (realPathOrNull({ disk, path: realTarget }) === null) {
    return (await isLink(realTarget)) ? { kind: "dangling" } : { kind: "missing" };
  }
  const file = await readFileBytes(realTarget);
  if (file === null) {
    return { kind: "unreadable" };
  }
  return {
    kind: "at",
    version: hashText(file.bytes.toString("utf8")),
    mode: file.mode,
    isUtf8: decodeUtf8Strictly(file.bytes) !== undefined,
  };
}

type Replacement = {
  readonly disk: Disk;
  readonly path: string;
  readonly root: string;
  readonly realTarget: string;
  readonly text: string;
  readonly expectedVersion: string | null;
};

/** The permission bits the replaced file has, or undefined for a file being created, which keeps the default. */
async function assertAtExpectedVersion(replacement: Replacement): Promise<number | undefined> {
  const { disk, path, root, realTarget, expectedVersion } = replacement;
  const state = await inspectTarget({ disk, realTarget });
  if (state.kind === "unreadable") {
    throw unreadable({ path, root });
  }
  if (state.kind === "dangling") {
    throw new JournalStoreError(
      "journal/unwritable",
      `${path} is a link to a file that does not exist. Remove the link or point it at a journal, then try again.`,
    );
  }
  if (state.kind === "missing") {
    if (expectedVersion !== null) {
      throw new JournalStoreError(
        "journal/moved",
        movedVersionMessage({ address: path, cause: "changed" }),
      );
    }
    return undefined;
  }
  if (expectedVersion === null) {
    throw new JournalStoreError(
      "journal/moved",
      movedVersionMessage({ address: path, cause: "created" }),
    );
  }
  if (state.version !== expectedVersion) {
    throw new JournalStoreError(
      "journal/moved",
      movedVersionMessage({ address: path, cause: "changed" }),
    );
  }
  if (!state.isUtf8) {
    throw new JournalStoreError(
      "journal/unwritable",
      `${path} holds bytes that are not UTF-8 text, so writing it would change them. Save it as UTF-8, then try again.`,
    );
  }
  if ((state.mode & 0o222) === 0) {
    throw new JournalStoreError(
      "journal/unwritable",
      `${path} is marked read-only, so it was not changed. Make it writable, then try again.`,
    );
  }
  return state.mode;
}

async function writeTemporary({
  temporary,
  text,
  mode,
}: {
  readonly temporary: string;
  readonly text: string;
  readonly mode: number | undefined;
}): Promise<void> {
  const handle = await open(temporary, "wx");
  try {
    if (mode !== undefined) {
      // The creation mode is cut by the umask, so the replaced file's bits are set outright.
      await handle.chmod(mode);
    }
    await handle.writeFile(text, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Puts `temporary` at `realTarget`. A create links it, which fails if the name has appeared since the last check; a replace renames over it. */
async function publish({
  temporary,
  replacement,
}: {
  readonly temporary: string;
  readonly replacement: Replacement;
}): Promise<void> {
  const { path, realTarget, expectedVersion } = replacement;
  if (expectedVersion !== null) {
    await rename(temporary, realTarget);
    return;
  }
  try {
    await link(temporary, realTarget);
  } catch (error) {
    if (isErrorCode({ error, code: "EEXIST" })) {
      throw new JournalStoreError(
        "journal/moved",
        movedVersionMessage({ address: path, cause: "created" }),
      );
    }
    if (noHardLinkCodes.some((code) => isErrorCode({ error, code }))) {
      throw new JournalStoreError(
        "journal/unwritable",
        `${path} cannot be created on this disk, which does not support it. Create the file yourself, even empty, then send the write again.`,
      );
    }
    throw error;
  }
}

const noHardLinkCodes = ["EPERM", "ENOTSUP", "EXDEV"];

const deniedCodes = ["EACCES", "EPERM", "EROFS"];

/**
 * A failure while writing the temporary file or putting it in place. The rename and the link are
 * atomic, so the journal is untouched: a folder that does not exist is the address's mistake, a
 * denied permission is the journal's, and anything else, such as a full disk, is the store's own.
 */
function unwrittenFailure({
  error,
  path,
  root,
}: {
  error: unknown;
  path: string;
  root: string;
}): JournalStoreError {
  if (isErrorCode({ error, code: "ENOENT" }) || isErrorCode({ error, code: "ENOTDIR" })) {
    return missingFolder({ path, root });
  }
  if (deniedCodes.some((code) => isErrorCode({ error, code }))) {
    return new JournalStoreError(
      "journal/unwritable",
      `${path} cannot be written: the folder or the file does not allow it. Make them writable, then try again.`,
    );
  }
  const cause = error instanceof Error ? error.message : String(error);
  return new JournalStoreError(
    "store/failed",
    `Cannot write ${path}: ${cause}. Nothing was written; try again once that is resolved.`,
  );
}

function isErrorCode({ error, code }: { readonly error: unknown; readonly code: string }): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** Makes the rename or link durable, so the new name survives a crash. */
async function syncFolder(folder: string): Promise<void> {
  const handle = await open(folder, constants.O_RDONLY);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function lockedOut(path: string): JournalStoreError {
  return new JournalStoreError(
    "journal/moved",
    `${path} is being written by another program, which held it for longer than this write waits. Send the write again; it reads the journal afresh.`,
  );
}

function foreignLock({ path, lock }: { path: string; lock: string }): JournalStoreError {
  return new JournalStoreError(
    "journal/unwritable",
    `${path} was not changed: ${lock} beside it is not a lock ledgerlib made, so it is left alone. Move that file away, then try again.`,
  );
}

/**
 * Writes beside the target and puts it in place, so a reader never sees half a journal. The version is checked again
 * while holding the journal's lock file, and the text put in place before the lock is let go, so two ledgerlib processes
 * never both pass the check; a program that does not take the lock is caught only by the check. A write replaces the file,
 * so another hard link to it keeps the old text, and a link inside the folder to a file that does not exist is refused.
 */
async function replaceFile(replacement: Replacement): Promise<void> {
  const { path, root, realTarget, text } = replacement;
  const folder = dirname(realTarget);
  const mode = await assertAtExpectedVersion(replacement);
  const temporary = temporaryPathOf({ realTarget, uuid: randomUUID() });
  try {
    await writeTemporary({ temporary, text, mode });
    const locked = await withWriteLock({
      host: lockHost(),
      lockPath: lockPathOf(realTarget),
      task: async () => {
        await assertAtExpectedVersion(replacement);
        await publish({ temporary, replacement });
      },
    });
    if (locked.kind === "busy") {
      throw lockedOut(path);
    }
    if (locked.kind === "foreign") {
      throw foreignLock({ path, lock: basename(locked.path) });
    }
  } catch (error) {
    await rm(temporary, { force: true });
    if (error instanceof NoHardLinksError) {
      throw new JournalStoreError(
        "journal/unwritable",
        `${path} cannot be written on this disk, which does not support hard links, the way ledgerlib takes a journal's lock. Keep the journal on a disk that does.`,
      );
    }
    throw isJournalStoreError(error) ? error : unwrittenFailure({ error, path, root });
  }
  // The journal has changed by now, so these cannot be reported as a failed write: a retry would duplicate the entry. Losing them costs only durability through a crash, or a hidden temporary file.
  if (replacement.expectedVersion === null) {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  await syncFolder(folder).catch(() => undefined);
}

async function readFileBytes(realTarget: string): Promise<{ bytes: Buffer; mode: number } | null> {
  try {
    // Non-blocking so opening a named pipe cannot hang the server; the type check below then refuses it.
    const handle = await open(realTarget, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const found = await handle.stat();
      if (!found.isFile()) {
        return null;
      }
      return { bytes: await handle.readFile(), mode: found.mode & 0o7777 };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

async function readFileText(realTarget: string): Promise<string | null> {
  const file = await readFileBytes(realTarget);
  return file === null ? null : file.bytes.toString("utf8");
}

function isSkippedName(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || !isFreeOfControlCharacters(name);
}

async function entryNames(folder: string): Promise<readonly string[] | null> {
  try {
    return (await readdir(folder)).filter((name) => !isSkippedName(name));
  } catch {
    return null;
  }
}

type EntryKind = "file" | "folder" | "other";

/** What the entry really is, or null when it is a broken link or leads outside `realRoot`. */
async function insideEntryKind({
  disk,
  realRoot,
  entry,
}: {
  readonly disk: Disk;
  readonly realRoot: string;
  readonly entry: string;
}): Promise<EntryKind | null> {
  const real = realPathOrNull({ disk, path: entry });
  if (real === null || !isInside({ folder: realRoot, target: real })) {
    return null;
  }
  try {
    const found = await stat(real);
    if (found.isFile()) {
      return "file";
    }
    return found.isDirectory() ? "folder" : "other";
  } catch {
    return null;
  }
}

type Listing = {
  readonly disk: Disk;
  readonly realRoot: string;
  readonly root: string;
  readonly extensions: readonly string[];
};

/** Lists the journals directly in `folder` (a "/"-joined path relative to the root, empty for the root), and in its subfolders when `descend` is set. */
async function listFolder({
  listing,
  folder,
  descend,
}: {
  readonly listing: Listing;
  readonly folder: string;
  readonly descend: boolean;
}): Promise<readonly string[]> {
  const names = await entryNames(join(listing.realRoot, folder));
  if (names === null) {
    // Only the root is a mistake to report; an unreadable subfolder just has nothing to list.
    if (folder === "") {
      throw unreadableRoot(listing.root);
    }
    return [];
  }
  const found = await Promise.all(
    names.map(async (name): Promise<readonly string[]> => {
      const path = folder === "" ? name : `${folder}/${name}`;
      const kind = await insideEntryKind({
        disk: listing.disk,
        realRoot: listing.realRoot,
        entry: join(listing.realRoot, path),
      });
      if (kind === "folder") {
        return descend ? listFolder({ listing, folder: path, descend: false }) : [];
      }
      return kind === "file" && listing.extensions.some((extension) => name.endsWith(extension))
        ? [path]
        : [];
    }),
  );
  return found.flat();
}

// Writes to one real file take turns across every file store of this process before they take the journal's lock file,
// which orders them across processes. Keys are real paths, so two stores over one folder share them.
const inTurn = createKeyedTurns();

let lockHostOfProcess: LockHost | undefined;

/** This process's lock host, read from the system on the first write rather than when the module loads. */
function lockHost(): LockHost {
  lockHostOfProcess ??= {
    processes: readProcessTable({ pid: process.pid, hostname: hostname() }),
    now: Date.now,
    sleep: (milliseconds) => sleep(milliseconds),
  };
  return lockHostOfProcess;
}

/** Reads journals from `root` only, and lists those whose names end with one of `extensions` in the folder and its direct subfolders. Links are resolved before the containment check, so a link cannot lead out of the folder. */
export function createFileStore(root: string, extensions: readonly string[]): JournalStore {
  return createFileStoreOn({ disk: nodeDisk, root, extensions });
}

/** A file store that follows paths on `disk`, so a test can give it a disk that ignores letter case. */
export function createFileStoreOn({
  disk,
  root,
  extensions,
}: {
  disk: Disk;
  root: string;
  extensions: readonly string[];
}): JournalStore {
  // Include lines are resolved with the same disk access as the command-line tool's store.
  const folderIo = createFolderIoOn(disk);
  return {
    list: async (): Promise<readonly string[]> => {
      const realRoot = realPathOrNull({ disk, path: root });
      if (realRoot === null) {
        throw unreadableRoot(root);
      }
      const paths = await listFolder({
        listing: { disk, realRoot, root, extensions },
        folder: "",
        descend: true,
      });
      return paths.toSorted();
    },
    // The file store gives an address its meaning: a path inside its folder.
    read: async (path: string): Promise<StoredJournal> => {
      const { realTarget, realRoot } = confinedTarget({ disk, root, path });
      // A hard link inside the folder to a file elsewhere is read: a real path cannot reveal it.
      const text = await readFileText(realTarget);
      if (text === null) {
        throw realPathOrNull({ disk, path: realTarget }) === null
          ? new JournalStoreError("journal/missing", unreadable({ path, root }).message)
          : unreadable({ path, root });
      }
      return {
        address: canonicalAddressOf({ realRoot, real: realTarget }),
        text,
        version: hashText(text),
      };
    },
    resolveInclude: async (include) => {
      const realRoot = realPathOrNull({ disk, path: root });
      if (realRoot === null) {
        throw unreadableRoot(root);
      }
      return resolveIncludeInFolders({
        io: folderIo,
        space: {
          folders: [realRoot],
          top: realRoot,
          described: `the folder this server reads, ${root}`,
        },
        include,
      });
    },
    write: async ({
      address: path,
      text,
      expectedVersion,
    }): Promise<{ readonly version: string }> => {
      checkWellFormedText({ address: path, text });
      const { realTarget, followed } = confinedTarget({ disk, root, path });
      if (
        followed.kind === "stopped" &&
        followed.failure.kind === "missing" &&
        !isMissingLastName(followed)
      ) {
        throw missingFolder({ path, root });
      }
      await inTurn(realTarget, () =>
        replaceFile({ disk, path, root, realTarget, text, expectedVersion }),
      );
      return { version: hashText(text) };
    },
  };
}

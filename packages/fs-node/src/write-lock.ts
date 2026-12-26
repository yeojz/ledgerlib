import { randomUUID } from "node:crypto";
import { link, lstat, open, readdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ProcessIdentity, ProcessTable } from "./process-identity.js";
import { breakerPathOf } from "./store-own-files.js";

/** What a lock needs from the process holding it: the processes of this machine, the clock, and a pause. */
export type LockHost = {
  readonly processes: ProcessTable;
  readonly now: () => number;
  readonly sleep: (milliseconds: number) => Promise<void>;
};

/**
 * How long a write waits for another process's lock before it gives up. A lock is held only for the last version check
 * and the rename, a few milliseconds even for a journal of several megabytes, so two seconds lets dozens of writers
 * queued on one journal pass in turn, and stays far inside the MCP server's 30-second limit on a call.
 */
export const lockWaitMilliseconds = 2_000;

/**
 * How old a lock may be before it is taken as left by a process that stopped, when its owner cannot be asked after
 * because it ran on another machine or in another pid namespace. A lock held for this long is thousands of times older
 * than any write needs. A temporary file of a lock this old is left by a process that stopped, and is removed.
 */
export const lockAgeLimitMilliseconds = 60_000;

const firstPauseMilliseconds = 1;
const longestPauseMilliseconds = 10;

/** A lock file as seen at one moment: its text, and what tells it from a later file of the same name. */
type SeenLock = {
  readonly text: string;
  readonly device: number;
  readonly inode: number;
  readonly modifiedMs: number;
};

function isErrorCode({ error, code }: { readonly error: unknown; readonly code: string }): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function ownerText(host: LockHost): string {
  const { kind, ...fields } = host.processes.self;
  return `${JSON.stringify({ ...fields, started: new Date(host.now()).toISOString(), identity: kind })}\n`;
}

// The codes a hard link fails with on a disk that has none, as the file store reads them when it creates a journal.
const noHardLinkCodes = ["EPERM", "ENOTSUP", "EXDEV"];

/** Thrown when the disk cannot make a hard link, which a lock is created by. */
export class NoHardLinksError extends Error {
  override readonly name = "NoHardLinksError";
}

/** A name beside `path` for a moment's use, which the file store hides and sweeps as a temporary file. */
function besideName(path: string): string {
  return `${path}.${randomUUID()}.tmp`;
}

/**
 * Creates the file only if nothing is there, with its owner record already in it: the record is written to a hidden
 * temporary file of its own, then linked to the name, which the system refuses when the name is taken. So a lock is
 * never seen empty or half written, and a file of that name without a whole record is never ledgerlib's. The temporary
 * file is removed either way. `taken` when something is there, and `swept` when the temporary file was removed before
 * it could be linked, as another writer sweeps one it takes for a crash's leftover: either way nothing was made, and
 * the caller tries again.
 */
async function create({
  host,
  path,
}: {
  host: LockHost;
  path: string;
}): Promise<
  | { readonly kind: "made"; readonly made: SeenLock }
  | { readonly kind: "taken" }
  | { readonly kind: "swept" }
> {
  const temporary = besideName(path);
  const text = ownerText(host);
  const handle = await open(temporary, "wx");
  try {
    let made: SeenLock;
    try {
      await handle.writeFile(text, "utf8");
      const found = await handle.stat();
      made = { text, device: found.dev, inode: found.ino, modifiedMs: found.mtimeMs };
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, path);
    } catch (error) {
      if (isErrorCode({ error, code: "EEXIST" })) {
        return { kind: "taken" };
      }
      if (isErrorCode({ error, code: "ENOENT" })) {
        return { kind: "swept" };
      }
      if (noHardLinkCodes.some((code) => isErrorCode({ error, code }))) {
        throw new NoHardLinksError(error instanceof Error ? error.message : String(error));
      }
      throw error;
    }
    return { kind: "made", made };
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function see(path: string): Promise<SeenLock | null> {
  let handle;
  try {
    handle = await open(path, "r");
  } catch (error) {
    if (isErrorCode({ error, code: "ENOENT" })) {
      return null;
    }
    throw error;
  }
  try {
    const found = await handle.stat();
    const text = await handle.readFile("utf8");
    return { text, device: found.dev, inode: found.ino, modifiedMs: found.mtimeMs };
  } finally {
    await handle.close();
  }
}

function isSameFile(left: SeenLock, right: SeenLock): boolean {
  return left.device === right.device && left.inode === right.inode && left.text === right.text;
}

function hasStrings(record: object, names: readonly string[]): boolean {
  return names.every(
    (name) => name in record && typeof (record as Record<string, unknown>)[name] === "string",
  );
}

/** The identity an owner record holds, or null when the text is not a whole owner record. */
function ownerOf(text: string): ProcessIdentity | null {
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    typeof record !== "object" ||
    record === null ||
    !("pid" in record) ||
    typeof record.pid !== "number" ||
    !Number.isSafeInteger(record.pid) ||
    record.pid <= 0 ||
    !hasStrings(record, ["hostname", "started", "identity"])
  ) {
    return null;
  }
  const { pid } = record;
  const fields = record as Record<string, string>;
  if (fields.identity === "hostname") {
    return { kind: "hostname", hostname: fields.hostname as string, pid };
  }
  if (
    fields.identity === "linux" &&
    hasStrings(record, ["bootId", "pidNamespace", "processStart"])
  ) {
    return {
      kind: "linux",
      hostname: fields.hostname as string,
      bootId: fields.bootId as string,
      pidNamespace: fields.pidNamespace as string,
      pid,
      processStart: fields.processStart as string,
    };
  }
  return null;
}

/** Whether a file of a lock's name holds anything but a whole owner record, so it is not ledgerlib's: a lock is created with its record in it. */
function isForeign(lock: SeenLock): boolean {
  return ownerOf(lock.text) === null;
}

/**
 * Whether the owner could be asked after, and if so whether it is gone; `unknown` when it ran on another machine or in
 * another pid namespace, or recorded another kind of identity.
 */
function ownerState({
  processes,
  owner,
}: {
  processes: ProcessTable;
  owner: ProcessIdentity;
}): "gone" | "running" | "unknown" {
  const { self } = processes;
  if (owner.hostname !== self.hostname || owner.kind !== self.kind) {
    return "unknown";
  }
  if (owner.kind === "linux" && self.kind === "linux") {
    // Another boot is a lock from before the system started again or from another machine of the same host name,
    // which cannot be told apart, so it is judged by its age, as a lock from another pid namespace is.
    if (owner.bootId !== self.bootId || owner.pidNamespace !== self.pidNamespace) {
      return "unknown";
    }
    if (!processes.isRunning(owner.pid)) {
      return "gone";
    }
    const start = processes.processStartOf(owner.pid);
    return start !== null && start !== owner.processStart ? "gone" : "running";
  }
  return processes.isRunning(owner.pid) ? "running" : "gone";
}

/**
 * Whether the process that made the lock has stopped. An owner that can be asked after is stale only once it is gone,
 * so a running owner, even one stalled for minutes, is never taken over; one that cannot is judged by the lock's age.
 * A file that is not ledgerlib's is never stale, so it is never removed.
 */
function isStale({ host, lock }: { host: LockHost; lock: SeenLock }): boolean {
  const owner = ownerOf(lock.text);
  if (owner === null) {
    return false;
  }
  const state = ownerState({ processes: host.processes, owner });
  if (state !== "unknown") {
    return state === "gone";
  }
  return host.now() - lock.modifiedMs > lockAgeLimitMilliseconds;
}

/**
 * Removes the file only if it is still the one seen. A file that is no longer it is left alone. One that still is
 * is renamed aside, which takes whatever file is there at once, and looked at again: should another file have taken
 * the name in between, it is linked back under its name, unless a third has taken the name meanwhile. Removing by name
 * after looking would instead remove any file that took the name in between.
 */
async function removeIfStill({ path, seen }: { path: string; seen: SeenLock }): Promise<void> {
  const current = await see(path);
  if (current === null || !isSameFile(current, seen)) {
    return;
  }
  const aside = besideName(path);
  try {
    await rename(path, aside);
  } catch (error) {
    if (isErrorCode({ error, code: "ENOENT" })) {
      return;
    }
    throw error;
  }
  try {
    const moved = await see(aside);
    if (moved !== null && !isSameFile(moved, seen)) {
      await link(aside, path).catch(() => undefined);
    }
  } finally {
    await unlink(aside).catch(() => undefined);
  }
}

/**
 * Removes a stale lock while holding its breaker, so two processes that both judged it stale cannot both remove it: the
 * one that holds the breaker removes it only if it is still the stale file, and the other finds it gone or replaced by
 * a fresh lock. A breaker left by a process that stopped is removed by the same rule.
 * Answers `freed` when the lock may have been freed, so the caller tries at once, `held` when another process is
 * taking it over, and `foreign` with the breaker's path when a file of the breaker's name is not ledgerlib's.
 */
async function takeOver({
  host,
  lockPath,
  stale,
}: {
  host: LockHost;
  lockPath: string;
  stale: SeenLock;
}): Promise<
  { readonly kind: "freed" | "held" } | { readonly kind: "foreign"; readonly path: string }
> {
  const breakerPath = breakerPathOf(lockPath);
  const breaker = await create({ host, path: breakerPath });
  if (breaker.kind === "swept") {
    return { kind: "freed" };
  }
  if (breaker.kind === "taken") {
    const held = await see(breakerPath);
    if (held === null) {
      return { kind: "freed" };
    }
    if (isForeign(held)) {
      return { kind: "foreign", path: breakerPath };
    }
    if (isStale({ host, lock: held })) {
      await removeIfStill({ path: breakerPath, seen: held });
      return { kind: "freed" };
    }
    return { kind: "held" };
  }
  try {
    await removeIfStill({ path: lockPath, seen: stale });
  } finally {
    await removeIfStill({ path: breakerPath, seen: breaker.made });
  }
  return { kind: "freed" };
}

/** Removes the temporary files of this lock and its breaker that are past the age limit: a process that stopped left them. */
async function sweepLeftovers({
  host,
  lockPath,
}: {
  host: LockHost;
  lockPath: string;
}): Promise<void> {
  const folder = dirname(lockPath);
  const own = basename(lockPath).replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const leftover = new RegExp(
    `^${own}(?:\\.break)?\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.tmp$`,
    "u",
  );
  for (const name of await readdir(folder)) {
    if (leftover.test(name)) {
      const path = join(folder, name);
      const found = await lstat(path).catch(() => null);
      if (found !== null && host.now() - found.mtimeMs > lockAgeLimitMilliseconds) {
        await unlink(path).catch(() => undefined);
      }
    }
  }
}

export type LockOutcome<Result> =
  | { readonly kind: "held"; readonly result: Result }
  | { readonly kind: "busy" }
  | { readonly kind: "foreign"; readonly path: string };

/**
 * Runs `task` while holding the lock file at `lockPath`, which every ledgerlib process writing the journal takes in turn.
 * When another process holds it, the write pauses and tries again, for at most `lockWaitMilliseconds`, and answers `busy`
 * if it is still held then. A lock left by a process that stopped is taken over, and tried for once at once. A file of
 * the lock's or the breaker's name that is not ledgerlib's is answered as `foreign` at once, and left as it is.
 */
export async function withWriteLock<Result>({
  host,
  lockPath,
  task,
}: {
  host: LockHost;
  lockPath: string;
  task: () => Promise<Result>;
}): Promise<LockOutcome<Result>> {
  const deadline = host.now() + lockWaitMilliseconds;
  let pause = firstPauseMilliseconds;
  let triedAtOnce = false;
  for (;;) {
    const mine = await create({ host, path: lockPath });
    if (mine.kind === "made") {
      try {
        await sweepLeftovers({ host, lockPath }).catch(() => undefined);
        return { kind: "held", result: await task() };
      } finally {
        // The task may have changed the journal by now, so failing to remove the lock must not fail it: a lock left
        // behind is stale once this process stops.
        await removeIfStill({ path: lockPath, seen: mine.made }).catch(() => undefined);
      }
    }
    const held = mine.kind === "swept" ? null : await see(lockPath);
    if (held !== null && isForeign(held)) {
      return { kind: "foreign", path: lockPath };
    }
    const takenOver =
      held !== null && isStale({ host, lock: held })
        ? await takeOver({ host, lockPath, stale: held })
        : null;
    if (takenOver?.kind === "foreign") {
      return takenOver;
    }
    const freed = held === null || takenOver?.kind === "freed";
    const left = deadline - host.now();
    if (left <= 0) {
      return { kind: "busy" };
    }
    if (freed && !triedAtOnce) {
      triedAtOnce = true;
    } else {
      triedAtOnce = false;
      await host.sleep(Math.min(pause, left));
      pause = Math.min(pause * 2, longestPauseMilliseconds);
    }
  }
}

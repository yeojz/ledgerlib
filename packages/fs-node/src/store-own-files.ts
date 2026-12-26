import { basename, dirname, join } from "node:path";

/** The temporary file a write puts its text in before putting it in place: `.<name>.<uuid>.tmp` beside the journal. */
export function temporaryPathOf({
  realTarget,
  uuid,
}: {
  realTarget: string;
  uuid: string;
}): string {
  return join(dirname(realTarget), `.${basename(realTarget)}.${uuid}.tmp`);
}

/** The lock file writes to a journal take turns by, `.<name>.lock` beside it. */
export function lockPathOf(realTarget: string): string {
  return join(dirname(realTarget), `.${basename(realTarget)}.lock`);
}

/** The file a process holds while it removes a lock left by a process that stopped, beside that lock. */
export function breakerPathOf(lockPath: string): string {
  return `${lockPath}.break`;
}

/**
 * Whether a name is one of the files a file store keeps beside a journal while it writes it: a temporary file, a lock
 * or a lock's breaker. They are never journals, so they are never listed, matched by an include line or read.
 */
export function isStoreOwnFileName(name: string): boolean {
  return (
    /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/u.test(name) ||
    /^\..+\.lock(?:\.break)?$/u.test(name)
  );
}

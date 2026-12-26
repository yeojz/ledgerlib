// Owner records for the lock tests to plant, read from the system directly rather than through the file store, so
// a test states the identity it plants instead of borrowing the code it checks.
import { readFileSync, readlinkSync } from "node:fs";
import { hostname } from "node:os";

/** Whether this system gives a process a boot id, a pid namespace and a start time, as Linux does. */
export const hasLinuxIdentity =
  process.platform === "linux" && readOrNull("/proc/sys/kernel/random/boot_id") !== null;

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

/** The start time of a running process in clock ticks since boot, field 22 of its stat file, or null when none runs under the number. */
export function processStartOf(pid: number): string | null {
  const stat = readOrNull(`/proc/${pid}/stat`);
  if (stat === null) {
    return null;
  }
  // Fields after the command name, which is in parentheses and may hold spaces, start at field 3.
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
}

type Planted = {
  readonly pid: number;
  readonly hostname?: string;
  readonly bootId?: string;
  readonly pidNamespace?: string;
  readonly processStart?: string;
};

/** The text of an owner record for `pid`, with this process's machine identity unless the test names another. */
export function ownerRecordText(planted: Planted): string {
  const common = {
    pid: planted.pid,
    hostname: planted.hostname ?? hostname(),
    started: new Date().toISOString(),
  };
  if (!hasLinuxIdentity) {
    return `${JSON.stringify({ ...common, identity: "hostname" })}\n`;
  }
  return `${JSON.stringify({
    ...common,
    identity: "linux",
    bootId: planted.bootId ?? readOrNull("/proc/sys/kernel/random/boot_id"),
    pidNamespace: planted.pidNamespace ?? readlinkSync("/proc/self/ns/pid"),
    processStart: planted.processStart ?? processStartOf(planted.pid) ?? "0",
  })}\n`;
}

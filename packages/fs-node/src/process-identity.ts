import { readFileSync, readlinkSync } from "node:fs";

/**
 * Who a process is, as its lock records it, so another process can tell whether it may ask after it. On Linux that is
 * the boot, the pid namespace, the pid and the time the process started, so a pid given out again, a process in another
 * container and a lock from before a restart are each told apart. Elsewhere it is the host name and the pid alone.
 */
export type ProcessIdentity =
  | {
      readonly kind: "linux";
      readonly hostname: string;
      readonly bootId: string;
      readonly pidNamespace: string;
      readonly pid: number;
      readonly processStart: string;
    }
  | { readonly kind: "hostname"; readonly hostname: string; readonly pid: number };

/** What the system tells about the processes of this machine: this process's identity, and how to ask after another. */
export type ProcessTable = {
  readonly self: ProcessIdentity;
  /** Whether a process runs under `pid` in this pid namespace. */
  readonly isRunning: (pid: number) => boolean;
  /** When the process under `pid` in this namespace started, in clock ticks since boot, or null when that cannot be read. */
  readonly processStartOf: (pid: number) => string | null;
};

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

/** The fields of a stat file after the command name, which is in parentheses and may hold spaces: field 3 first. */
function statFieldsAfterName(stat: string): readonly string[] {
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ");
}

function startOfStat(stat: string | null): string | null {
  return stat === null ? null : (statFieldsAfterName(stat)[19] ?? null);
}

function isErrorCode({ error, code }: { readonly error: unknown; readonly code: string }): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process runs as another user; only ESRCH says that nothing runs under the number.
    return !isErrorCode({ error, code: "ESRCH" });
  }
}

/**
 * Reads this process's identity and how to ask after another, from /proc on Linux. Where /proc shows another pid
 * namespace than this process's own, as in a namespace made without mounting /proc again, a start time is never read
 * for another pid, since the number would name another process there.
 */
export function readProcessTable({
  pid,
  hostname,
}: {
  pid: number;
  hostname: string;
}): ProcessTable {
  const bootId = readOrNull("/proc/sys/kernel/random/boot_id");
  const ownStat = readOrNull("/proc/self/stat");
  const processStart = startOfStat(ownStat);
  let pidNamespace: string | null;
  try {
    pidNamespace = readlinkSync("/proc/self/ns/pid");
  } catch {
    pidNamespace = null;
  }
  if (bootId === null || pidNamespace === null || processStart === null || ownStat === null) {
    return {
      self: { kind: "hostname", hostname, pid },
      isRunning,
      processStartOf: () => null,
    };
  }
  const procShowsOwnNamespace = ownStat.startsWith(`${pid} `);
  return {
    self: { kind: "linux", hostname, bootId, pidNamespace, pid, processStart },
    isRunning,
    processStartOf: (other) =>
      procShowsOwnNamespace ? startOfStat(readOrNull(`/proc/${other}/stat`)) : null,
  };
}

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { versionOfText } from "@ledgerlib/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "./file-store.js";
import { hasLinuxIdentity, ownerRecordText } from "../test-support/owner-record.js";
import { lockAgeLimitMilliseconds, lockWaitMilliseconds } from "./write-lock.js";

const journalText =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const extensions = [".journal"];

let sandbox: string;
let root: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-lock-"));
  root = join(sandbox, "books");
  mkdirSync(root);
  writeFileSync(join(root, "main.journal"), journalText);
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

const lockFile = (): string => join(root, ".main.journal.lock");
const breakerFile = (): string => `${lockFile()}.break`;

/** The number of a process that has ended, so nothing runs under it unless the system gives it out again. */
function endedPid(): number {
  const ended = spawnSync(process.execPath, ["-e", ""]);
  if (ended.pid === undefined) {
    throw new Error("A process to end could not be started.");
  }
  return ended.pid;
}

function plant(path: string, owner: Parameters<typeof ownerRecordText>[0]): void {
  writeFileSync(path, ownerRecordText(owner));
}

function age(path: string, milliseconds: number): void {
  const then = new Date(Date.now() - milliseconds);
  utimesSync(path, then, then);
}

function replaceMain(text: string): Promise<{ readonly version: string }> {
  return createFileStore(root, extensions).write({
    address: "main.journal",
    text,
    expectedVersion: versionOfText(journalText),
  });
}

function storeFilesLeft(): readonly string[] {
  return readdirSync(root).filter((name) => name.startsWith("."));
}

describe("createFileStore's lock file", () => {
  it("is gone once a write has replaced the journal", async () => {
    await replaceMain("mine\n");
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
    expect(storeFilesLeft()).toEqual([]);
  });

  it("is gone once a write is refused because the journal moved", async () => {
    writeFileSync(join(root, "main.journal"), "theirs\n");
    await expect(replaceMain("mine\n")).rejects.toMatchObject({ code: "journal/moved" });
    expect(storeFilesLeft()).toEqual([]);
  });

  it("is taken over when the process that left it on this host has ended", async () => {
    plant(lockFile(), { pid: endedPid() });
    await replaceMain("mine\n");
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
    expect(storeFilesLeft()).toEqual([]);
  });

  it("is taken over when it is past the age limit, though its owner is on another host", async () => {
    plant(lockFile(), { pid: process.pid, hostname: "other-host.example.com" });
    age(lockFile(), lockAgeLimitMilliseconds + 1_000);
    await replaceMain("mine\n");
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
    expect(storeFilesLeft()).toEqual([]);
  });

  it("is taken over when a breaker left by an ended process sits beside it", async () => {
    const ended = endedPid();
    plant(lockFile(), { pid: ended });
    plant(breakerFile(), { pid: ended });
    await replaceMain("mine\n");
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
    expect(storeFilesLeft()).toEqual([]);
  });

  it("is waited for while a running process on this host holds it, and the write is then refused as moved, leaving everything as it was", async () => {
    plant(lockFile(), { pid: process.pid });
    const planted = readFileSync(lockFile(), "utf8");
    const started = Date.now();
    const refused = replaceMain("mine\n");
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/moved",
    });
    await expect(refused).rejects.toThrow(
      "main.journal is being written by another program, which held it for longer than this write waits. Send the write again; it reads the journal afresh.",
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(lockWaitMilliseconds);
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
    expect(readFileSync(lockFile(), "utf8")).toBe(planted);
    expect(storeFilesLeft()).toEqual([".main.journal.lock"]);
  });

  it("is waited for while this process holds it, however old it is, so a stalled owner is never taken over by age", async () => {
    plant(lockFile(), { pid: process.pid });
    age(lockFile(), lockAgeLimitMilliseconds * 2);
    await expect(replaceMain("mine\n")).rejects.toMatchObject({ code: "journal/moved" });
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
    expect(existsSync(lockFile())).toBe(true);
  });

  it.runIf(hasLinuxIdentity)(
    "is waited for when its owner wrote another pid namespace, though nothing runs under its pid here",
    async () => {
      plant(lockFile(), { pid: endedPid(), pidNamespace: "pid:[1]", processStart: "1" });
      await expect(replaceMain("mine\n")).rejects.toMatchObject({ code: "journal/moved" });
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
      expect(existsSync(lockFile())).toBe(true);
    },
  );

  it.runIf(hasLinuxIdentity)(
    "is taken over when its pid runs here but was started at another time, so the number was given out again",
    async () => {
      plant(lockFile(), { pid: process.pid, processStart: "1" });
      await replaceMain("mine\n");
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
      expect(storeFilesLeft()).toEqual([]);
    },
  );

  it.runIf(hasLinuxIdentity)(
    "is waited for when it names this host name but another boot, as another machine of that name would, while it is recent",
    async () => {
      plant(lockFile(), { pid: process.pid, bootId: "00000000-0000-4000-8000-000000000000" });
      await expect(replaceMain("mine\n")).rejects.toMatchObject({ code: "journal/moved" });
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
      expect(existsSync(lockFile())).toBe(true);
    },
  );

  it.runIf(hasLinuxIdentity)(
    "is taken over when it names this host name but another boot and is past the age limit, as a lock from before the system started again is",
    async () => {
      plant(lockFile(), { pid: process.pid, bootId: "00000000-0000-4000-8000-000000000000" });
      age(lockFile(), lockAgeLimitMilliseconds + 1_000);
      await replaceMain("mine\n");
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
      expect(storeFilesLeft()).toEqual([]);
    },
  );

  it("is waited for, and the writer that gets it after the other's write finds the journal moved", async () => {
    plant(lockFile(), { pid: process.pid });
    const refused = replaceMain("mine\n");
    // The other writer puts its text in place, then lets its lock go, well inside the wait.
    setTimeout(() => {
      writeFileSync(join(root, "main.journal"), "theirs\n");
      rmSync(lockFile());
    }, 100);
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
    await expect(refused).rejects.toThrow(
      "main.journal changed while this write was being made. Send the write again; it reads the journal afresh.",
    );
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("theirs\n");
    expect(storeFilesLeft()).toEqual([]);
  });

  it.each([
    ["nothing", ""],
    ["text another program wrote", "locked by an editor\n"],
    ["JSON that is not an owner record", `{"pid":1,"hostname":"${hostname()}"}\n`],
  ])("is refused at once, and left alone, when it holds %s, however old", async (_, text) => {
    writeFileSync(lockFile(), text);
    age(lockFile(), lockAgeLimitMilliseconds + 1_000);
    const started = Date.now();
    const refused = replaceMain("mine\n");
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
      message:
        "main.journal was not changed: .main.journal.lock beside it is not a lock ledgerlib made, so it is left alone. Move that file away, then try again.",
    });
    expect(Date.now() - started).toBeLessThan(lockWaitMilliseconds);
    expect(readFileSync(lockFile(), "utf8")).toBe(text);
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
    expect(storeFilesLeft()).toEqual([".main.journal.lock"]);
  });

  it("is made again past temporary files a crash left while making one, which are never listed or included, and removes those past the age limit", async () => {
    const old = `${lockFile()}.0b5f6c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b.tmp`;
    const oldBreaker = `${breakerFile()}.1c6a7d2f-3b4e-4f5a-9b0c-1d2e3f4a5b6c.tmp`;
    const young = `${lockFile()}.2d7b8e3a-4c5f-4a6b-8c1d-2e3f4a5b6c7d.tmp`;
    const notOurs = `${lockFile()}.notes.tmp`;
    for (const path of [old, oldBreaker, young, notOurs]) {
      plant(path, { pid: endedPid() });
    }
    for (const path of [old, oldBreaker, notOurs]) {
      age(path, lockAgeLimitMilliseconds + 1_000);
    }
    await expect(createFileStore(root, [".journal", ".tmp"]).list()).resolves.toEqual([
      "main.journal",
    ]);
    await expect(
      createFileStore(root, extensions).resolveInclude({ from: "main.journal", path: "*-*.tmp" }),
    ).resolves.toMatchObject({ kind: "refused", reason: "missing" });
    await replaceMain("mine\n");
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
    // Only the file store's own names are swept, and only once a process that stopped must have left them.
    expect(storeFilesLeft().toSorted()).toEqual([
      ".main.journal.lock.2d7b8e3a-4c5f-4a6b-8c1d-2e3f4a5b6c7d.tmp",
      ".main.journal.lock.notes.tmp",
    ]);
  });

  it("refuses a breaker that is not ledgerlib's beside a stale lock, leaving both", async () => {
    plant(lockFile(), { pid: endedPid() });
    writeFileSync(breakerFile(), "not ours\n");
    await expect(replaceMain("mine\n")).rejects.toMatchObject({
      code: "journal/unwritable",
      message:
        "main.journal was not changed: .main.journal.lock.break beside it is not a lock ledgerlib made, so it is left alone. Move that file away, then try again.",
    });
    expect(readFileSync(breakerFile(), "utf8")).toBe("not ours\n");
    expect(existsSync(lockFile())).toBe(true);
  });

  it("is never listed, and neither is its breaker", async () => {
    plant(lockFile(), { pid: process.pid });
    plant(breakerFile(), { pid: process.pid });
    await expect(createFileStore(root, [".journal", ".lock", ".break"]).list()).resolves.toEqual([
      "main.journal",
    ]);
  });

  it.each([".main.journal.lock", ".main.journal.lock.break"])(
    "is never read as a journal: %s",
    async (name) => {
      plant(join(root, name), { pid: process.pid });
      await expect(createFileStore(root, extensions).read(name)).rejects.toMatchObject({
        code: "journal/address-refused",
        message: `${name} is a file ledgerlib keeps beside a journal while it writes it, not a journal. Give the path of a journal file inside ${root}, such as personal.journal.`,
      });
      await expect(
        createFileStore(root, extensions).write({
          address: name,
          text: "mine\n",
          expectedVersion: null,
        }),
      ).rejects.toMatchObject({ code: "journal/address-refused" });
    },
  );

  it.each([".main.journal.lock", "*.lock", ".main.journal.lock*", "*", ".main.journal.lock.break"])(
    "is never matched by an include line: %s",
    async (path) => {
      plant(lockFile(), { pid: process.pid });
      plant(breakerFile(), { pid: process.pid });
      const resolved = await createFileStore(root, extensions).resolveInclude({
        from: "main.journal",
        path,
      });
      // Only main.journal is there besides them, and a line never reads the journal holding it.
      expect(resolved).toMatchObject({ kind: "refused", reason: "missing" });
    },
  );
});

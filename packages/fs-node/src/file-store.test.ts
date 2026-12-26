import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  isJournalStoreError,
  versionOfText,
  type JournalStoreError,
  movedVersionMessage,
} from "@ledgerlib/store";
import { link, open, rename, rm } from "node:fs/promises";
import type * as FsPromises from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownerRecordText } from "../test-support/owner-record.js";
import { createFileStore } from "./file-store.js";
import type * as KeyedTurnsModule from "./keyed-turns.js";

// Wrapped so a test can change the folder at an exact step of a write; production code is untouched.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  return {
    ...actual,
    open: vi.fn(actual.open),
    link: vi.fn(actual.link),
    rename: vi.fn(actual.rename),
    rm: vi.fn(actual.rm),
  };
});

// Wrapped so a test learns when a write has joined its journal's queue; the turns themselves are real.
// `waits` is whether the write joins a queue that already holds a write, so it cannot start until that one ends.
const turns = vi.hoisted(() => ({
  entered: undefined as ((waits: boolean) => void) | undefined,
}));
vi.mock("./keyed-turns.js", async (importOriginal) => {
  const actual = await importOriginal<typeof KeyedTurnsModule>();
  return {
    createKeyedTurns: () => {
      const inTurn = actual.createKeyedTurns();
      const entering = <Result>(key: string, task: () => Promise<Result>): Promise<Result> => {
        turns.entered?.(inTurn.keys() > 0);
        return inTurn(key, task);
      };
      return Object.assign(entering, { keys: inTurn.keys });
    },
  };
});
const realFs = await vi.importActual<typeof FsPromises>("node:fs/promises");

const journalText =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const extensions = [".journal", ".ledger"];

let sandbox: string;
let root: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-"));
  root = join(sandbox, "books");
  mkdirSync(root);
});

afterEach(() => {
  vi.mocked(open).mockImplementation(realFs.open);
  vi.mocked(link).mockImplementation(realFs.link);
  // A once-implementation a test left unused must not reach the next test.
  vi.mocked(rename).mockReset();
  vi.mocked(rename).mockImplementation(realFs.rename);
  turns.entered = undefined;
  vi.mocked(rm).mockImplementation(realFs.rm);
  rmSync(sandbox, { recursive: true, force: true });
});

function outsideMessage(path: string): string {
  return `${path} is outside the folder this server reads, ${root}. Give a path inside it.`;
}

function unreadableMessage(path: string): string {
  return `Cannot read ${path}. Check that the file exists inside ${root} and can be read, then try again.`;
}

describe("createFileStore", () => {
  it("reads a file given relative to the folder", async () => {
    writeFileSync(join(root, "main.journal"), journalText);
    const stored = await createFileStore(root, extensions).read("main.journal");
    expect(stored.text).toBe(journalText);
  });

  it("reads a file in a nested folder", async () => {
    mkdirSync(join(root, "2024"));
    writeFileSync(join(root, "2024", "january.journal"), journalText);
    const stored = await createFileStore(root, extensions).read("2024/january.journal");
    expect(stored.text).toBe(journalText);
  });

  it("versions the text by its sha256 digest and changes the version when the text changes", async () => {
    const file = join(root, "main.journal");
    const store = createFileStore(root, extensions);
    writeFileSync(file, journalText);
    const first = await store.read("main.journal");
    expect(first.version).toBe(createHash("sha256").update(journalText).digest("hex").slice(0, 32));
    const changedText = `${journalText}\n2024-01-03 Coffee\n    Expenses:Food  3.00 USD\n    Assets:Bank:Checking\n`;
    writeFileSync(file, changedText);
    const second = await store.read("main.journal");
    expect(second.text).toBe(changedText);
    expect(second.version).toBe(
      createHash("sha256").update(changedText).digest("hex").slice(0, 32),
    );
    expect(second.version).not.toBe(first.version);
  });

  it.each([
    ["ASCII text", journalText],
    ["non-ASCII text", "2024-01-02 Caf\u00e9 \u00fcber \u20ac \u{1f600}\n"],
    ["a lone surrogate, which both read as U+FFFD", "2024-01-02 Broken \ud800 text\n"],
    ["an empty journal", ""],
  ])("gives the version the orchestrator's versionOfText gives, for %s", async (_name, text) => {
    writeFileSync(join(root, "same.journal"), text);
    const read = await createFileStore(root, extensions).read("same.journal");
    expect(read.version).toBe(versionOfText(read.text));
    expect(read.version).toMatch(/^[0-9a-f]{32}$/);
  });

  it("refuses a path that climbs out of the folder", async () => {
    writeFileSync(join(sandbox, "secret.journal"), journalText);
    const error = await createFileStore(root, extensions)
      .read("../secret.journal")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/address-refused" });
    expect((error as JournalStoreError).message).toBe(outsideMessage("../secret.journal"));
  });

  it("refuses an absolute path outside the folder", async () => {
    const outside = join(sandbox, "secret.journal");
    writeFileSync(outside, journalText);
    const error = await createFileStore(root, extensions)
      .read(outside)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/address-refused" });
    expect((error as JournalStoreError).message).toBe(outsideMessage(outside));
  });

  it("accepts an absolute path inside the folder", async () => {
    const inside = join(root, "main.journal");
    writeFileSync(inside, journalText);
    const stored = await createFileStore(root, extensions).read(inside);
    expect(stored.text).toBe(journalText);
  });

  it("refuses a symbolic link inside the folder that points outside it", async () => {
    const outside = join(sandbox, "secret.journal");
    writeFileSync(outside, journalText);
    symlinkSync(outside, join(root, "link.journal"));
    const error = await createFileStore(root, extensions)
      .read("link.journal")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/address-refused" });
    expect((error as JournalStoreError).message).toBe(outsideMessage("link.journal"));
  });

  it("refuses a sibling folder whose name starts with the folder's name", async () => {
    const sibling = join(sandbox, "books-old");
    mkdirSync(sibling);
    writeFileSync(join(sibling, "main.journal"), journalText);
    const error = await createFileStore(root, extensions)
      .read("../books-old/main.journal")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/address-refused" });
    expect((error as JournalStoreError).message).toBe(outsideMessage("../books-old/main.journal"));
  });

  it("refuses a file that does not exist", async () => {
    const error = await createFileStore(root, extensions)
      .read("missing.journal")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/missing" });
    expect((error as JournalStoreError).message).toBe(unreadableMessage("missing.journal"));
  });

  it("refuses a directory given as the path", async () => {
    mkdirSync(join(root, "2024"));
    const error = await createFileStore(root, extensions)
      .read("2024")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/unreadable" });
    expect((error as JournalStoreError).message).toBe(unreadableMessage("2024"));
  });

  it("refuses when the folder itself does not exist", async () => {
    const absent = join(sandbox, "absent");
    const error = await createFileStore(absent, extensions)
      .read("main.journal")
      .catch((caught: unknown) => caught);
    expect(isJournalStoreError(error)).toBe(true);
    expect((error as JournalStoreError).message).toBe(
      `The folder ${absent} cannot be read. Check that it exists and can be read, then start the server again.`,
    );
  });

  it.each(["", ".", "./", "2024/.."])(
    "asks for a journal file when the path is %j",
    async (path) => {
      mkdirSync(join(root, "2024"));
      const error = await createFileStore(root, extensions)
        .read(path)
        .catch((caught: unknown) => caught);
      expect(isJournalStoreError(error)).toBe(true);
      expect((error as JournalStoreError).message).toBe(
        `Give the path of a journal file inside ${root}, such as personal.journal.`,
      );
    },
  );

  it("shows a path with control characters as escaped JSON, never raw", async () => {
    const path = "main\u0000.journal\nsecond";
    const error = await createFileStore(root, extensions)
      .read(path)
      .catch((caught: unknown) => caught);
    expect(isJournalStoreError(error)).toBe(true);
    const message = (error as JournalStoreError).message;
    expect(message).toBe(
      `${JSON.stringify(path)} contains a control character. Give a path made of printable characters inside ${root}, such as personal.journal.`,
    );
    expect(message).not.toContain("\u0000");
    expect(message).not.toContain("\n");
  });

  it("answers outside the folder for a missing file behind a link that points outside", async () => {
    const elsewhere = join(sandbox, "elsewhere");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, "planted"));
    const error = await createFileStore(root, extensions)
      .read("planted/missing.journal")
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: "JournalStoreError", code: "journal/address-refused" });
    expect((error as JournalStoreError).message).toBe(outsideMessage("planted/missing.journal"));
  });

  it("answers outside the folder for a missing file in a missing folder behind a link that points outside", async () => {
    const elsewhere = join(sandbox, "elsewhere");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, "planted"));
    const error = await createFileStore(root, extensions)
      .read("planted/nested/missing.journal")
      .catch((caught: unknown) => caught);
    expect((error as JournalStoreError).message).toBe(
      outsideMessage("planted/nested/missing.journal"),
    );
  });

  it("answers cannot-read for a missing file in a folder that is inside", async () => {
    mkdirSync(join(root, "2024"));
    const error = await createFileStore(root, extensions)
      .read("2024/missing.journal")
      .catch((caught: unknown) => caught);
    expect((error as JournalStoreError).message).toBe(unreadableMessage("2024/missing.journal"));
  });

  it("answers cannot-read, without Node error text, for a file that cannot be opened", async () => {
    const file = join(root, "locked.journal");
    writeFileSync(file, journalText);
    chmodSync(file, 0o000);
    const error = await createFileStore(root, extensions)
      .read("locked.journal")
      .catch((caught: unknown) => caught);
    chmodSync(file, 0o600);
    if (process.getuid?.() === 0) {
      return;
    }
    expect((error as JournalStoreError).message).toBe(unreadableMessage("locked.journal"));
    expect((error as JournalStoreError).message).not.toMatch(/EACCES|ENOENT|errno/);
  });
});

function put(path: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, journalText);
}

describe("createFileStore listing", () => {
  it("lists journals in the folder and its direct subfolders, never deeper", async () => {
    put("personal.journal");
    put("2026/household.journal");
    put("2026/q1/x.journal");
    expect(await createFileStore(root, extensions).list()).toEqual([
      "2026/household.journal",
      "personal.journal",
    ]);
  });

  it("lists only names ending with one of the extensions, exactly", async () => {
    put("a.journal");
    put("b.ledger");
    put("c.txt");
    put("journal");
    put("D.JOURNAL");
    put("e.journal.bak");
    expect(await createFileStore(root, extensions).list()).toEqual(["a.journal", "b.ledger"]);
    expect(await createFileStore(root, [".txt"]).list()).toEqual(["c.txt"]);
  });

  it("skips a folder named like a journal", async () => {
    mkdirSync(join(root, "folder.journal"));
    put("main.journal");
    expect(await createFileStore(root, extensions).list()).toEqual(["main.journal"]);
  });

  it("skips hidden files and hidden folders", async () => {
    put(".hidden.journal");
    put(".archive/old.journal");
    put("main.journal");
    expect(await createFileStore(root, extensions).list()).toEqual(["main.journal"]);
  });

  it("skips node_modules", async () => {
    put("node_modules/lib.journal");
    put("main.journal");
    expect(await createFileStore(root, extensions).list()).toEqual(["main.journal"]);
  });

  it("lists a symbolic link that stays inside the folder under its own name", async () => {
    put("real/main.journal");
    symlinkSync(join(root, "real", "main.journal"), join(root, "alias.journal"));
    symlinkSync(join(root, "real"), join(root, "linked"));
    expect(await createFileStore(root, extensions).list()).toEqual([
      "alias.journal",
      "linked/main.journal",
      "real/main.journal",
    ]);
  });

  it("skips a symbolic link that leads outside the folder", async () => {
    const outside = join(sandbox, "secret.journal");
    writeFileSync(outside, journalText);
    const elsewhere = join(sandbox, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "other.journal"), journalText);
    symlinkSync(outside, join(root, "leak.journal"));
    symlinkSync(elsewhere, join(root, "planted"));
    put("main.journal");
    expect(await createFileStore(root, extensions).list()).toEqual(["main.journal"]);
  });

  it("skips a symbolic link that leads nowhere", async () => {
    symlinkSync(join(root, "gone.journal"), join(root, "dangling.journal"));
    put("main.journal");
    expect(await createFileStore(root, extensions).list()).toEqual(["main.journal"]);
  });

  it("lists in code-point order", async () => {
    put("a.journal");
    put("Z.journal");
    put("2026/m.journal");
    expect(await createFileStore(root, extensions).list()).toEqual([
      "2026/m.journal",
      "Z.journal",
      "a.journal",
    ]);
  });

  it("lists nothing for a folder with no journals", async () => {
    expect(await createFileStore(root, extensions).list()).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)(
    "rejects with the unreadable-folder message when the folder exists but cannot be listed",
    async () => {
      chmodSync(root, 0o000);
      try {
        const error = await createFileStore(root, extensions)
          .list()
          .catch((caught: unknown) => caught);
        expect(isJournalStoreError(error)).toBe(true);
        expect((error as JournalStoreError).message).toBe(
          `The folder ${root} cannot be read. Check that it exists and can be read, then start the server again.`,
        );
      } finally {
        chmodSync(root, 0o700);
      }
    },
  );

  it("rejects with the missing-folder message when the folder cannot be read", async () => {
    const absent = join(sandbox, "absent");
    const error = await createFileStore(absent, extensions)
      .list()
      .catch((caught: unknown) => caught);
    expect(isJournalStoreError(error)).toBe(true);
    expect((error as JournalStoreError).message).toBe(
      `The folder ${absent} cannot be read. Check that it exists and can be read, then start the server again.`,
    );
  });

  it("lists paths that read accepts", async () => {
    put("personal.journal");
    put("2026/household.journal");
    symlinkSync(join(root, "personal.journal"), join(root, "alias.ledger"));
    const store = createFileStore(root, extensions);
    const paths = await store.list();
    expect(paths).toHaveLength(3);
    for (const path of paths) {
      expect((await store.read(path)).text).toBe(journalText);
    }
  });
});

describe("createFileStore read of a missing file", () => {
  it("rejects with a MissingJournalError in the unreadable wording", async () => {
    const read = createFileStore(root, extensions).read("none.journal");
    await expect(read).rejects.toMatchObject({ code: "journal/missing" });
    await expect(read).rejects.toThrow(unreadableMessage("none.journal"));
  });
});

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

function leftovers(): readonly string[] {
  return readdirSync(root).filter((name) => name.endsWith(".tmp"));
}

describe("createFileStore write", () => {
  it("creates a file and returns the version read gives", async () => {
    const store = createFileStore(root, extensions);
    const written = await store.write({
      address: "new.journal",
      text: journalText,
      expectedVersion: null,
    });
    expect(written.version).toBe(hashOf(journalText));
    expect(readFileSync(join(root, "new.journal"), "utf8")).toBe(journalText);
    await expect(store.read("new.journal")).resolves.toEqual({
      address: "new.journal",
      text: journalText,
      version: written.version,
    });
    expect(leftovers()).toEqual([]);
  });

  it("replaces a file at the version that was read", async () => {
    writeFileSync(join(root, "main.journal"), journalText);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    const written = await store.write({
      address: "main.journal",
      text: "replaced\n",
      expectedVersion: read.version,
    });
    expect(written.version).toBe(hashOf("replaced\n"));
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("replaced\n");
    expect(leftovers()).toEqual([]);
  });

  it("refuses a write when the file changed on disk after it was read", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    writeFileSync(file, "someone else\n");
    const refused = store.write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: read.version,
    });
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
    await expect(refused).rejects.toThrow(
      movedVersionMessage({ address: "main.journal", cause: "changed" }),
    );
    expect(readFileSync(file, "utf8")).toBe("someone else\n");
    expect(leftovers()).toEqual([]);
  });

  it("keeps the permissions of the file it replaces", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    chmodSync(file, 0o600);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    await store.write({
      address: "main.journal",
      text: "replaced\n",
      expectedVersion: read.version,
    });
    expect(statSync(file).mode & 0o7777).toBe(0o600);
  });

  it("refuses to create a file that appears between the check and the link, leaving the other writer's text", async () => {
    const file = join(root, "main.journal");
    vi.mocked(link).mockImplementation(async (existing, target) => {
      writeFileSync(file, "someone else\n");
      await realFs.link(existing, target);
    });
    const refused = createFileStore(root, extensions).write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
    await expect(refused).rejects.toThrow(
      movedVersionMessage({ address: "main.journal", cause: "created" }),
    );
    expect(readFileSync(file, "utf8")).toBe("someone else\n");
    expect(leftovers()).toEqual([]);
  });

  it("refuses when the file changes after the temporary file is written, and removes the temporary file", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      const handle = await realFs.open(path, flags, mode);
      if (String(path).endsWith(".tmp")) {
        writeFileSync(file, "someone else\n");
      }
      return handle;
    });
    const refused = store.write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: read.version,
    });
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
    await expect(refused).rejects.toThrow(
      movedVersionMessage({ address: "main.journal", cause: "changed" }),
    );
    expect(readFileSync(file, "utf8")).toBe("someone else\n");
    expect(leftovers()).toEqual([]);
  });

  it("refuses to write a file holding bytes that are not UTF-8, leaving it untouched", async () => {
    const file = join(root, "main.journal");
    const bytes = Buffer.from("; Caf\u00e9\n", "latin1");
    writeFileSync(file, bytes);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    const refused = store.write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: read.version,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
    });
    await expect(refused).rejects.toThrow(
      "main.journal holds bytes that are not UTF-8 text, so writing it would change them. Save it as UTF-8, then try again.",
    );
    expect(readFileSync(file)).toEqual(bytes);
    expect(leftovers()).toEqual([]);
  });

  it("refuses text holding a lone surrogate, which UTF-8 cannot hold, leaving the file", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    for (const text of [";\ud800\n", ";\udc00\n"]) {
      const refused = store.write({ address: "main.journal", text, expectedVersion: read.version });
      await expect(refused).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/unwritable",
      });
      await expect(refused).rejects.toThrow(
        "The text for main.journal holds a character that is not valid text, such as half of a surrogate pair, so it cannot be saved as UTF-8. Nothing was written.",
      );
    }
    expect(readFileSync(file, "utf8")).toBe(journalText);
    expect(leftovers()).toEqual([]);
  });

  it("creates nothing for text holding a lone surrogate", async () => {
    const store = createFileStore(root, extensions);
    await expect(
      store.write({ address: "new.journal", text: ";\ud800\n", expectedVersion: null }),
    ).rejects.toMatchObject({ name: "JournalStoreError", code: "journal/unwritable" });
    expect(existsSync(join(root, "new.journal"))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it("refuses a path that names a directory", async () => {
    mkdirSync(join(root, "2024"));
    const refused = createFileStore(root, extensions).write({
      address: "2024",
      text: "mine\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unreadable",
    });
    expect(leftovers()).toEqual([]);
  });

  it("refuses a write at a version when the file is missing", async () => {
    const refused = createFileStore(root, extensions).write({
      address: "gone.journal",
      text: "x\n",
      expectedVersion: hashOf("old\n"),
    });
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
  });

  it("refuses to create a file that already exists", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    const refused = createFileStore(root, extensions).write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({ code: "journal/moved" });
    await expect(refused).rejects.toThrow(
      movedVersionMessage({ address: "main.journal", cause: "created" }),
    );
    expect(readFileSync(file, "utf8")).toBe(journalText);
    expect(leftovers()).toEqual([]);
  });

  it("refuses a path outside the folder", async () => {
    const refused = createFileStore(root, extensions).write({
      address: "../escape.journal",
      text: "x\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toThrow(outsideMessage("../escape.journal"));
  });

  it("refuses a link that leads outside the folder, leaving the target alone", async () => {
    const outside = join(sandbox, "outside.journal");
    writeFileSync(outside, "outside\n");
    symlinkSync(outside, join(root, "link.journal"));
    const refused = createFileStore(root, extensions).write({
      address: "link.journal",
      text: "x\n",
      expectedVersion: hashOf("outside\n"),
    });
    await expect(refused).rejects.toThrow(outsideMessage("link.journal"));
    expect(readFileSync(outside, "utf8")).toBe("outside\n");
  });

  it("writes the real target of a link that stays inside the folder", async () => {
    mkdirSync(join(root, "2024"));
    writeFileSync(join(root, "2024", "real.journal"), "real\n");
    symlinkSync(join(root, "2024", "real.journal"), join(root, "link.journal"));
    await createFileStore(root, extensions).write({
      address: "link.journal",
      text: "through link\n",
      expectedVersion: hashOf("real\n"),
    });
    expect(readFileSync(join(root, "2024", "real.journal"), "utf8")).toBe("through link\n");
  });

  it("refuses a path whose folder does not exist and does not create it", async () => {
    const refused = createFileStore(root, extensions).write({
      address: "2030/new.journal",
      text: "x\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/address-refused",
    });
    await expect(refused).rejects.toThrow(
      `Cannot write 2030/new.journal. Check that its folder exists inside ${root} and can be written, then try again. Folders are not created.`,
    );
    expect(readdirSync(root)).toEqual([]);
  });

  it("keeps CRLF and a supplementary-plane character byte for byte", async () => {
    const text =
      "2024-01-02 Caf\u{20000}\r\n    Assets:Bank:Checking  1.00 USD\r\n    Equity:Opening\r\n";
    const store = createFileStore(root, extensions);
    await store.write({ address: "crlf.journal", text, expectedVersion: null });
    expect(readFileSync(join(root, "crlf.journal"))).toEqual(Buffer.from(text, "utf8"));
    await expect(store.read("crlf.journal")).resolves.toMatchObject({ text });
  });

  it("reports a replace as written when only the folder sync fails afterwards", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      if (flags === constants.O_RDONLY) {
        throw Object.assign(new Error("invalid argument"), { code: "EINVAL" });
      }
      return realFs.open(path, flags, mode);
    });
    const written = await store.write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: read.version,
    });
    expect(written.version).toBe(hashOf("mine\n"));
    expect(readFileSync(file, "utf8")).toBe("mine\n");
  });

  it("reports a create as written when the folder sync and the temporary file removal fail afterwards", async () => {
    vi.mocked(open).mockImplementation(async (path, flags, mode) => {
      if (flags === constants.O_RDONLY) {
        throw Object.assign(new Error("invalid argument"), { code: "EINVAL" });
      }
      return realFs.open(path, flags, mode);
    });
    vi.mocked(rm).mockRejectedValueOnce(new Error("busy"));
    const written = await createFileStore(root, extensions).write({
      address: "new.journal",
      text: "mine\n",
      expectedVersion: null,
    });
    expect(written.version).toBe(hashOf("mine\n"));
    expect(readFileSync(join(root, "new.journal"), "utf8")).toBe("mine\n");
  });

  it("refuses to create over a link to a file that does not exist", async () => {
    symlinkSync(join(root, "gone.journal"), join(root, "dangling.journal"));
    const refused = createFileStore(root, extensions).write({
      address: "dangling.journal",
      text: "mine\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
    });
    await expect(refused).rejects.toThrow(
      "dangling.journal is a link to a file that does not exist. Remove the link or point it at a journal, then try again.",
    );
    expect(leftovers()).toEqual([]);
  });

  it.each([
    ["a full disk", "ENOSPC", "store/failed"],
    ["a denied permission", "EACCES", "journal/unwritable"],
  ])(
    "says nothing was written when putting the file in place fails for %s",
    async (_name, errorCode, code) => {
      vi.mocked(link).mockRejectedValueOnce(
        Object.assign(new Error("failed at /private/path"), { code: errorCode }),
      );
      const refused = createFileStore(root, extensions).write({
        address: "new.journal",
        text: "mine\n",
        expectedVersion: null,
      });
      await expect(refused).rejects.toMatchObject({ name: "JournalStoreError", code });
      expect(existsSync(join(root, "new.journal"))).toBe(false);
    },
  );

  it("orders two writes to one journal, so the second finds it moved rather than overwriting the first", async () => {
    writeFileSync(join(root, "main.journal"), journalText);
    const store = createFileStore(root, extensions);
    const { version } = await store.read("main.journal");
    // The first write stops just before it puts its file in place, until the second has asked to write.
    // Without the turns, the second passes its version check meanwhile and both renames land.
    const { promise: secondAsked, resolve: askedBySecond } = Promise.withResolvers<void>();
    const { promise: firstAtRename, resolve: reachedRename } = Promise.withResolvers<void>();
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      reachedRename();
      await secondAsked;
      return realFs.rename(from, to);
    });
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      askedBySecond();
      return realFs.rename(from, to);
    });
    // Released here only when the second write is queued behind the first; a second write that
    // does not wait goes on to its own rename, which releases the first instead.
    turns.entered = (waits) => {
      if (waits) {
        askedBySecond();
      }
    };
    const first = store.write({
      address: "main.journal",
      text: "first\n",
      expectedVersion: version,
    });
    // The second write is asked for once the first is waiting on its rename.
    await firstAtRename;
    const second = store.write({
      address: "main.journal",
      text: "second\n",
      expectedVersion: version,
    });
    const settled = await Promise.allSettled([first, second]);
    expect(settled[0]).toMatchObject({ status: "fulfilled" });
    expect(settled[1]).toMatchObject({
      status: "rejected",
      reason: { name: "JournalStoreError", code: "journal/moved" },
    });
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("first\n");
  });

  it("orders two writes to one journal through two stores over one folder, as one process may hold", async () => {
    writeFileSync(join(root, "main.journal"), journalText);
    const store = createFileStore(root, extensions);
    const { version } = await store.read("main.journal");
    // The first write stops just before it puts its file in place, until the second has asked to write.
    // Without the turns, the second passes its version check meanwhile and both renames land.
    const { promise: secondAsked, resolve: askedBySecond } = Promise.withResolvers<void>();
    const { promise: firstAtRename, resolve: reachedRename } = Promise.withResolvers<void>();
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      reachedRename();
      await secondAsked;
      return realFs.rename(from, to);
    });
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      askedBySecond();
      return realFs.rename(from, to);
    });
    // Released here only when the second write is queued behind the first; a second write that
    // does not wait goes on to its own rename, which releases the first instead.
    turns.entered = (waits) => {
      if (waits) {
        askedBySecond();
      }
    };
    const first = store.write({
      address: "main.journal",
      text: "first\n",
      expectedVersion: version,
    });
    // The second write is asked for once the first is waiting on its rename.
    await firstAtRename;
    const second = createFileStore(root, extensions).write({
      address: "main.journal",
      text: "second\n",
      expectedVersion: version,
    });
    const settled = await Promise.allSettled([first, second]);
    expect(settled[0]).toMatchObject({ status: "fulfilled" });
    expect(settled[1]).toMatchObject({
      status: "rejected",
      reason: { name: "JournalStoreError", code: "journal/moved" },
    });
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("first\n");
  });

  it("says the disk cannot create the file when it does not support hard links", async () => {
    // Only the journal's own link fails here; the lock's is the next test's.
    vi.mocked(link).mockImplementation(async (from, to) => {
      if (String(to).endsWith(".lock")) {
        return realFs.link(from, to);
      }
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    const refused = createFileStore(root, extensions).write({
      address: "new.journal",
      text: "mine\n",
      expectedVersion: null,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
    });
    await expect(refused).rejects.toThrow(
      "new.journal cannot be created on this disk, which does not support it. Create the file yourself, even empty, then send the write again.",
    );
    expect(leftovers()).toEqual([]);
  });

  it.each(["EPERM", "ENOTSUP", "EXDEV"])(
    "refuses every write on a disk whose hard links fail with %s, as the lock is made by one, leaving the journal",
    async (code) => {
      writeFileSync(join(root, "main.journal"), journalText);
      vi.mocked(link).mockRejectedValue(Object.assign(new Error("no links"), { code }));
      const refused = createFileStore(root, extensions).write({
        address: "main.journal",
        text: "mine\n",
        expectedVersion: versionOfText(journalText),
      });
      await expect(refused).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/unwritable",
        message:
          "main.journal cannot be written on this disk, which does not support hard links, the way ledgerlib takes a journal's lock. Keep the journal on a disk that does.",
      });
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe(journalText);
      expect(leftovers()).toEqual([]);
    },
  );

  it.each([".lock", ".lock.break"])(
    "makes the %s file again when its temporary file is removed before it is linked, as an old one is swept",
    async (suffix) => {
      writeFileSync(join(root, "main.journal"), journalText);
      if (suffix === ".lock.break") {
        // A lock whose owner has ended, so the write takes it over through the breaker.
        const ended = spawnSync(process.execPath, ["-e", ""]).pid as number;
        writeFileSync(join(root, ".main.journal.lock"), ownerRecordText({ pid: ended }));
      }
      let swept = false;
      vi.mocked(link).mockImplementation(async (from, to) => {
        if (!swept && String(to).endsWith(suffix)) {
          swept = true;
          await realFs.rm(from);
        }
        return realFs.link(from, to);
      });
      await createFileStore(root, extensions).write({
        address: "main.journal",
        text: "mine\n",
        expectedVersion: versionOfText(journalText),
      });
      expect(swept).toBe(true);
      expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
      expect(leftovers()).toEqual([]);
    },
  );

  it("refuses a journal marked read-only for everyone, leaving it untouched", async () => {
    const file = join(root, "main.journal");
    writeFileSync(file, journalText);
    chmodSync(file, 0o444);
    const store = createFileStore(root, extensions);
    const read = await store.read("main.journal");
    const refused = store.write({
      address: "main.journal",
      text: "mine\n",
      expectedVersion: read.version,
    });
    await expect(refused).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/unwritable",
    });
    await expect(refused).rejects.toThrow(
      "main.journal is marked read-only, so it was not changed. Make it writable, then try again.",
    );
    expect(readFileSync(file, "utf8")).toBe(journalText);
    expect(leftovers()).toEqual([]);
  });

  it("does not list a leftover temporary file", async () => {
    writeFileSync(join(root, "main.journal"), journalText);
    writeFileSync(join(root, ".main.journal.1234.tmp"), "half\n");
    await expect(createFileStore(root, extensions).list()).resolves.toEqual(["main.journal"]);
  });
});
